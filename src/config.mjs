import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseStepDelaySeconds } from './pause.mjs';

const root = resolve(import.meta.dirname, '..');
const envFile = join(root, '.env');

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

function fromRoot(value, fallback) {
  return resolve(root, value || fallback);
}

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  root,
  appDir: fromRoot(process.env.SAMPLE_APP_DIR, 'sample-app'),
  stateDir: fromRoot(process.env.STATE_DIR, 'state'),
  runsDir: fromRoot(process.env.RUNS_DIR, 'runs'),
  maxAttempts: positiveInt(process.env.MAX_ATTEMPTS, 3),
  npmTimeoutMs: positiveInt(process.env.NPM_TIMEOUT_MS, 300_000),
  watchIntervalMs: positiveInt(process.env.WATCH_INTERVAL_MINUTES, 10) * 60_000,
  stepDelaySeconds: parseStepDelaySeconds(process.env.STEP_DELAY_SECONDS)
};
