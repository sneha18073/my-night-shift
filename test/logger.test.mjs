import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { createLogger } from '../src/logger.mjs';
import { archiveIfNewNight, summarize, tonight } from '../src/night.mjs';
import { createStateStore, newState, writeJsonAtomic } from '../src/state.mjs';

test('the logger writes timestamped lines into runs/', () => {
  const runsDir = join(mkdtempSync(join(tmpdir(), 'night-runs-')), 'runs');
  const clock = () => new Date('2026-05-01T02:00:00.000Z');
  const { file, log } = createLogger(runsDir, clock);
  log('scout', 'scout_outdated', 'found 3', { n: 3 });
  log('updater', 'run_tests', 'passed');
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
  assert.match(basename(file), /^run-2026-05-01T02-00-00-000Z-\d+\.log$/);
  assert.equal(lines[0], '2026-05-01T02:00:00.000Z [scout] scout_outdated: found 3 {"n":3}');
  assert.equal(lines[1], '2026-05-01T02:00:00.000Z [updater] run_tests: passed');
});

test('tonight is the UTC date', () => {
  assert.equal(tonight(new Date('2026-05-01T23:59:59Z')), '2026-05-01');
});

test('an earlier night is archived only when its queue is empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'night-archive-'));
  const store = createStateStore(join(dir, 'night-watch.json'));
  const log = () => undefined;
  const state = newState('2026-04-30');
  state.queue = [{ name: 'ms', current: '2.0.0', latest: '2.1.3' }];
  writeJsonAtomic(store.file, state);
  assert.equal(archiveIfNewNight(store, dir, log, '2026-05-01'), false);
  store.update((s) => {
    s.queue = [];
  });
  assert.equal(archiveIfNewNight(store, dir, log, '2026-05-01'), true);
  assert.equal(store.read(), null);
  assert.equal(summarize(null).scout, 'pending');
});
