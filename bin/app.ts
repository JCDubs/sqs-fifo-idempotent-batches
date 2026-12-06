#!/usr/bin/env node
import { App, Duration, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { OrderEventsStack } from '../lib/order-events-stack';

const app = new App();

// Optional: `npx cdk deploy -c consumerTimeoutMinutes=2` for faster retries while experimenting.
const consumerTimeoutFromContext = (): Duration | undefined => {
  const value: unknown = app.node.tryGetContext('consumerTimeoutMinutes');
  if (value === undefined) {
    return undefined;
  }
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 1) {
    throw new Error('consumerTimeoutMinutes must be a positive whole number');
  }
  return Duration.minutes(minutes);
};

new OrderEventsStack(app, 'SqsFifoIdempotentBatchesStack', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  consumerTimeout: consumerTimeoutFromContext(),
});

// Fail synth on any unacknowledged AWS Solutions finding.
Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
