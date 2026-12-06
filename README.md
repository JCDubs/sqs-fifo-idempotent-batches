# 10,000 Messages in One Lambda Batch? Make Your FIFO Consumer Idempotent First 💥

[![ci](https://github.com/JCDubs/sqs-fifo-idempotent-batches/actions/workflows/ci.yml/badge.svg)](https://github.com/JCDubs/sqs-fifo-idempotent-batches/actions/workflows/ci.yml)

Companion code for my blog post **[10,000 Messages in One Lambda Batch? Make Your FIFO Consumer Idempotent First 💥](https://jcdubs.com/blog/sqs-fifo-big-batches)**.

SQS FIFO can now hand Lambda up to 10,000 messages at once, and on-demand functions with event sources can run for up to 30 minutes. That's great news, as long as one bad message can't drag the whole batch back onto the queue with it.

This repo builds an order events consumer that's safe to run with big batches:

- **One group at a time**: a poison message fails its own order (message group) and that order's later messages, while every other order in the batch carries on.
- **Idempotent writes**: every event is applied to the order projection in DynamoDB with a conditional write, so a redelivered event is a no-op.
- **A remaining-time guard**: when the function gets close to its timeout it stops, and hands the unprocessed messages back as failures instead of timing out and replaying the lot.

<!-- JCDubs: add a line here about why you built this, if you'd like one. -->

## What's in here

- **An AWS CDK v2 app in TypeScript**: a FIFO queue and FIFO dead-letter queue, a Lambda consumer on a provisioned-mode event source mapping (batch size 10,000, 5 second batch window, `ReportBatchItemFailures`) and a DynamoDB table for the order projection.
- **Ports and adapters**: business rules in `src/domain`, use cases in `src/application`, interfaces in `src/ports` and AWS-specific code in `src/adapters`.
- **Powertools for AWS Lambda (TypeScript)**: `SqsFifoPartialProcessorAsync` with `skipGroupOnError: true` for partial batch responses.
- **A load script** (`scripts/send-messages.ts`) that sends N messages across M orders, with an option to inject a poison message.
- **Tests**: Jest unit tests with in-memory fakes, a failure-injection test, adapter tests for the DynamoDB repository and CDK assertion tests.
- **cdk-nag** AWS Solutions checks, which fail the synth on any unacknowledged finding.
- **CI** with GitHub Actions: format, lint, type check, test and `cdk synth` on every push and pull request.

## How it works

Each message is an order event. The `orderId` is the SQS `MessageGroupId`, so every event for one order is delivered in order, and the `eventId` is the `MessageDeduplicationId`. The producer also gives every event a per-order `sequence` number, starting at 1.

The order projection in DynamoDB stores the sequence number of the last event it applied as its `version`. For each message the consumer:

1. Checks there's still enough time left (`context.getRemainingTimeInMillis()` against a 30 second safety margin).
2. Parses the message body into an order event. A body that can never be valid throws, which makes it a poison message.
3. Reads the projection and decides: an event at or below the current version is a duplicate (do nothing), the next event in sequence is applied, and anything else is a gap (fail).
4. Saves the new projection with a conditional write: `attribute_not_exists(orderId)` for a new order, `#version = :expectedVersion` for an existing one.

Powertools returns every failed message in `batchItemFailures`. With `skipGroupOnError: true`, a failure also fails the rest of that message group in the batch, so an order's later events never jump ahead of the one that failed.

### Why not Powertools idempotency?

Powertools has an [idempotency utility](https://docs.powertools.aws.dev/lambda/typescript/latest/features/idempotency/) backed by DynamoDB, and it's a good fit when the side effect can't carry its own idempotency check. Here, the side effect is a DynamoDB write, so the idempotency check can live in the same conditional write:

- **One write per event** instead of the extra in-progress and completed records Powertools writes for every message. With 10,000 messages a batch, that adds up.
- **Atomic**: the "have I applied this?" check and the change happen in the same request, so there's no window where one succeeds and the other doesn't.
- **No expiry window**: Powertools records expire. The version on the projection doesn't, so an event replayed days later (say from a DLQ redrive) is still a no-op.

The trade-off is that the producer has to supply a per-order sequence number.

## Project layout

```text
bin/app.ts                 # CDK app entry point (cdk-nag applied here)
lib/                       # CDK stack and constructs (FIFO queue + DLQ, consumer)
src/domain/                # order events and the order projection rules, no AWS or I/O
src/application/           # apply-an-event use case and the time guard
src/ports/                 # order projection repository and remaining time interfaces
src/adapters/primary/      # the Lambda handler (composition root) and batch consumer
src/adapters/secondary/    # DynamoDB repository and Lambda remaining time
scripts/                   # load script and the order event generator it uses
test/unit/                 # domain, use case, consumer and failure-injection tests
test/adapters/             # DynamoDB repository tests
test/infra/                # CDK assertion and cdk-nag tests
```

## Prerequisites

- Node.js 24 or later (`nvm use` picks up `.nvmrc`)
- An AWS account and credentials configured for the AWS CLI
- The account and region bootstrapped for the CDK: `npx cdk bootstrap`

## Getting started

```bash
git clone https://github.com/JCDubs/sqs-fifo-idempotent-batches.git
cd sqs-fifo-idempotent-batches
npm ci
npm run verify   # format, lint, type check, test and synth
```

## Deploy and try it

The stack deploys to the region in your AWS profile (for example eu-west-2):

```bash
npm run deploy
```

The consumer's timeout defaults to 30 minutes, which makes the queue's visibility timeout just over 3 hours (six times the function timeout plus the batch window). Failed messages only come back once that runs out. To watch retries and the dead-letter queue within an hour or so, deploy with a shorter timeout instead:

```bash
npx cdk deploy -c consumerTimeoutMinutes=2
```

Grab the queue URL from the stack outputs:

```bash
QUEUE_URL=$(aws cloudformation describe-stacks \
  --stack-name SqsFifoIdempotentBatchesStack \
  --query "Stacks[0].Outputs[?OutputKey=='QueueUrl'].OutputValue" \
  --output text)
```

Send 10,000 events across 1,000 orders. A batch holds at most 10 messages per message group, so a 10,000-message batch needs at least 1,000 groups:

```bash
npm run send -- --queue-url "$QUEUE_URL" --messages 10000 --groups 1000
```

Now inject a poison message (the second event of the first order has a negative quantity):

```bash
npm run send -- --queue-url "$QUEUE_URL" --messages 1000 --groups 100 --poison
```

The consumer's `Batch processed` log lines show how many messages each batch received and failed. Every order except the first reaches `SHIPPED` in the table, while the first stays `PLACED`. After five receives the poison message moves to the dead-letter queue. The rest of that order follows it, because the consumer refuses to apply events over a gap.

To see idempotency at work, send the same run twice with a fixed run id. SQS drops duplicates sent within its five-minute deduplication window, so wait at least that long before the second send. The consumer then receives every event again and treats them all as duplicates:

```bash
npm run send -- --queue-url "$QUEUE_URL" --messages 100 --groups 10 --run-id replay-demo
# wait at least 5 minutes
npm run send -- --queue-url "$QUEUE_URL" --messages 100 --groups 10 --run-id replay-demo
```

## Seeing a full batch

Batch size is a ceiling, not a target. Lambda invokes the function as soon as one of these happens:

- **The batch is full:** it holds 10,000 messages.
- **The batch window runs out:** 5 seconds in this stack.
- **The payload hits 6 MB:** Lambda's invoke payload limit.

When you send from your laptop, messages trickle in at a few hundred per batch window, so each invocation gets a few hundred messages. That's the stack working as it should. Provisioned mode also runs at least 2 pollers, and each poller builds its own batches, so a busy queue is split between them.

To see big batches, pause the consumer, fill the queue, then switch the consumer back on. First find the function and its event source mapping:

```bash
FUNCTION_NAME=$(aws cloudformation describe-stacks \
  --stack-name SqsFifoIdempotentBatchesStack \
  --query "Stacks[0].Outputs[?OutputKey=='ConsumerFunctionName'].OutputValue" \
  --output text)

MAPPING_ID=$(aws lambda list-event-source-mappings \
  --function-name "$FUNCTION_NAME" \
  --query "EventSourceMappings[0].UUID" \
  --output text)
```

Then pause, fill and resume. Use at least 1,000 orders, because a batch holds at most 10 messages from each order:

```bash
aws lambda update-event-source-mapping --uuid "$MAPPING_ID" --no-enabled
# wait until the mapping's State is Disabled
aws lambda get-event-source-mapping --uuid "$MAPPING_ID" --query State

npm run send -- --queue-url "$QUEUE_URL" --messages 10000 --groups 1000

aws lambda update-event-source-mapping --uuid "$MAPPING_ID" --enabled
```

The backlog is still shared between the pollers, so expect a handful of large batches rather than exactly one of 10,000.

To see the size of every batch, run this CloudWatch Logs Insights query against the consumer's log group:

```text
filter message = "Batch processed"
| fields @timestamp, received, failed
| sort @timestamp asc
```

## Clean up

Everything in the stack is set to be deleted with it, so this leaves nothing behind:

```bash
npm run destroy
```

## Cost

The queues, table and function are pay-per-use. The event source mapping runs in provisioned mode, though, which is billed for its minimum pollers even when the queue is empty, so don't leave the stack running. See [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/) for current prices.

<!-- JCDubs: add a cost figure from your own test run, if you'd like one. -->

## Licence

[MIT](LICENSE). Feel free to fork the repo and use it in your own projects 🚀.
