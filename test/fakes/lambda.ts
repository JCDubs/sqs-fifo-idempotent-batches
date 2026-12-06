import type { Context, SQSEvent, SQSRecord } from 'aws-lambda';
import type { QueueMessage } from '../../scripts/order-event-generator';

/** A Lambda context whose remaining time is read from the supplied function. */
export const fakeContext = (remainingMillis: () => number): Context => ({
  callbackWaitsForEmptyEventLoop: false,
  functionName: 'order-events-consumer',
  functionVersion: '$LATEST',
  invokedFunctionArn: 'arn:aws:lambda:eu-west-2:000000000000:function:order-events-consumer',
  memoryLimitInMB: '1024',
  awsRequestId: 'test-request',
  logGroupName: '/aws/lambda/order-events-consumer',
  logStreamName: 'test-stream',
  getRemainingTimeInMillis: remainingMillis,
  done: () => undefined,
  fail: () => undefined,
  succeed: () => undefined,
});

const toRecord = (message: QueueMessage, index: number): SQSRecord => ({
  messageId: `message-${index}`,
  receiptHandle: `receipt-${index}`,
  body: message.body,
  attributes: {
    ApproximateReceiveCount: '1',
    SentTimestamp: '1765000000000',
    SenderId: 'test-sender',
    ApproximateFirstReceiveTimestamp: '1765000000000',
    MessageGroupId: message.groupId,
    MessageDeduplicationId: message.deduplicationId,
    SequenceNumber: String(index),
  },
  messageAttributes: {},
  md5OfBody: 'not-checked',
  eventSource: 'aws:sqs',
  eventSourceARN: 'arn:aws:sqs:eu-west-2:000000000000:order-events.fifo',
  awsRegion: 'eu-west-2',
});

/** An SQS event in the order Lambda delivers it: interleaved groups, each in sequence. */
export const sqsEvent = (messages: readonly QueueMessage[]): SQSEvent => ({
  Records: messages.map(toRecord),
});

/** Interleaves groups the way a FIFO batch can, keeping each group in order. */
export const interleave = (groups: readonly (readonly QueueMessage[])[]): QueueMessage[] => {
  const longest = Math.max(0, ...groups.map((group) => group.length));
  return Array.from({ length: longest }, (_, position) =>
    groups.flatMap((group) => {
      const message = group[position];
      return message ? [message] : [];
    }),
  ).flat();
};
