import { setTimeout as sleep } from 'node:timers/promises';
import { runScout, runUpdater } from './agents.mjs';
import { archiveIfNewNight, prepareState } from './night.mjs';
import { writeMorningReport } from './report.mjs';
import { runSonarStep } from './sonar.mjs';
import { recordGateSkip, recordProblem } from './state.mjs';

function recordFailure(context, message) {
  context.store.update((state) => recordProblem(state, message, new Date().toISOString()));
}

/** One wake-up: finish a past night, scout, hand any queued packages to the updater, log what happened. */
async function runCycle(context, cycle) {
  const { config, store, log } = context;
  log('watch', 'cycle', `cycle ${cycle} started`);
  archiveIfNewNight(store, config.stateDir, log, undefined, (state) =>
    writeMorningReport(config.runsDir, state, { final: true })
  );
  prepareState(store);
  const scouted = await runScout(context, { force: true });
  if (scouted.ok === false) {
    recordFailure(context, `scout failed in cycle ${cycle}; it will run again next cycle`);
  }
  const sonar = await runSonarStep(context);
  const queued = store.read().queue;
  if (queued.length === 0) {
    log('watch', 'heartbeat', 'nothing to do');
    return;
  }
  log('watch', 'work', `${queued.length} package(s) queued for the updater`, {
    packages: queued.map((item) => item.name)
  });
  if (sonar.skipUpdater) {
    log('watch', 'skip_updater', `${sonar.reason}; ${queued.length} package(s) stay queued`);
    store.update((state) => recordGateSkip(state, sonar.reason, new Date().toISOString()));
    writeMorningReport(config.runsDir, store.read(), { final: false });
    return;
  }
  await runUpdater(context);
}

/** A failed cycle is logged and recorded as a problem, then the watch keeps going. */
async function runCycleSafely(context, cycle) {
  try {
    await runCycle(context, cycle);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    context.log('watch', 'error', `cycle ${cycle} failed: ${message}`);
    recordFailure(context, `cycle ${cycle} failed: ${message}`);
  }
}

/**
 * Long-running mode. Each cycle saves progress as it goes, so a restarted process
 * resumes from the last saved step. Stops between cycles or packages once shouldStop() is true.
 */
export async function runWatch(context) {
  const { config, store, log, shouldStop, signal } = context;
  log('watch', 'start', `watching every ${config.watchIntervalMs / 60_000} minute(s)`);
  let cycle = 0;
  while (!shouldStop()) {
    cycle += 1;
    await runCycleSafely(context, cycle);
    if (shouldStop()) {
      break;
    }
    await sleep(config.watchIntervalMs, undefined, { signal }).catch(() => undefined);
  }
  writeMorningReport(config.runsDir, store.read(), { final: false });
  log('watch', 'stop', `stopped after ${cycle} cycle(s); progress is saved`);
}
