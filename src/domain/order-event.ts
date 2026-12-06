/**
 * Order events, as they arrive on the FIFO queue.
 *
 * Every event carries the order it belongs to (also the SQS MessageGroupId),
 * a unique eventId (also the SQS MessageDeduplicationId) and a per-order
 * sequence number, starting at 1, set by the producer.
 */
interface OrderEventBase {
  readonly eventId: string;
  readonly orderId: string;
  readonly sequence: number;
  readonly occurredAt: string;
}

export interface OrderPlaced extends OrderEventBase {
  readonly type: 'OrderPlaced';
  readonly customerId: string;
}

export interface ItemAdded extends OrderEventBase {
  readonly type: 'ItemAdded';
  readonly sku: string;
  readonly quantity: number;
  readonly unitPricePence: number;
}

export interface OrderPaid extends OrderEventBase {
  readonly type: 'OrderPaid';
}

export interface OrderShipped extends OrderEventBase {
  readonly type: 'OrderShipped';
}

export type OrderEvent = OrderPlaced | ItemAdded | OrderPaid | OrderShipped;

export class InvalidOrderEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOrderEventError';
  }
}

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const requireText = (fields: Fields, name: string): string => {
  const value = fields[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new InvalidOrderEventError(`${name} must be a non-empty string`);
  }
  return value;
};

const requirePositiveInteger = (fields: Fields, name: string): number => {
  const value = fields[name];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new InvalidOrderEventError(`${name} must be a positive whole number`);
  }
  return value;
};

const requireTimestamp = (fields: Fields, name: string): string => {
  const value = requireText(fields, name);
  if (Number.isNaN(Date.parse(value))) {
    throw new InvalidOrderEventError(`${name} must be an ISO 8601 timestamp`);
  }
  return value;
};

const parseBase = (fields: Fields): OrderEventBase => ({
  eventId: requireText(fields, 'eventId'),
  orderId: requireText(fields, 'orderId'),
  sequence: requirePositiveInteger(fields, 'sequence'),
  occurredAt: requireTimestamp(fields, 'occurredAt'),
});

/**
 * Turns an untrusted message body into an OrderEvent, or throws an
 * InvalidOrderEventError. A message that fails here will fail on every
 * retry, which makes it a poison message.
 */
export const parseOrderEvent = (input: unknown): OrderEvent => {
  if (!isFields(input)) {
    throw new InvalidOrderEventError('An order event must be a JSON object');
  }
  const base = parseBase(input);
  switch (input.type) {
    case 'OrderPlaced':
      return { ...base, type: 'OrderPlaced', customerId: requireText(input, 'customerId') };
    case 'ItemAdded':
      return {
        ...base,
        type: 'ItemAdded',
        sku: requireText(input, 'sku'),
        quantity: requirePositiveInteger(input, 'quantity'),
        unitPricePence: requirePositiveInteger(input, 'unitPricePence'),
      };
    case 'OrderPaid':
      return { ...base, type: 'OrderPaid' };
    case 'OrderShipped':
      return { ...base, type: 'OrderShipped' };
    default:
      throw new InvalidOrderEventError(`Unknown order event type: ${String(input.type)}`);
  }
};
