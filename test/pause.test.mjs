import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { defineWorkflow, inputStep, outputStep, tool, toolStep } from '@future-agi/omega-core';
import { checkpointFile, runDurably, savedInput } from '../src/durable.mjs';
import { MAX_STEP_DELAY_SECONDS, parseStepDelaySeconds, waitForPause } from '../src/pause.mjs';

test('STEP_DELAY_SECONDS: unset or invalid means no pause, big values are cut to 60', () => {
  for (const off of [undefined, null, '', '  ', '0', '-3', 'abc', 'NaN', 'Infinity']) {
    assert.equal(parseStepDelaySeconds(off), 0, `value ${String(off)}`);
  }
  assert.equal(parseStepDelaySeconds('5'), 5);
  assert.equal(parseStepDelaySeconds('2.5'), 2.5);
  assert.equal(parseStepDelaySeconds('60'), 60);
  assert.equal(parseStepDelaySeconds('61'), MAX_STEP_DELAY_SECONDS);
  assert.equal(parseStepDelaySeconds('9999'), MAX_STEP_DELAY_SECONDS);
});

test('waitForPause finishes a short wait and returns true', async () => {
  assert.equal(await waitForPause(0.01, new AbortController().signal), true);
  assert.equal(await waitForPause(0.01, undefined), true);
});

test('waitForPause ends at once when the signal fires, and when it is already set', async () => {
  const stop = new AbortController();
  const started = Date.now();
  const pending = waitForPause(30, stop.signal);
  setTimeout(() => stop.abort(), 10);
  assert.equal(await pending, false);
  assert.ok(Date.now() - started < 5000, 'the wait must not run its 30 seconds');
  assert.equal(await waitForPause(30, stop.signal), false);
});

/** A two-step workflow with counting tools, run through the real durable runner. */
function setup() {
  const calls = { a: 0, b: 0 };
  const tools = [
    tool({
      name: 'tool_a',
      description: 'first step',
      inputSchema: {},
      execute: () => {
        calls.a += 1;
        return { step: 'a' };
      }
    }),
    tool({
      name: 'tool_b',
      description: 'second step',
      inputSchema: {},
      execute: () => {
        calls.b += 1;
        return { step: 'b' };
      }
    })
  ];
  const workflow = defineWorkflow({
    id: 'pause-test',
    name: 'Pause test',
    steps: [
      inputStep(),
      toolStep('a', 'tool_a', { arguments: {} }),
      toolStep('b', 'tool_b', { arguments: {} }),
      outputStep('final', { inputFrom: 'nodes.b.content' })
    ]
  }).workflow;
  const stateDir = mkdtempSync(join(tmpdir(), 'night-pause-'));
  const lines = [];
  return { calls, tools, workflow, stateDir, lines };
}

test('with no pause set, the run is unchanged: no pause line, no interrupt', async () => {
  const { calls, tools, workflow, stateDir, lines } = setup();
  const log = (agent, step, message) => lines.push({ step, message });
  const result = await runDurably({ agent: 'updater', workflow, input: {}, tools, stateDir, log });
  assert.equal(result.ok, true);
  assert.equal(result.interrupted, false);
  assert.deepEqual(calls, { a: 1, b: 1 });
  assert.equal(lines.some((line) => line.step === 'pause'), false);
  assert.equal(existsSync(checkpointFile(stateDir, 'updater')), false);
});

test('with a pause set, it waits after each saved checkpoint and logs the pause line', async () => {
  const { calls, tools, workflow, stateDir, lines } = setup();
  const log = (agent, step, message) => lines.push({ step, message });
  const result = await runDurably({
    agent: 'updater',
    workflow,
    input: {},
    tools,
    stateDir,
    log,
    pauseSeconds: 0.01,
    interruptSignal: new AbortController().signal
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, { a: 1, b: 1 });
  const pauses = lines.filter((line) => line.step === 'pause');
  const checkpoints = lines.filter((line) => line.step === 'checkpoint');
  assert.ok(pauses.length > 0);
  assert.equal(pauses.length, checkpoints.length);
  assert.equal(pauses[0].message, 'pause: waiting 0.01 s (demo)');
});

test('an interrupt during the wait stops the run, keeps the saved step, and a restart carries on', async () => {
  const { calls, tools, workflow, stateDir, lines } = setup();
  const stop = new AbortController();
  const log = (agent, step, message) => {
    lines.push({ step, message });
    // Earlier waits (before tool_a ran) just run out. Interrupt the wait that follows tool_a's checkpoint,
    // 10 ms in: if the interrupt did not end the wait, tool_b would run after it and the asserts below fail.
    if (step === 'pause' && calls.a > 0 && !stop.signal.aborted) {
      setTimeout(() => stop.abort(), 10);
    }
  };
  const first = await runDurably({
    agent: 'updater',
    workflow,
    input: {},
    tools,
    stateDir,
    log,
    pauseSeconds: 0.3,
    interruptSignal: stop.signal
  });
  assert.equal(first.ok, false);
  assert.equal(first.interrupted, true);
  assert.deepEqual(calls, { a: 1, b: 0 });
  assert.ok(existsSync(checkpointFile(stateDir, 'updater')), 'the saved step stays');
  assert.notEqual(savedInput(stateDir, 'updater'), null);
  assert.ok(lines.some((line) => line.step === 'interrupted'));
  assert.equal(lines.some((line) => line.step === 'finish'), false);

  const second = await runDurably({ agent: 'updater', workflow, input: {}, tools, stateDir, log: () => undefined });
  assert.equal(second.ok, true);
  assert.equal(second.resumed, true);
  assert.deepEqual(calls, { a: 1, b: 1 });
  assert.equal(existsSync(checkpointFile(stateDir, 'updater')), false);
});

test('a stop that was already requested ends the wait without waiting', async () => {
  const { calls, tools, workflow, stateDir } = setup();
  const stop = new AbortController();
  stop.abort();
  const result = await runDurably({
    agent: 'updater',
    workflow,
    input: {},
    tools,
    stateDir,
    log: () => undefined,
    pauseSeconds: 30,
    interruptSignal: stop.signal
  });
  assert.equal(result.interrupted, true);
  assert.equal(calls.b, 0);
  assert.ok(existsSync(checkpointFile(stateDir, 'updater')));
});
