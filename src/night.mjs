import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { newState } from './state.mjs';

export function tonight(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** A saved state from an earlier night is archived once its queue is empty; unfinished work carries on. */
export function archiveIfNewNight(store, stateDir, log, night = tonight(), onArchive = () => undefined) {
  const state = store.read();
  if (!state || state.night === night || state.queue.length > 0) {
    return false;
  }
  onArchive(state);
  renameSync(store.file, join(stateDir, `night-watch-${state.night}.json`));
  log('main', 'archive', `archived finished night ${state.night}`);
  return true;
}

export function prepareState(store, night = tonight()) {
  if (!store.read()) {
    store.write(newState(night));
  }
}

export function summarize(state) {
  if (!state) {
    return { night: null, scout: 'pending', queued: [], done: [], failed: [] };
  }
  return {
    night: state.night,
    scout: state.scout.status,
    queued: state.queue.map((item) => item.name),
    done: state.done.map((item) => `${item.name} ${item.from} -> ${item.to}`),
    failed: state.failed.map((item) => `${item.name}: ${item.reason}`)
  };
}
