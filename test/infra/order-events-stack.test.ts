import { App, Duration, Validations } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { AwsSolutionsChecks } from 'cdk-nag';
import { FifoQueueWithDlq, visibilityTimeoutFor } from '../../lib/fifo-queue-with-dlq';
import { OrderEventsStack } from '../../lib/order-events-stack';
import { Stack } from 'aws-cdk-lib';

describe('OrderEventsStack', () => {
  const app = new App();
  const stack = new OrderEventsStack(app, 'TestStack');
  const template = Template.fromStack(stack);

  it('maps the FIFO queue to the consumer in provisioned mode with 10,000-message batches', () => {
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      BatchSize: 10000,
      MaximumBatchingWindowInSeconds: 5,
      FunctionResponseTypes: ['ReportBatchItemFailures'],
      ProvisionedPollerConfig: { MinimumPollers: 2, MaximumPollers: 20 },
    });
  });

  it('gives the consumer a 30 minute timeout on ARM64', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Timeout: 1800,
      Architectures: ['arm64'],
      Environment: {
        Variables: Match.objectLike({
          SAFETY_MARGIN_MILLIS: '30000',
          TABLE_NAME: Match.anyValue(),
        }),
      },
    });
  });

  it('sets the visibility timeout to six times the function timeout plus the batch window', () => {
    template.hasResourceProperties('AWS::SQS::Queue', {
      FifoQueue: true,
      VisibilityTimeout: 6 * 1800 + 5,
      DeduplicationScope: 'messageGroup',
      FifoThroughputLimit: 'perMessageGroupId',
      RedrivePolicy: { deadLetterTargetArn: Match.anyValue(), maxReceiveCount: 5 },
    });
  });

  it('uses a FIFO dead-letter queue', () => {
    template.resourcePropertiesCountIs('AWS::SQS::Queue', { FifoQueue: true }, 2);
  });

  it('only lets the consumer get and put order projections', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Action: ['dynamodb:GetItem', 'dynamodb:PutItem'] }),
        ]),
      },
    });
  });

  it('keeps the order projections in an on-demand table with point-in-time recovery', () => {
    template.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [{ AttributeName: 'orderId', KeyType: 'HASH' }],
      Replicas: Match.arrayWith([
        Match.objectLike({
          PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
        }),
      ]),
    });
  });

  it('follows a shorter consumer timeout through to the queue', () => {
    const shortApp = new App();
    const shortStack = new OrderEventsStack(shortApp, 'ShortStack', {
      consumerTimeout: Duration.minutes(2),
    });

    Template.fromStack(shortStack).hasResourceProperties('AWS::SQS::Queue', {
      VisibilityTimeout: 6 * 120 + 5,
    });
  });

  it('passes the cdk-nag AWS Solutions checks', () => {
    const nagApp = new App();
    new OrderEventsStack(nagApp, 'NagStack');
    Validations.of(nagApp).addPlugins(new AwsSolutionsChecks(nagApp));

    expect(() => nagApp.synth()).not.toThrow();
  });
});

describe('FifoQueueWithDlq', () => {
  it('refuses a maxReceiveCount below 5', () => {
    const stack = new Stack(new App(), 'QueueStack');

    expect(
      () =>
        new FifoQueueWithDlq(stack, 'Queue', {
          visibilityTimeout: Duration.minutes(1),
          maxReceiveCount: 2,
        }),
    ).toThrow('maxReceiveCount must be at least 5');
  });

  it('refuses a visibility timeout over the 12 hour SQS limit', () => {
    expect(() => visibilityTimeoutFor(Duration.hours(2), Duration.seconds(5))).toThrow('12 hours');
  });
});
