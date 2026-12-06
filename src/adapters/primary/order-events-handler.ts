import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Logger } from '@aws-lambda-powertools/logger';
import { ApplyOrderEventUseCase } from '../../application/apply-order-event-use-case';
import { DynamoDbOrderProjectionRepository } from '../secondary/dynamodb-order-projection-repository';
import { createOrderEventsHandler } from './order-events-consumer';

/**
 * Composition root for the order events consumer: the only place the
 * DynamoDB adapter is wired into the use case.
 */
const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} must be set`);
  }
  return value;
};

const safetyMarginMillis = Number(requireEnv('SAFETY_MARGIN_MILLIS'));
if (!Number.isInteger(safetyMarginMillis) || safetyMarginMillis <= 0) {
  throw new Error('SAFETY_MARGIN_MILLIS must be a positive whole number');
}

const projections = new DynamoDbOrderProjectionRepository(
  DynamoDBDocumentClient.from(new DynamoDBClient({})),
  requireEnv('TABLE_NAME'),
);

export const handler = createOrderEventsHandler({
  applyOrderEvent: new ApplyOrderEventUseCase(projections),
  safetyMarginMillis,
  logger: new Logger(),
});
