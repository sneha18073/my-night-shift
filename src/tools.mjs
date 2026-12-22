import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tool } from '@future-agi/omega-core';
import {
  assertPackageName,
  InterruptedError,
  installFromLock,
  installLatest,
  interruptRequested,
  listOutdated,
  runTests,
  tail
} from './npm.mjs';
import { addNewPackages, completePackage, failPackage } from './state.mjs';

const TRACKED_FILES = ['package.json', 'package-lock.json'];

function backupDirFor(stateDir, name) {
  return join(stateDir, 'backup', assertPackageName(name).replaceAll(/[@/]/g, '_'));
}

/** Copy the dependency files once. A backup left by a crashed run is kept, never overwritten. */
function snapshot(appDir, backupDir) {
  if (existsSync(join(backupDir, 'package.json'))) {
    return false;
  }
  mkdirSync(backupDir, { recursive: true });
  for (const file of TRACKED_FILES) {
    if (existsSync(join(appDir, file))) {
      copyFileSync(join(appDir, file), join(backupDir, file));
    }
  }
  return true;
}

function restore(appDir, backupDir) {
  for (const file of TRACKED_FILES) {
    if (existsSync(join(backupDir, file))) {
      copyFileSync(join(backupDir, file), join(appDir, file));
    }
  }
}

/**
 * Plain code tools: no model is ever called. Each tool is safe to run twice,
 * because a resumed workflow may repeat the step that was running at the crash.
 */
export function createTools({ appDir, stateDir, store, log, config, now = () => new Date() }) {
  const timeout = config.npmTimeoutMs;

  const scoutOutdated = tool({
    name: 'scout_outdated',
    description: 'List outdated npm packages in the sample app and queue them.',
    inputSchema: {},
    execute: () => {
      const outdated = listOutdated(appDir, timeout);
      let fresh = [];
      store.update((state) => {
        fresh = addNewPackages(state, outdated);
        state.scout = { status: 'done', finishedAt: now().toISOString() };
      });
      log('scout', 'scout_outdated', `found ${fresh.length} new outdated package(s)`, {
        packages: fresh.map((item) => `${item.name} ${item.current} -> ${item.latest}`)
      });
      return { count: fresh.length, packages: fresh };
    }
  });

  const snapshotApp = tool({
    name: 'snapshot_app',
    description: 'Back up package.json and the lockfile before an update.',
    inputSchema: { pkg: 'string' },
    execute: ({ pkg }) => {
      const created = snapshot(appDir, backupDirFor(stateDir, pkg));
      log('updater', 'snapshot_app', created ? `backed up files for ${pkg}` : `kept existing backup for ${pkg}`);
      return { pkg, created };
    }
  });

  const updatePackage = tool({
    name: 'update_package',
    description: 'Install the latest version of one package.',
    inputSchema: { pkg: 'string' },
    execute: ({ pkg }) => {
      // A retry after an interrupt must not start another install.
      if (interruptRequested()) {
        throw new InterruptedError(`update of ${pkg} skipped: the run was interrupted`);
      }
      const result = installLatest(appDir, pkg, timeout);
      if (result.interrupted) {
        log('updater', 'update_package', `install of ${pkg} interrupted; it will run again on restart`);
        throw new InterruptedError(`npm install ${pkg}@latest was interrupted`);
      }
      if (result.error || result.status !== 0) {
        log('updater', 'update_package', `npm install failed for ${pkg}`, { status: result.status });
        throw new Error(`npm install ${pkg}@latest failed: ${result.error ?? tail(result.stderr)}`);
      }
      log('updater', 'update_package', `installed ${pkg}@latest`);
      return { pkg, updated: true };
    }
  });

  const runTestsTool = tool({
    name: 'run_tests',
    description: 'Run the sample app tests. A failing test is a result, not an error.',
    inputSchema: { pkg: 'string' },
    execute: ({ pkg }) => {
      const result = runTests(appDir, timeout);
      if (result.interrupted) {
        log('updater', 'run_tests', `tests interrupted after updating ${pkg}; it will run again on restart`);
        throw new InterruptedError(`npm test was interrupted after updating ${pkg}`);
      }
      const passed = result.status === 0 && !result.error;
      log('updater', 'run_tests', `tests ${passed ? 'passed' : 'FAILED'} after updating ${pkg}`, {
        exitCode: result.status,
        output: passed ? undefined : tail(result.stdout + result.stderr, 800)
      });
      return { pkg, passed, exitCode: result.status };
    }
  });

  const recordResult = tool({
    name: 'record_result',
    description: 'Record the package as done only if tests passed. Otherwise roll back.',
    inputSchema: { pkg: 'string', passed: 'boolean' },
    execute: ({ pkg, passed }) => {
      const backupDir = backupDirFor(stateDir, pkg);
      const at = now().toISOString();
      if (passed) {
        store.update((state) => completePackage(state, pkg, at));
        rmSync(backupDir, { recursive: true, force: true });
        log('updater', 'record_result', `recorded ${pkg} as done`);
        return { pkg, recorded: 'done' };
      }
      restore(appDir, backupDir);
      const restored = installFromLock(appDir, timeout);
      store.update((state) => failPackage(state, pkg, 'tests failed after update', at));
      rmSync(backupDir, { recursive: true, force: true });
      log('updater', 'record_result', `rolled back ${pkg}; recorded as failed`, { reinstallStatus: restored.status });
      return { pkg, recorded: 'failed' };
    }
  });

  return [scoutOutdated, snapshotApp, updatePackage, runTestsTool, recordResult];
}
