import type { ItemAdded, OrderEvent, OrderPlaced } from './order-event';

/**
 * The read model we keep in DynamoDB: the current state of one order.
 *
 * `version` is the sequence number of the last event applied. It doubles as
 * the idempotency key: an event whose sequence is at or below it has already
 * been applied.
 */
export type OrderStatus = 'PLACED' | 'PAID' | 'SHIPPED';

export interface OrderProjection {
  readonly orderId: string;
  readonly customerId: string;
  readonly status: OrderStatus;
  readonly itemCount: number;
  readonly totalPence: number;
  readonly version: number;
  readonly lastEventId: string;
  readonly updatedAt: string;
}

export type Decision =
  { readonly kind: 'apply'; readonly projection: OrderProjection } | { readonly kind: 'duplicate' };

export class OutOfSequenceError extends Error {
  constructor(orderId: string, expected: number, received: number) {
    super(`Order ${orderId} expected event ${expected} but received ${received}`);
    this.name = 'OutOfSequenceError';
  }
}

export class InvalidTransitionError extends Error {
  constructor(orderId: string, eventType: string, status: OrderStatus | 'NEW') {
    super(`Order ${orderId} can't apply ${eventType} while ${status}`);
    this.name = 'InvalidTransitionError';
  }
}

const place = (event: OrderPlaced): OrderProjection => ({
  orderId: event.orderId,
  customerId: event.customerId,
  status: 'PLACED',
  itemCount: 0,
  totalPence: 0,
  version: event.sequence,
  lastEventId: event.eventId,
  updatedAt: event.occurredAt,
});

const addItem = (current: OrderProjection, event: ItemAdded): OrderProjection => ({
  ...current,
  itemCount: current.itemCount + event.quantity,
  totalPence: current.totalPence + event.quantity * event.unitPricePence,
});

const requireStatus = (
  current: OrderProjection | undefined,
  event: OrderEvent,
  status: OrderStatus,
): OrderProjection => {
  if (current?.status !== status) {
    throw new InvalidTransitionError(event.orderId, event.type, current?.status ?? 'NEW');
  }
  return current;
};

const evolve = (current: OrderProjection | undefined, event: OrderEvent): OrderProjection => {
  switch (event.type) {
    case 'OrderPlaced':
      if (current) {
        throw new InvalidTransitionError(event.orderId, event.type, current.status);
      }
      return place(event);
    case 'ItemAdded':
      return addItem(requireStatus(current, event, 'PLACED'), event);
    case 'OrderPaid':
      return { ...requireStatus(current, event, 'PLACED'), status: 'PAID' };
    case 'OrderShipped':
      return { ...requireStatus(current, event, 'PAID'), status: 'SHIPPED' };
  }
};

/**
 * Decides what an event means for the current projection:
 * - already applied (sequence at or below the version): a duplicate, do nothing
 * - the next event in sequence: apply it
 * - anything else: a gap, so refuse it rather than build on missing history
 */
export const decide = (current: OrderProjection | undefined, event: OrderEvent): Decision => {
  const currentVersion = current?.version ?? 0;
  if (event.sequence <= currentVersion) {
    return { kind: 'duplicate' };
  }
  if (event.sequence !== currentVersion + 1) {
    throw new OutOfSequenceError(event.orderId, currentVersion + 1, event.sequence);
  }
  const next = evolve(current, event);
  return {
    kind: 'apply',
    projection: {
      ...next,
      version: event.sequence,
      lastEventId: event.eventId,
      updatedAt: event.occurredAt,
    },
  };
};
