import { eventTypesFor, generateOrderEvents } from '../../scripts/order-event-generator';

describe('generateOrderEvents', () => {
  it('spreads the messages across the groups', () => {
    const orders = generateOrderEvents({ messages: 23, groups: 5, runId: 'run', poison: false });

    expect(orders.map((order) => order.length)).toEqual([5, 5, 5, 4, 4]);
    expect(new Set(orders.flat().map((message) => message.deduplicationId)).size).toBe(23);
  });

  it('keeps every message of an order in one group, in sequence', () => {
    const [order] = generateOrderEvents({ messages: 5, groups: 1, runId: 'run', poison: false });

    expect(order?.map((message) => message.groupId)).toEqual(Array(5).fill('order-run-00000'));
    expect(order?.map((message) => JSON.parse(message.body).sequence)).toEqual([1, 2, 3, 4, 5]);
  });

  it('builds a valid order lifecycle for any length', () => {
    expect(eventTypesFor(1)).toEqual(['OrderPlaced']);
    expect(eventTypesFor(3)).toEqual(['OrderPlaced', 'ItemAdded', 'OrderPaid']);
    expect(eventTypesFor(5)).toEqual([
      'OrderPlaced',
      'ItemAdded',
      'ItemAdded',
      'OrderPaid',
      'OrderShipped',
    ]);
  });

  it('poisons only the second event of the first order', () => {
    const orders = generateOrderEvents({ messages: 10, groups: 2, runId: 'run', poison: true });
    const quantities = orders
      .flat()
      .map((message) => JSON.parse(message.body))
      .filter((body) => body.type === 'ItemAdded')
      .map((body) => `${body.eventId}:${body.quantity}`);

    expect(quantities).toEqual([
      'order-run-00000-2:-1',
      'order-run-00000-3:1',
      'order-run-00001-2:1',
      'order-run-00001-3:1',
    ]);
  });
});
