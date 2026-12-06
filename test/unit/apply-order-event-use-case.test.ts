import { ApplyOrderEventUseCase } from '../../src/application/apply-order-event-use-case';
import type { OrderEvent } from '../../src/domain/order-event';
import { StaleProjectionError } from '../../src/ports/order-projection-repository';
import { InMemoryOrderProjectionRepository } from '../fakes/in-memory-order-projection-repository';

const placed: OrderEvent = {
  type: 'OrderPlaced',
  eventId: 'order-1-1',
  orderId: 'order-1',
  sequence: 1,
  occurredAt: '2026-12-01T09:00:00.000Z',
  customerId: 'c-1',
};

const paid: OrderEvent = { ...placed, type: 'OrderPaid', eventId: 'order-1-2', sequence: 2 };

describe('ApplyOrderEventUseCase', () => {
  it('applies a new event and saves the projection', async () => {
    const repository = new InMemoryOrderProjectionRepository();
    const useCase = new ApplyOrderEventUseCase(repository);

    await expect(useCase.execute(placed)).resolves.toBe('applied');
    await expect(useCase.execute(paid)).resolves.toBe('applied');

    expect(repository.projections.get('order-1')).toMatchObject({ status: 'PAID', version: 2 });
  });

  it('treats a redelivered event as a no-op', async () => {
    const repository = new InMemoryOrderProjectionRepository();
    const useCase = new ApplyOrderEventUseCase(repository);
    await useCase.execute(placed);
    await useCase.execute(paid);

    await expect(useCase.execute(placed)).resolves.toBe('duplicate');
    await expect(useCase.execute(paid)).resolves.toBe('duplicate');

    expect(repository.writes).toBe(2);
    expect(repository.projections.get('order-1')).toMatchObject({ status: 'PAID', version: 2 });
  });

  it('lets a stale write fail so the message is retried', async () => {
    const repository = new InMemoryOrderProjectionRepository();
    const useCase = new ApplyOrderEventUseCase(repository);
    // Another writer gets in between our read and our write.
    jest.spyOn(repository, 'get').mockResolvedValueOnce(undefined);
    await repository.save(
      {
        orderId: 'order-1',
        customerId: 'c-1',
        status: 'PLACED',
        itemCount: 0,
        totalPence: 0,
        version: 1,
        lastEventId: 'order-1-1',
        updatedAt: placed.occurredAt,
      },
      0,
    );

    await expect(useCase.execute(placed)).rejects.toBeInstanceOf(StaleProjectionError);
  });
});
