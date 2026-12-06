import type { OrderEvent } from '../../src/domain/order-event';
import {
  decide,
  InvalidTransitionError,
  OutOfSequenceError,
  type OrderProjection,
} from '../../src/domain/order-projection';

const at = '2026-12-01T09:00:00.000Z';
const event = (
  type: OrderEvent['type'],
  sequence: number,
  extra: Record<string, unknown> = {},
): OrderEvent =>
  ({
    eventId: `order-1-${sequence}`,
    orderId: 'order-1',
    sequence,
    occurredAt: at,
    type,
    ...extra,
  }) as OrderEvent;

const placed: OrderProjection = {
  orderId: 'order-1',
  customerId: 'c-1',
  status: 'PLACED',
  itemCount: 0,
  totalPence: 0,
  version: 1,
  lastEventId: 'order-1-1',
  updatedAt: at,
};

const applied = (current: OrderProjection | undefined, next: OrderEvent): OrderProjection => {
  const decision = decide(current, next);
  if (decision.kind !== 'apply') {
    throw new Error('Expected the event to be applied');
  }
  return decision.projection;
};

describe('decide', () => {
  it('creates the projection from OrderPlaced', () => {
    expect(applied(undefined, event('OrderPlaced', 1, { customerId: 'c-1' }))).toEqual(placed);
  });

  it('adds item quantities and totals', () => {
    const next = applied(
      placed,
      event('ItemAdded', 2, { sku: 'S', quantity: 3, unitPricePence: 250 }),
    );
    expect(next).toMatchObject({
      itemCount: 3,
      totalPence: 750,
      version: 2,
      lastEventId: 'order-1-2',
    });
  });

  it('moves a placed order to paid and then shipped', () => {
    const paid = applied(placed, event('OrderPaid', 2));
    expect(paid.status).toBe('PAID');
    expect(applied(paid, event('OrderShipped', 3)).status).toBe('SHIPPED');
  });

  it('treats an event at or below the current version as a duplicate', () => {
    expect(decide(placed, event('OrderPlaced', 1, { customerId: 'c-1' }))).toEqual({
      kind: 'duplicate',
    });
  });

  it('refuses to skip over a missing event', () => {
    expect(() => decide(placed, event('OrderPaid', 3))).toThrow(OutOfSequenceError);
  });

  it.each([
    ['place an order twice', placed, event('OrderPlaced', 2, { customerId: 'c-1' })],
    [
      'add items to an unknown order',
      undefined,
      event('ItemAdded', 1, { quantity: 1, unitPricePence: 1 }),
    ],
    ['ship an unpaid order', placed, event('OrderShipped', 2)],
    [
      'add items to a paid order',
      { ...placed, status: 'PAID' as const },
      event('ItemAdded', 2, { quantity: 1, unitPricePence: 1 }),
    ],
  ])("won't %s", (_case, current, next) => {
    expect(() => decide(current, next)).toThrow(InvalidTransitionError);
  });
});
