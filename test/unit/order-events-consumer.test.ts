import { Logger } from '@aws-lambda-powertools/logger';
import type { SQSBatchResponse } from 'aws-lambda';
import { ApplyOrderEventUseCase } from '../../src/application/apply-order-event-use-case';
import { createOrderEventsHandler } from '../../src/adapters/primary/order-events-consumer';
import { generateOrderEvents, type QueueMessage } from '../../scripts/order-event-generator';
import { InMemoryOrderProjectionRepository } from '../fakes/in-memory-order-projection-repository';
import { fakeContext, interleave, sqsEvent } from '../fakes/lambda';

const SAFETY_MARGIN_MILLIS = 30_000;
const PLENTY_OF_TIME = (): number => 15 * 60 * 1000;

const setUp = (): {
  repository: InMemoryOrderProjectionRepository;
  handler: ReturnType<typeof createOrderEventsHandler>;
} => {
  const repository = new InMemoryOrderProjectionRepository();
  const handler = createOrderEventsHandler({
    applyOrderEvent: new ApplyOrderEventUseCase(repository),
    safetyMarginMillis: SAFETY_MARGIN_MILLIS,
    logger: new Logger({ logLevel: 'SILENT' }),
  });
  return { repository, handler };
};

const failedIds = (response: SQSBatchResponse): string[] =>
  response.batchItemFailures.map((failure) => failure.itemIdentifier);

/** Message ids for the messages that belong to the given order. */
const idsForOrder = (messages: readonly QueueMessage[], orderId: string): string[] =>
  messages.flatMap((message, index) => (message.groupId === orderId ? [`message-${index}`] : []));

describe('order events consumer', () => {
  // 3 orders of 6 events each, interleaved the way a FIFO batch can arrive.
  const options = { messages: 18, groups: 3, runId: 'test', startedAt: new Date('2026-12-01') };

  it('applies every event and reports no failures', async () => {
    const { repository, handler } = setUp();
    const messages = interleave(generateOrderEvents({ ...options, poison: false }));

    const response = await handler(sqsEvent(messages), fakeContext(PLENTY_OF_TIME));

    expect(response.batchItemFailures).toEqual([]);
    expect([...repository.projections.values()].map((order) => order.status)).toEqual([
      'SHIPPED',
      'SHIPPED',
      'SHIPPED',
    ]);
  });

  it('fails only the poisoned group, from the poison message onwards', async () => {
    const { repository, handler } = setUp();
    const messages = interleave(generateOrderEvents({ ...options, poison: true }));
    const poisonedOrder = 'order-test-00000';

    const response = await handler(sqsEvent(messages), fakeContext(PLENTY_OF_TIME));

    // Events 2 to 6 of the poisoned order come back; event 1 was applied before the poison.
    expect(failedIds(response)).toEqual(idsForOrder(messages, poisonedOrder).slice(1));
    expect(repository.projections.get(poisonedOrder)).toMatchObject({
      status: 'PLACED',
      version: 1,
    });
    expect(repository.projections.get('order-test-00001')).toMatchObject({ status: 'SHIPPED' });
    expect(repository.projections.get('order-test-00002')).toMatchObject({ status: 'SHIPPED' });
  });

  it('treats a redelivered batch as a no-op', async () => {
    const { repository, handler } = setUp();
    const messages = interleave(generateOrderEvents({ ...options, poison: false }));
    await handler(sqsEvent(messages), fakeContext(PLENTY_OF_TIME));
    const before = new Map(repository.projections);
    const writesBefore = repository.writes;

    const response = await handler(sqsEvent(messages), fakeContext(PLENTY_OF_TIME));

    expect(response.batchItemFailures).toEqual([]);
    expect(repository.writes).toBe(writesBefore);
    expect(repository.projections).toEqual(before);
  });

  it('picks up where it left off when only the failed messages are redelivered', async () => {
    const { repository, handler } = setUp();
    const messages = interleave(generateOrderEvents({ ...options, poison: false }));
    let remaining = 6;
    // Each check of the clock uses up some time; after 6 messages we're inside the margin.
    const shrinkingClock = (): number =>
      remaining-- > 0 ? PLENTY_OF_TIME() : SAFETY_MARGIN_MILLIS - 1;

    const first = await handler(sqsEvent(messages), fakeContext(shrinkingClock));
    expect(failedIds(first)).toEqual(
      messages.slice(6).map((_message, index) => `message-${index + 6}`),
    );

    const retried = messages.slice(6);
    const second = await handler(sqsEvent(retried), fakeContext(PLENTY_OF_TIME));

    expect(second.batchItemFailures).toEqual([]);
    expect(repository.writes).toBe(18);
    expect([...repository.projections.values()].every((order) => order.status === 'SHIPPED')).toBe(
      true,
    );
  });
});
