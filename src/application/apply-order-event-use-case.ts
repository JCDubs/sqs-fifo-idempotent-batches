import type { OrderEvent } from '../domain/order-event';
import { decide } from '../domain/order-projection';
import type { OrderProjectionRepository } from '../ports/order-projection-repository';

export type ApplyOutcome = 'applied' | 'duplicate';

/**
 * Applies one order event to the order projection, exactly once.
 *
 * The save is conditional on the version we read, so a redelivered event is
 * a no-op and two writers can never both win.
 */
export class ApplyOrderEventUseCase {
  constructor(private readonly projections: OrderProjectionRepository) {}

  async execute(event: OrderEvent): Promise<ApplyOutcome> {
    const current = await this.projections.get(event.orderId);
    const decision = decide(current, event);
    if (decision.kind === 'duplicate') {
      return 'duplicate';
    }
    await this.projections.save(decision.projection, current?.version ?? 0);
    return 'applied';
  }
}
