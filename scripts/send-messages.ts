/**
 * Sends order events to the FIFO queue.
 *
 *   npm run send -- --queue-url <url> --messages 10000 --groups 1000 [--poison] [--run-id abc]
 *
 * Each order is a message group. Groups are shared out between workers and
 * every worker sends its groups one batch at a time, so events within an
 * order always arrive in sequence.
 */
import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { generateOrderEvents, type QueueMessage } from './order-event-generator';

const SQS_BATCH_LIMIT = 10;

const { values } = parseArgs({
  options: {
    'queue-url': { type: 'string' },
    messages: { type: 'string', default: '1000' },
    groups: { type: 'string', default: '100' },
    concurrency: { type: 'string', default: '10' },
    'run-id': { type: 'string' },
    poison: { type: 'boolean', default: false },
  },
});

const toPositiveInteger = (name: string, value: string): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`--${name} must be a positive whole number`);
  }
  return parsed;
};

const chunk = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, i * size + size),
  );

const sendInOrder = async (
  sqs: SQSClient,
  queueUrl: string,
  messages: QueueMessage[],
): Promise<void> => {
  for (const batch of chunk(messages, SQS_BATCH_LIMIT)) {
    const { Failed } = await sqs.send(
      new SendMessageBatchCommand({
        QueueUrl: queueUrl,
        Entries: batch.map((message, index) => ({
          Id: String(index),
          MessageBody: message.body,
          MessageGroupId: message.groupId,
          MessageDeduplicationId: message.deduplicationId,
        })),
      }),
    );
    if (Failed && Failed.length > 0) {
      // Stop this worker: sending later events would leave a gap in their orders.
      throw new Error(`SQS rejected ${Failed.length} messages: ${JSON.stringify(Failed)}`);
    }
  }
};

const main = async (): Promise<void> => {
  const queueUrl = values['queue-url'];
  if (!queueUrl) {
    throw new Error('--queue-url is required (see the QueueUrl stack output)');
  }
  const messages = toPositiveInteger('messages', values.messages);
  const groups = toPositiveInteger('groups', values.groups);
  const concurrency = toPositiveInteger('concurrency', values.concurrency);
  const runId = values['run-id'] ?? randomUUID().slice(0, 8);

  const orders = generateOrderEvents({ messages, groups, runId, poison: values.poison });
  const workers = Array.from({ length: Math.min(concurrency, groups) }, (_, worker) =>
    orders.filter((_order, index) => index % concurrency === worker).flat(),
  );

  const sqs = new SQSClient({});
  await Promise.all(workers.map((workload) => sendInOrder(sqs, queueUrl, workload)));

  const sent = orders.reduce((total, order) => total + order.length, 0);
  console.log(`Sent ${sent} messages across ${groups} orders (run id ${runId}).`);
  if (values.poison) {
    console.log(
      `Poison message: ${orders[0]?.[1]?.deduplicationId ?? 'none (first order too short)'}`,
    );
  }
};

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
