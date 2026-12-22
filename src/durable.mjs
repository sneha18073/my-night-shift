import { join } from 'node:path';
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry } from '@future-agi/omega-core';
import { waitForPause } from './pause.mjs';
import { readJson, removeFile, writeJsonAtomic } from './state.mjs';

export function checkpointFile(stateDir, agent) {
  return join(stateDir, `checkpoint-${agent}.json`);
}

/**
 * Save every checkpoint before the next step starts (the runner awaits this handler).
 * With a demo pause, wait after the save. If Ctrl+C or SIGTERM ends the wait, halt the run before its next
 * step: the checkpoint is already on disk, so a restart carries on from it.
 */
function checkpointSaver({ file, agent, log, pause }) {
  return async (event) => {
    if (event.kind !== 'workflow.checkpointed') {
      return;
    }
    writeJsonAtomic(file, { workflowRunId: event.workflowRunId, checkpoint: event.checkpoint });
    log(agent, 'checkpoint', `saved ${event.checkpoint.phase} at superstep ${event.checkpoint.superstep}`, {
      next: event.checkpoint.nextNodeIds
    });
    if (!pause || pause.halt.signal.aborted) {
      return;
    }
    if (pause.interruptSignal?.aborted) {
      pause.halt.abort();
      return;
    }
    log(agent, 'pause', `pause: waiting ${pause.seconds} s (demo)`);
    if (!(await waitForPause(pause.seconds, pause.interruptSignal))) {
      pause.halt.abort();
    }
  };
}

function createRunner(tools, onEvent) {
  const registry = new ToolRegistry();
  for (const definition of tools) {
    registry.register(definition);
  }
  // No model provider is registered: these workflows have tool steps only.
  const runtime = new OmegaRuntime({ tools: registry, providers: new ProviderRegistry() });
  return new AgentWorkflowRunner({ runtime, agents: [], onEvent });
}

/** The input of a workflow that was interrupted, or null when nothing is waiting to resume. */
export function savedInput(stateDir, agent) {
  const saved = readJson(checkpointFile(stateDir, agent));
  return saved && saved.checkpoint.phase !== 'finished' ? saved.checkpoint.state.input : null;
}

/** A short, JSON-safe note about why a run did not succeed. */
export function failureDetail(run) {
  const text = JSON.stringify(run.error ?? run.steps ?? run) ?? '';
  return { detail: text.slice(0, 600) };
}

/**
 * Run a workflow, or resume it from the checkpoint a killed process left on disk.
 * Returns { ok, resumed, interrupted, run }.
 *
 * pauseSeconds (demo, default 0 = off) waits after each saved checkpoint. interruptSignal ends that wait early.
 * Without a pause nothing about the run changes. When an interrupt ends a wait, the run stops before its next
 * step with interrupted: true, and its checkpoint stays on disk. The run's own steps are never cut short.
 */
export async function runDurably({ agent, workflow, input, tools, stateDir, log, pauseSeconds = 0, interruptSignal }) {
  const file = checkpointFile(stateDir, agent);
  const saved = readJson(file);
  const halt = new AbortController();
  const pause = pauseSeconds > 0 ? { seconds: pauseSeconds, interruptSignal, halt } : null;
  const runner = createRunner(tools, checkpointSaver({ file, agent, log, pause }));
  const haltInput = pause ? { signal: halt.signal } : {};
  const resumable = saved && saved.checkpoint.phase !== 'finished';
  let run;
  try {
    if (resumable) {
      log(agent, 'resume', `resuming after ${saved.checkpoint.phase} checkpoint`, { next: saved.checkpoint.nextNodeIds });
      run = await runner.resume(
        workflow,
        { input: saved.checkpoint.state.input, ...haltInput },
        { checkpoint: saved.checkpoint }
      );
    } else {
      log(agent, 'start', 'starting workflow', { input });
      run = await runner.run(workflow, { input, ...haltInput });
    }
  } catch (error) {
    if (!halt.signal.aborted) {
      throw error;
    }
    run = { status: 'cancelled', error: error instanceof Error ? error.message : String(error) };
  }
  const ok = run.status === 'succeeded';
  // A halt after the last step still finished the run, so it is a success, not an interruption.
  const interrupted = !ok && halt.signal.aborted;
  if (ok) {
    removeFile(file);
  }
  if (interrupted) {
    log(agent, 'interrupted', 'interrupted during the demo pause; the saved step will run again on restart');
  } else {
    log(agent, 'finish', `workflow ${run.status}`, ok ? undefined : failureDetail(run));
  }
  return { ok, resumed: Boolean(resumable), interrupted, run };
}
