import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const PACKAGE_NAME = /^(?:@[a-z\d][\w.~-]*\/)?[a-z\d][\w.~-]*$/;

export function assertPackageName(name) {
  if (typeof name !== 'string' || !PACKAGE_NAME.test(name)) {
    throw new Error(`Invalid package name: ${String(name)}`);
  }
  return name;
}

/** Find npm's JavaScript entry point so npm runs without a shell on every OS. */
export function findNpmCli() {
  const nodeDir = dirname(process.execPath);
  const candidates = [
    process.env.npm_execpath,
    join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  ];
  const found = candidates.find((path) => path?.endsWith('.js') && existsSync(path));
  if (!found) {
    throw new Error('Could not locate npm-cli.js next to the node binary');
  }
  return found;
}

/** Thrown when a Ctrl+C or a kill stops a step. The step is not done and not failed: it runs again on restart. */
export class InterruptedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InterruptedError';
  }
}

// 0xC000013A (STATUS_CONTROL_C_EXIT), as Node reports it unsigned and as a signed 32-bit value.
const INTERRUPT_EXIT_CODES = new Set([3221225786, -1073741510]);
const INTERRUPT_SIGNALS = new Set(['SIGINT', 'SIGTERM']);

let interruptSeen = false;

/** True once an npm step in the current workflow run was interrupted. */
export function interruptRequested() {
  return interruptSeen;
}

export function clearInterrupt() {
  interruptSeen = false;
}

/** A timeout also ends with SIGTERM, but it is a real failure, so only a run without an error counts. */
function wasInterrupted(result) {
  if (result.error) {
    return false;
  }
  return INTERRUPT_EXIT_CODES.has(result.status) || INTERRUPT_SIGNALS.has(result.signal);
}

export function runNpm(args, cwd, timeoutMs) {
  const result = spawnSync(process.execPath, [findNpmCli(), ...args], {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs
  });
  const interrupted = wasInterrupted(result);
  if (interrupted) {
    interruptSeen = true;
  }
  return {
    status: result.status ?? -1,
    signal: result.signal ?? null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error?.message ?? null,
    interrupted
  };
}

export function parseOutdated(stdout) {
  if (!stdout.trim()) {
    return [];
  }
  return Object.entries(JSON.parse(stdout))
    .map(([name, info]) => ({
      name,
      current: info.current ?? null,
      wanted: info.wanted ?? null,
      latest: info.latest ?? null
    }))
    .filter((item) => item.latest && item.current !== item.latest)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function tail(text, max = 1500) {
  return text.length > max ? text.slice(-max) : text;
}

/** `npm outdated` exits 1 when something is outdated, so only other codes are errors. */
export function listOutdated(appDir, timeoutMs) {
  const result = runNpm(['outdated', '--json'], appDir, timeoutMs);
  if (result.error || result.status > 1 || result.status < 0) {
    throw new Error(`npm outdated failed: ${result.error ?? tail(result.stderr)}`);
  }
  return parseOutdated(result.stdout);
}

export function installLatest(appDir, name, timeoutMs) {
  return runNpm(['install', `${assertPackageName(name)}@latest`, '--no-audit', '--no-fund'], appDir, timeoutMs);
}

export function installFromLock(appDir, timeoutMs) {
  return runNpm(['install', '--no-audit', '--no-fund'], appDir, timeoutMs);
}

export function runTests(appDir, timeoutMs) {
  return runNpm(['test'], appDir, timeoutMs);
}
