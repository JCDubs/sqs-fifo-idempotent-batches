import { Duration, RemovalPolicy, Validations } from 'aws-cdk-lib';
import {
  DeduplicationScope,
  FifoThroughputLimit,
  Queue,
  QueueEncryption,
} from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

/** AWS recommends a maxReceiveCount of at least 5 for Lambda consumers. */
export const MIN_MAX_RECEIVE_COUNT = 5;
const MAX_VISIBILITY_TIMEOUT_SECONDS = 12 * 60 * 60;

/**
 * Lambda's guidance for SQS event sources: the queue's visibility timeout
 * should be at least six times the function timeout, plus the batch window.
 */
export const visibilityTimeoutFor = (
  functionTimeout: Duration,
  batchWindow: Duration,
): Duration => {
  const seconds = functionTimeout.toSeconds() * 6 + batchWindow.toSeconds();
  if (seconds > MAX_VISIBILITY_TIMEOUT_SECONDS) {
    throw new Error(`A visibility timeout of ${seconds}s is over the SQS maximum of 12 hours`);
  }
  return Duration.seconds(seconds);
};

export interface FifoQueueWithDlqProps {
  readonly visibilityTimeout: Duration;
  readonly maxReceiveCount?: number;
}

/** A FIFO queue in high-throughput mode, with a FIFO dead-letter queue behind it. */
export class FifoQueueWithDlq extends Construct {
  readonly queue: Queue;
  readonly deadLetterQueue: Queue;

  constructor(scope: Construct, id: string, props: FifoQueueWithDlqProps) {
    super(scope, id);

    const maxReceiveCount = props.maxReceiveCount ?? MIN_MAX_RECEIVE_COUNT;
    if (maxReceiveCount < MIN_MAX_RECEIVE_COUNT) {
      throw new Error(`maxReceiveCount must be at least ${MIN_MAX_RECEIVE_COUNT}`);
    }

    this.deadLetterQueue = new Queue(this, 'DeadLetterQueue', {
      fifo: true,
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    Validations.of(this.deadLetterQueue).acknowledge({
      id: 'AwsSolutions-SQS3',
      reason: 'This queue is the dead-letter queue, so it does not need one of its own.',
    });

    this.queue = new Queue(this, 'Queue', {
      fifo: true,
      // We set MessageDeduplicationId to the eventId, so no content-based deduplication.
      contentBasedDeduplication: false,
      // High-throughput FIFO: quotas apply per message group, and big batches need many groups.
      deduplicationScope: DeduplicationScope.MESSAGE_GROUP,
      fifoThroughputLimit: FifoThroughputLimit.PER_MESSAGE_GROUP_ID,
      visibilityTimeout: props.visibilityTimeout,
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount },
      removalPolicy: RemovalPolicy.DESTROY,
    });
  }
}
