import type { Context } from 'aws-lambda';
import type { RemainingTime } from '../../ports/remaining-time';

/** Secondary adapter: reads the time left from the Lambda context. */
export const lambdaRemainingTime = (context: Context): RemainingTime => ({
  remainingMillis: () => context.getRemainingTimeInMillis(),
});
