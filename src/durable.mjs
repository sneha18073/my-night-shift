import { join } from 'node:path';
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry } from '@future-agi/omega-core';
import { readJson, removeFile, writeJsonAtomic } from './state.mjs';

export function checkpointFile(stateDir, agent) {
  return join(stateDir, `checkpoint-${agent}.json`);
}

/** Save every checkpoint before the next step starts (the runner awaits this handler). */
function checkpointSaver({ file, agent, log }) {
  return (event) => {
    if (event.kind !== 'workflow.checkpointed') {
      return;
    }
    writeJsonAtomic(file, { workflowRunId: event.workflowRunId, checkpoint: event.checkpoint });
    log(agent, 'checkpoint', `saved ${event.checkpoint.phase} at superstep ${event.checkpoint.superstep}`, {
      next: event.checkpoint.nextNodeIds
    });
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
 * Returns { ok, resumed, run }.
 */
export async function runDurably({ agent, workflow, input, tools, stateDir, log }) {
  const file = checkpointFile(stateDir, agent);
  const saved = readJson(file);
  const runner = createRunner(tools, checkpointSaver({ file, agent, log }));
  const resumable = saved && saved.checkpoint.phase !== 'finished';
  let run;
  if (resumable) {
    log(agent, 'resume', `resuming after ${saved.checkpoint.phase} checkpoint`, { next: saved.checkpoint.nextNodeIds });
    run = await runner.resume(workflow, { input: saved.checkpoint.state.input }, { checkpoint: saved.checkpoint });
  } else {
    log(agent, 'start', 'starting workflow', { input });
    run = await runner.run(workflow, { input });
  }
  const ok = run.status === 'succeeded';
  if (ok) {
    removeFile(file);
  }
  log(agent, 'finish', `workflow ${run.status}`, ok ? undefined : failureDetail(run));
  return { ok, resumed: Boolean(resumable), run };
}
