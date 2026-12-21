import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  bumpAttempts,
  completePackage,
  createStateStore,
  failPackage,
  newState,
  nextPending,
  readJson,
  writeJsonAtomic
} from '../src/state.mjs';

const item = { name: 'ms', current: '2.0.0', latest: '2.1.3', wanted: '2.0.0' };

function stateWithQueue() {
  const state = newState('2026-01-01');
  state.queue = [item];
  return state;
}

test('completePackage moves a queued package to done once', () => {
  const state = completePackage(stateWithQueue(), 'ms', 't1');
  assert.deepEqual(state.queue, []);
  assert.deepEqual(state.done, [{ name: 'ms', from: '2.0.0', to: '2.1.3', at: 't1' }]);
  completePackage(state, 'ms', 't2');
  assert.equal(state.done.length, 1);
});

test('failPackage records the reason and ignores unknown packages', () => {
  const state = failPackage(stateWithQueue(), 'ms', 'tests failed', 't1');
  assert.equal(state.failed[0].reason, 'tests failed');
  assert.equal(failPackage(state, 'nope', 'x', 't2').failed.length, 1);
});

test('nextPending and bumpAttempts', () => {
  const state = stateWithQueue();
  assert.equal(nextPending(state).name, 'ms');
  assert.equal(bumpAttempts(state, 'ms'), 1);
  assert.equal(bumpAttempts(state, 'ms'), 2);
  assert.equal(nextPending(newState('x')), null);
});

test('the store survives a restart and leaves no temp file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'night-state-'));
  const file = join(dir, 'state.json');
  writeJsonAtomic(file, stateWithQueue());
  const store = createStateStore(file);
  store.update((state) => completePackage(state, 'ms', 't1'));
  assert.equal(createStateStore(file).read().done.length, 1);
  assert.equal(existsSync(`${file}.tmp`), false);
  assert.equal(readJson(join(dir, 'missing.json')), null);
});
