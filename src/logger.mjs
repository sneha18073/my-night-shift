import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function stampForFile(date) {
  return date.toISOString().replaceAll(':', '-').replace('.', '-');
}

/**
 * One log file per process start: runs/run-<timestamp>.log.
 * Every line is written synchronously so a killed process loses nothing.
 */
export function createLogger(runsDir, now = () => new Date()) {
  mkdirSync(runsDir, { recursive: true });
  const file = join(runsDir, `run-${stampForFile(now())}-${process.pid}.log`);

  function log(agent, step, message, data) {
    const extra = data === undefined ? '' : ` ${JSON.stringify(data)}`;
    appendFileSync(file, `${now().toISOString()} [${agent}] ${step}: ${message}${extra}\n`);
  }

  return { file, log };
}
