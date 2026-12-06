import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { AttributeType, Billing, TableV2 } from 'aws-cdk-lib/aws-dynamodb';
import type { Construct } from 'constructs';
import { FifoQueueWithDlq, visibilityTimeoutFor } from './fifo-queue-with-dlq';
import { OrderEventsConsumer } from './order-events-consumer';

export interface OrderEventsStackProps extends StackProps {
  /** Defaults to 30 minutes, the on-demand maximum for event-driven functions. */
  readonly consumerTimeout?: Duration;
}

const BATCH_WINDOW = Duration.seconds(5);

/**
 * Order events flow from a FIFO queue to a Lambda consumer, which keeps an
 * order projection up to date in DynamoDB. Demo resources are destroyed with
 * the stack, so `npm run destroy` leaves nothing behind.
 */
export class OrderEventsStack extends Stack {
  constructor(scope: Construct, id: string, props: OrderEventsStackProps = {}) {
    super(scope, id, props);

    const consumerTimeout = props.consumerTimeout ?? Duration.minutes(30);

    const orders = new TableV2(this, 'OrderProjections', {
      partitionKey: { name: 'orderId', type: AttributeType.STRING },
      billing: Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const orderEvents = new FifoQueueWithDlq(this, 'OrderEvents', {
      visibilityTimeout: visibilityTimeoutFor(consumerTimeout, BATCH_WINDOW),
      maxReceiveCount: 5,
    });

    const consumer = new OrderEventsConsumer(this, 'OrderEventsConsumer', {
      queue: orderEvents.queue,
      table: orders,
      timeout: consumerTimeout,
      batchSize: 10_000,
      maxBatchingWindow: BATCH_WINDOW,
      minimumPollers: 2,
      maximumPollers: 20,
      safetyMargin: Duration.seconds(30),
    });

    new CfnOutput(this, 'QueueUrl', { value: orderEvents.queue.queueUrl });
    new CfnOutput(this, 'DeadLetterQueueUrl', { value: orderEvents.deadLetterQueue.queueUrl });
    new CfnOutput(this, 'OrderProjectionsTableName', { value: orders.tableName });
    new CfnOutput(this, 'ConsumerFunctionName', { value: consumer.function.functionName });
  }
}
