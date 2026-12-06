import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  GetCommand,
  PutCommand,
  type DynamoDBDocumentClient,
  type PutCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { OrderProjection, OrderStatus } from '../../domain/order-projection';
import {
  StaleProjectionError,
  type OrderProjectionRepository,
} from '../../ports/order-projection-repository';

const STATUSES: readonly OrderStatus[] = ['PLACED', 'PAID', 'SHIPPED'];

const toStatus = (value: unknown): OrderStatus => {
  const status = STATUSES.find((candidate) => candidate === value);
  if (!status) {
    throw new Error(`Unexpected order status in the table: ${String(value)}`);
  }
  return status;
};

/**
 * A new order must not exist yet; an existing one must still be at the
 * version we read. Either way, a stale or replayed write fails the condition.
 */
const versionCondition = (
  expectedVersion: number,
): Pick<
  PutCommandInput,
  'ConditionExpression' | 'ExpressionAttributeNames' | 'ExpressionAttributeValues'
> =>
  expectedVersion === 0
    ? { ConditionExpression: 'attribute_not_exists(orderId)' }
    : {
        ConditionExpression: '#version = :expectedVersion',
        ExpressionAttributeNames: { '#version': 'version' },
        ExpressionAttributeValues: { ':expectedVersion': expectedVersion },
      };

const toProjection = (item: Record<string, unknown>): OrderProjection => ({
  orderId: String(item.orderId),
  customerId: String(item.customerId),
  status: toStatus(item.status),
  itemCount: Number(item.itemCount),
  totalPence: Number(item.totalPence),
  version: Number(item.version),
  lastEventId: String(item.lastEventId),
  updatedAt: String(item.updatedAt),
});

/** Secondary adapter: implements the OrderProjectionRepository port with DynamoDB. */
export class DynamoDbOrderProjectionRepository implements OrderProjectionRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async get(orderId: string): Promise<OrderProjection | undefined> {
    const { Item } = await this.client.send(
      new GetCommand({ TableName: this.tableName, Key: { orderId }, ConsistentRead: true }),
    );
    return Item ? toProjection(Item) : undefined;
  }

  async save(projection: OrderProjection, expectedVersion: number): Promise<void> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: projection,
          ...versionCondition(expectedVersion),
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) {
        throw new StaleProjectionError(projection.orderId, expectedVersion);
      }
      throw error;
    }
  }
}
