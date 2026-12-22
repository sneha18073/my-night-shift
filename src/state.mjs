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
    problems: [],
    attempts: {}
  };
}

export function nextPending(state) {
  return state.queue[0] ?? null;
}

/** Queue only packages not already queued, done or failed tonight, so a re-scan never repeats work. */
export function addNewPackages(state, outdated) {
  const seen = new Set([
    ...state.queue.map((item) => item.name),
    ...state.done.map((item) => item.name),
    ...state.failed.map((item) => item.name)
  ]);
  const fresh = outdated.filter((item) => !seen.has(item.name));
  state.queue.push(...fresh);
  return fresh;
}

export function recordProblem(state, message, at) {
  state.problems = [...(state.problems ?? []), { message, at }];
  return state;
}

/** Remember that the quality gate kept the updater from running. One counter per night, not one entry per cycle. */
export function recordGateSkip(state, reason, at) {
  const previous = state.gateSkips ?? { count: 0, firstAt: at };
  state.gateSkips = { count: previous.count + 1, firstAt: previous.firstAt, lastAt: at, reason };
  return state;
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
