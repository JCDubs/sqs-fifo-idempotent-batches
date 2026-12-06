import type { RemainingTime } from '../ports/remaining-time';

export class OutOfTimeError extends Error {
  constructor(remainingMillis: number, safetyMarginMillis: number) {
    super(
      `Stopping with ${remainingMillis} ms left (safety margin ${safetyMarginMillis} ms), ` +
        'so this message goes back to the queue',
    );
    this.name = 'OutOfTimeError';
  }
}

/**
 * Stops work before the function times out. If Lambda times out mid-batch,
 * the whole batch is retried; failing the remaining messages ourselves means
 * only the unprocessed ones come back.
 */
export class TimeGuard {
  constructor(
    private readonly remainingTime: RemainingTime,
    private readonly safetyMarginMillis: number,
  ) {}

  assertTimeLeft(): void {
    const remaining = this.remainingTime.remainingMillis();
    if (remaining < this.safetyMarginMillis) {
      throw new OutOfTimeError(remaining, this.safetyMarginMillis);
    }
  }
}
