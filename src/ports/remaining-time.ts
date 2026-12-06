/**
 * Secondary (driven) port: how long the current invocation has left. In
 * Lambda this comes from the context object; in tests it's a fake.
 */
export interface RemainingTime {
  remainingMillis(): number;
}
