import { Duration, RemovalPolicy, Validations } from 'aws-cdk-lib';
import type { ITableV2 } from 'aws-cdk-lib/aws-dynamodb';
import { Architecture, EventSourceMapping, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { IQueue } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import * as path from 'node:path';

export interface OrderEventsConsumerProps {
  readonly queue: IQueue;
  readonly table: ITableV2;
  readonly timeout: Duration;
  readonly batchSize: number;
  readonly maxBatchingWindow: Duration;
  readonly minimumPollers: number;
  readonly maximumPollers: number;
  /** Stop and hand messages back when less than this much time is left. */
  readonly safetyMargin: Duration;
}

/** The Lambda consumer and its provisioned-mode SQS FIFO event source mapping. */
export class OrderEventsConsumer extends Construct {
  readonly function: NodejsFunction;
  readonly eventSourceMapping: EventSourceMapping;

  constructor(scope: Construct, id: string, props: OrderEventsConsumerProps) {
    super(scope, id);

    this.function = new NodejsFunction(this, 'Function', {
      entry: path.join(__dirname, '../src/adapters/primary/order-events-handler.ts'),
      runtime: Runtime.NODEJS_26_X,
      architecture: Architecture.ARM_64,
      memorySize: 1024,
      timeout: props.timeout,
      environment: {
        TABLE_NAME: props.table.tableName,
        SAFETY_MARGIN_MILLIS: String(props.safetyMargin.toMilliseconds()),
        POWERTOOLS_SERVICE_NAME: 'order-events-consumer',
      },
      logGroup: new LogGroup(this, 'Logs', {
        retention: RetentionDays.ONE_WEEK,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      bundling: { minify: true, sourceMap: true },
    });

    // Only the two calls the repository makes.
    props.table.grant(this.function, 'dynamodb:GetItem', 'dynamodb:PutItem');
    props.queue.grantConsumeMessages(this.function);

    // SqsEventSource rejects a batch window on any FIFO queue, so we use the
    // lower-level EventSourceMapping, which supports provisioned mode.
    this.eventSourceMapping = new EventSourceMapping(this, 'QueueMapping', {
      target: this.function,
      eventSourceArn: props.queue.queueArn,
      batchSize: props.batchSize,
      maxBatchingWindow: props.maxBatchingWindow,
      reportBatchItemFailures: true,
      provisionedPollerConfig: {
        minimumPollers: props.minimumPollers,
        maximumPollers: props.maximumPollers,
      },
    });

    // CDK's built-in CloudFormation rules predate the November 2026 Lambda launches.
    Validations.of(this.eventSourceMapping).acknowledge({
      id: 'CloudFormation-Validate::E3705',
      reason: 'SQS FIFO allows batch sizes up to 10,000 in provisioned mode (November 2026).',
    });
    Validations.of(this.function).acknowledge({
      id: 'CloudFormation-Validate::E3717',
      reason:
        'On-demand functions with event sources can run for up to 30 minutes (November 2026).',
    });
    Validations.of(this.function).acknowledge({
      id: 'AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]',
      reason: 'AWSLambdaBasicExecutionRole only grants CloudWatch Logs access.',
    });
  }
}
