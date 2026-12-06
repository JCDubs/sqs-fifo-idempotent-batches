import { InvalidOrderEventError, parseOrderEvent } from '../../src/domain/order-event';

const base = {
  eventId: 'order-1-1',
  orderId: 'order-1',
  sequence: 1,
  occurredAt: '2026-12-01T09:00:00.000Z',
};

describe('parseOrderEvent', () => {
  it('parses each kind of order event', () => {
    expect(parseOrderEvent({ ...base, type: 'OrderPlaced', customerId: 'c-1' })).toEqual({
      ...base,
      type: 'OrderPlaced',
      customerId: 'c-1',
    });
    expect(
      parseOrderEvent({
        ...base,
        type: 'ItemAdded',
        sku: 'SKU-1',
        quantity: 2,
        unitPricePence: 499,
      }),
    ).toEqual({ ...base, type: 'ItemAdded', sku: 'SKU-1', quantity: 2, unitPricePence: 499 });
    expect(parseOrderEvent({ ...base, type: 'OrderPaid' })).toEqual({ ...base, type: 'OrderPaid' });
    expect(parseOrderEvent({ ...base, type: 'OrderShipped' })).toEqual({
      ...base,
      type: 'OrderShipped',
    });
  });

  it('ignores fields an event type does not use', () => {
    expect(parseOrderEvent({ ...base, type: 'OrderPaid', extra: true })).toEqual({
      ...base,
      type: 'OrderPaid',
    });
  });

  it.each([
    ['not an object', 'hello'],
    ['an array', []],
    ['an unknown type', { ...base, type: 'OrderExploded' }],
    ['a missing order id', { ...base, orderId: '', type: 'OrderPaid' }],
    ['a zero sequence', { ...base, sequence: 0, type: 'OrderPaid' }],
    ['a bad timestamp', { ...base, occurredAt: 'yesterday', type: 'OrderPaid' }],
    [
      'a negative quantity',
      { ...base, type: 'ItemAdded', sku: 'S', quantity: -1, unitPricePence: 1 },
    ],
    [
      'a fractional price',
      { ...base, type: 'ItemAdded', sku: 'S', quantity: 1, unitPricePence: 1.5 },
    ],
  ])('rejects %s', (_case, input) => {
    expect(() => parseOrderEvent(input)).toThrow(InvalidOrderEventError);
  });
});
