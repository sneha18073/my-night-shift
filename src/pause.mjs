import { setTimeout as sleep } from 'node:timers/promises';

export const MAX_STEP_DELAY_SECONDS = 60;

/**
 * Read STEP_DELAY_SECONDS. Unset, empty, zero, negative or not a number all mean 0 (no pause).
 * A value above the maximum is cut down to 60.
 */
export function parseStepDelaySeconds(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return 0;
  }
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.min(seconds, MAX_STEP_DELAY_SECONDS);
}

/**
 * Wait for the given seconds. Resolves true when the whole wait passed and false when the signal
 * ended it early (Ctrl+C or SIGTERM). A signal that is already set ends the wait at once.
 */
export async function waitForPause(seconds, signal) {
  if (signal?.aborted) {
    return false;
  }
  try {
    await sleep(seconds * 1000, undefined, signal ? { signal } : undefined);
    return true;
  } catch (error) {
    if (error?.name === 'AbortError') {
      return false;
    }
    throw error;
  }
}
