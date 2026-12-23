import { runDurably, savedInput } from './durable.mjs';
import { clearInterrupt, interruptRequested } from './npm.mjs';
import { bumpAttempts, failPackage, nextPending } from './state.mjs';
import { scoutWorkflow, updateWorkflow } from './workflows.mjs';

/** Scout: list outdated packages once per night. */
export async function runScout(context, { force = false } = {}) {
  const { store, log, tools, stateDir } = context;
  if (!force && store.read()?.scout.status === 'done' && !savedInput(stateDir, 'scout')) {
    log('scout', 'skip', 'already scouted tonight');
    return { skipped: true };
  }
  return runDurably({ agent: 'scout', workflow: scoutWorkflow(), input: {}, tools, stateDir, log });
}

/** Pick the package to work on: an interrupted one first, then the next in the queue. */
function choosePackage(context) {
  const interrupted = savedInput(context.stateDir, 'updater');
  if (interrupted) {
    return interrupted.pkg;
  }
  return nextPending(context.store.read())?.name ?? null;
}

/** After a failed run, retry on the next pass until the attempts run out, then give up on the package. */
function handleFailedRun(context, pkg) {
  const { store, log, config } = context;
  let attempts = 0;
  store.update((state) => {
    attempts = bumpAttempts(state, pkg);
  });
  if (attempts >= config.maxAttempts) {
    store.update((state) => failPackage(state, pkg, `workflow failed ${attempts} times`, new Date().toISOString()));
    log('updater', 'give_up', `gave up on ${pkg} after ${attempts} attempts`);
    return 'given_up';
  }
  log('updater', 'retry_later', `${pkg} failed (attempt ${attempts}); will resume on the next pass`);
  return 'retry_later';
}

/** Updater: one package at a time, until the queue is empty or a package needs a later retry. */
export async function runUpdater(context) {
  const { log, tools, stateDir, config } = context;
  const outcomes = [];
  for (let pkg = choosePackage(context); pkg && !context.shouldStop?.(); pkg = choosePackage(context)) {
    log('updater', 'package', `working on ${pkg}`);
    clearInterrupt();
    const result = await runDurably({
      agent: 'updater',
      workflow: updateWorkflow(),
      input: { pkg },
      tools,
      stateDir,
      log,
      pauseSeconds: config?.stepDelaySeconds ?? 0,
      interruptSignal: context.signal
    });
    if (result.ok) {
      outcomes.push({ pkg, outcome: 'processed' });
      continue;
    }
    // An interrupted step is neither done nor failed: its checkpoint stays, so the next run resumes it.
    if (result.interrupted || interruptRequested()) {
      log('updater', 'interrupted', `${pkg} was interrupted; its saved step will run again on restart`);
      outcomes.push({ pkg, outcome: 'interrupted' });
      break;
    }
    const outcome = handleFailedRun(context, pkg);
    outcomes.push({ pkg, outcome });
    if (outcome === 'retry_later') {
      break;
    }
  }
  return outcomes;
}
