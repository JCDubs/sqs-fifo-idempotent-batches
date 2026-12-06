import type { OrderProjection } from '../../src/domain/order-projection';
import {
  StaleProjectionError,
  type OrderProjectionRepository,
} from '../../src/ports/order-projection-repository';

/** Behaves like the DynamoDB adapter, including the version condition. */
export class InMemoryOrderProjectionRepository implements OrderProjectionRepository {
  readonly projections = new Map<string, OrderProjection>();
  writes = 0;

  async get(orderId: string): Promise<OrderProjection | undefined> {
    return this.projections.get(orderId);
  }

  async save(projection: OrderProjection, expectedVersion: number): Promise<void> {
    const storedVersion = this.projections.get(projection.orderId)?.version ?? 0;
    if (storedVersion !== expectedVersion) {
      throw new StaleProjectionError(projection.orderId, expectedVersion);
    }
    this.projections.set(projection.orderId, projection);
    this.writes += 1;
  }
}
