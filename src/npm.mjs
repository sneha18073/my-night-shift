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

export function runNpm(args, cwd, timeoutMs) {
  const result = spawnSync(process.execPath, [findNpmCli(), ...args], {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error?.message ?? null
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
