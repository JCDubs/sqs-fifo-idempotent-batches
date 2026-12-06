import { processPartialResponse, SqsFifoPartialProcessorAsync } from '@aws-lambda-powertools/batch';
import type { Logger } from '@aws-lambda-powertools/logger';
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import type {
  ApplyOrderEventUseCase,
  ApplyOutcome,
} from '../../application/apply-order-event-use-case';
import { TimeGuard } from '../../application/time-guard';
import { parseOrderEvent } from '../../domain/order-event';
import { lambdaRemainingTime } from '../secondary/lambda-remaining-time';

export interface OrderEventsConsumerDependencies {
  readonly applyOrderEvent: ApplyOrderEventUseCase;
  readonly safetyMarginMillis: number;
  readonly logger: Logger;
}

export type OrderEventsHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;

/**
 * Primary (driving) adapter: turns an SQS FIFO batch into use case calls and
 * reports partial batch failures.
 *
 * With skipGroupOnError, a failed message fails the rest of its message
 * group in this batch (keeping the group in order) while other groups carry on.
 */
export const createOrderEventsHandler =
  ({
    applyOrderEvent,
    safetyMarginMillis,
    logger,
  }: OrderEventsConsumerDependencies): OrderEventsHandler =>
  async (event, context) => {
    const timeGuard = new TimeGuard(lambdaRemainingTime(context), safetyMarginMillis);

    const recordHandler = async (record: SQSRecord): Promise<ApplyOutcome> => {
      // Out of time? Fail this message (and so the rest) rather than time out mid-batch.
      timeGuard.assertTimeLeft();
      const orderEvent = parseOrderEvent(JSON.parse(record.body));
      return applyOrderEvent.execute(orderEvent);
    };

    const response = await processPartialResponse(
      event,
      recordHandler,
      new SqsFifoPartialProcessorAsync(),
      { context, skipGroupOnError: true },
    );

    logger.info('Batch processed', {
      received: event.Records.length,
      failed: response.batchItemFailures.length,
    });
    return response;
  };
