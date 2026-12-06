import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDbOrderProjectionRepository } from '../../src/adapters/secondary/dynamodb-order-projection-repository';
import type { OrderProjection } from '../../src/domain/order-projection';
import { StaleProjectionError } from '../../src/ports/order-projection-repository';

const projection: OrderProjection = {
  orderId: 'order-1',
  customerId: 'c-1',
  status: 'PAID',
  itemCount: 2,
  totalPence: 998,
  version: 4,
  lastEventId: 'order-1-4',
  updatedAt: '2026-12-01T09:00:00.000Z',
};

describe('DynamoDbOrderProjectionRepository', () => {
  const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'eu-west-2' }));
  const dynamo = mockClient(documentClient);
  const repository = new DynamoDbOrderProjectionRepository(documentClient, 'orders');

  beforeEach(() => dynamo.reset());

  it('reads a projection with a strongly consistent read', async () => {
    dynamo.on(GetCommand).resolves({ Item: { ...projection } });

    await expect(repository.get('order-1')).resolves.toEqual(projection);
    expect(dynamo.commandCalls(GetCommand)[0]?.args[0].input).toEqual({
      TableName: 'orders',
      Key: { orderId: 'order-1' },
      ConsistentRead: true,
    });
  });

  it('returns undefined for an order it has never seen', async () => {
    dynamo.on(GetCommand).resolves({});

    await expect(repository.get('order-2')).resolves.toBeUndefined();
  });

  it('only creates a new order if it does not exist yet', async () => {
    dynamo.on(PutCommand).resolves({});

    await repository.save({ ...projection, version: 1 }, 0);

    expect(dynamo.commandCalls(PutCommand)[0]?.args[0].input).toMatchObject({
      ConditionExpression: 'attribute_not_exists(orderId)',
    });
  });

  it('only updates an order still at the version it read', async () => {
    dynamo.on(PutCommand).resolves({});

    await repository.save(projection, 3);

    expect(dynamo.commandCalls(PutCommand)[0]?.args[0].input).toEqual({
      TableName: 'orders',
      Item: projection,
      ConditionExpression: '#version = :expectedVersion',
      ExpressionAttributeNames: { '#version': 'version' },
      ExpressionAttributeValues: { ':expectedVersion': 3 },
    });
  });

  it('turns a failed condition into a StaleProjectionError', async () => {
    dynamo
      .on(PutCommand)
      .rejects(new ConditionalCheckFailedException({ message: 'failed', $metadata: {} }));

    await expect(repository.save(projection, 3)).rejects.toBeInstanceOf(StaleProjectionError);
  });

  it('lets other errors through', async () => {
    dynamo.on(PutCommand).rejects(new Error('throttled'));

    await expect(repository.save(projection, 3)).rejects.toThrow('throttled');
  });
});
