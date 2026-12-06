import type { OrderProjection } from '../domain/order-projection';

/**
 * Thrown when a conditional save finds the stored version has moved on, so
 * the projection we read is stale. The message is retried and, on the next
 * attempt, the event is recognised as a duplicate or applied cleanly.
 */
export class StaleProjectionError extends Error {
  constructor(orderId: string, expectedVersion: number) {
    super(`Order ${orderId} is no longer at version ${expectedVersion}`);
    this.name = 'StaleProjectionError';
  }
}

/**
 * Secondary (driven) port for the order read model. The application depends
 * on this interface, never on DynamoDB directly.
 */
export interface OrderProjectionRepository {
  get(orderId: string): Promise<OrderProjection | undefined>;

  /**
   * Saves the projection only if the stored version still equals
   * `expectedVersion` (0 means "no projection yet"). Throws a
   * StaleProjectionError otherwise.
   */
  save(projection: OrderProjection, expectedVersion: number): Promise<void>;
}
