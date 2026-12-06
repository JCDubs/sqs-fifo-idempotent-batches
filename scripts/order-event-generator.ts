/**
 * Builds realistic order event messages for the FIFO queue. Kept free of the
 * AWS SDK so the tests can use exactly what the load script sends.
 */
export interface QueueMessage {
  readonly groupId: string;
  readonly deduplicationId: string;
  readonly body: string;
}

export interface GeneratorOptions {
  readonly messages: number;
  readonly groups: number;
  readonly runId: string;
  /** Replace the second event of the first order with one that can never be applied. */
  readonly poison: boolean;
  readonly startedAt?: Date;
}

type EventType = 'OrderPlaced' | 'ItemAdded' | 'OrderPaid' | 'OrderShipped';

const POISON_SEQUENCE = 2;

/** OrderPlaced, then ItemAdded as needed, then OrderPaid and OrderShipped. */
export const eventTypesFor = (count: number): EventType[] => {
  const closing: EventType[] =
    count >= 4 ? ['OrderPaid', 'OrderShipped'] : count === 3 ? ['OrderPaid'] : [];
  const itemCount = Math.max(count - 1 - closing.length, 0);
  return [
    ...(count > 0 ? ['OrderPlaced' as const] : []),
    ...Array<EventType>(itemCount).fill('ItemAdded'),
    ...closing,
  ];
};

const messagesForGroup = (total: number, groups: number, index: number): number =>
  Math.floor(total / groups) + (index < total % groups ? 1 : 0);

const orderIdFor = (runId: string, index: number): string =>
  `order-${runId}-${String(index).padStart(5, '0')}`;

const buildBody = (
  type: EventType,
  orderId: string,
  sequence: number,
  occurredAt: string,
  poisoned: boolean,
): Record<string, unknown> => {
  const base = { eventId: `${orderId}-${sequence}`, orderId, sequence, occurredAt, type };
  switch (type) {
    case 'OrderPlaced':
      return { ...base, customerId: `customer-${orderId}` };
    case 'ItemAdded':
      // A negative quantity fails validation on every attempt: a poison message.
      return { ...base, sku: `SKU-${sequence}`, quantity: poisoned ? -1 : 1, unitPricePence: 499 };
    default:
      return base;
  }
};

/** Returns one list of messages per order (message group), in send order. */
export const generateOrderEvents = (options: GeneratorOptions): QueueMessage[][] => {
  const occurredAt = (options.startedAt ?? new Date()).toISOString();
  return Array.from({ length: options.groups }, (_, index) => {
    const orderId = orderIdFor(options.runId, index);
    const types = eventTypesFor(messagesForGroup(options.messages, options.groups, index));
    return types.map((type, position) => {
      const sequence = position + 1;
      const poisoned =
        options.poison && index === 0 && sequence === POISON_SEQUENCE && type === 'ItemAdded';
      return {
        groupId: orderId,
        deduplicationId: `${orderId}-${sequence}`,
        body: JSON.stringify(buildBody(type, orderId, sequence, occurredAt, poisoned)),
      };
    });
  });
};
