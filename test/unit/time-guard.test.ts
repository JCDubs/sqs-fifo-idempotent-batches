import { OutOfTimeError, TimeGuard } from '../../src/application/time-guard';

const guardWith = (remainingMillis: number): TimeGuard =>
  new TimeGuard({ remainingMillis: () => remainingMillis }, 30_000);

describe('TimeGuard', () => {
  it('lets work continue while there is more time left than the safety margin', () => {
    expect(() => guardWith(30_000).assertTimeLeft()).not.toThrow();
  });

  it('stops work once the remaining time drops below the safety margin', () => {
    expect(() => guardWith(29_999).assertTimeLeft()).toThrow(OutOfTimeError);
  });
});
