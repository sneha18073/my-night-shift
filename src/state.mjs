import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function readJson(file) {
  if (!existsSync(file)) {
    return null;
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Write to a temp file, then rename, so a kill mid-write leaves the old file whole. */
export function writeJsonAtomic(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(data, null, 2));
  renameSync(temp, file);
}

export function removeFile(file) {
  rmSync(file, { force: true });
}

export function newState(night) {
  return {
    version: 1,
    night,
    scout: { status: 'pending', finishedAt: null },
    queue: [],
    done: [],
    failed: [],
    attempts: {}
  };
}

export function nextPending(state) {
  return state.queue[0] ?? null;
}

function withoutPackage(state, name) {
  return state.queue.filter((item) => item.name !== name);
}

export function completePackage(state, name, at) {
  const item = state.queue.find((entry) => entry.name === name);
  if (!item || state.done.some((entry) => entry.name === name)) {
    return state;
  }
  state.done.push({ name, from: item.current, to: item.latest, at });
  state.queue = withoutPackage(state, name);
  return state;
}

export function failPackage(state, name, reason, at) {
  if (!state.queue.some((entry) => entry.name === name)) {
    return state;
  }
  state.failed.push({ name, reason, at });
  state.queue = withoutPackage(state, name);
  return state;
}

export function bumpAttempts(state, name) {
  state.attempts[name] = (state.attempts[name] ?? 0) + 1;
  return state.attempts[name];
}

/** A small store: every update is read, changed and written back atomically. */
export function createStateStore(file) {
  return {
    file,
    read: () => readJson(file),
    write: (state) => writeJsonAtomic(file, state),
    update(mutator) {
      const state = readJson(file);
      if (!state) {
        throw new Error(`No state file at ${file}`);
      }
      mutator(state);
      writeJsonAtomic(file, state);
      return state;
    }
  };
}
