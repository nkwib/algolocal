/**
 * Helpers for tests that need fake time to pass. See tests/harness/virtualTime.js.
 */
import { jest } from '@jest/globals';

/**
 * Jump fake time from timer to timer until `promise` settles.
 *
 * For a test that waits on a timeout it cannot schedule itself (a per-case budget armed
 * somewhere inside the code under test). Due timers still run first, so only the wait is
 * skipped.
 */
export async function advanceUntilSettled<T>(promise: Promise<T>): Promise<T> {
  let settled = false;
  const watched = promise.then(() => { settled = true; }, () => { settled = true; });
  while (!settled) await jest.advanceTimersToNextTimerAsync();
  await watched;
  return promise;
}

/**
 * Let fake time jump to the next timer whenever nothing is due, for the rest of this
 * test file. For tests that run the opslab Go CLI, whose runtime sleeps on setTimeout.
 * See tests/harness/virtualTime.js.
 */
export function autoAdvanceFakeTime(): void {
  (require('./virtualTime') as { autoAdvanceFakeTime(on?: boolean): void }).autoAdvanceFakeTime(true);
}
