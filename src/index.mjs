import { archiveIfNewNight, prepareState, summarize } from './night.mjs';
import { writeMorningReport } from './report.mjs';
import { runWatch } from './watch.mjs';
import { runScout, runUpdater } from './agents.mjs';
import { config } from './config.mjs';
import { createLogger } from './logger.mjs';
import { createTools } from './tools.mjs';
import { join } from 'node:path';
import { createStateStore } from './state.mjs';

const COMMANDS = ['tick', 'scout', 'update', 'status', 'watch'];

function buildContext() {
  const { file, log } = createLogger(config.runsDir);
  const store = createStateStore(join(config.stateDir, 'night-watch.json'));
  const context = { config, store, log, logFile: file, appDir: config.appDir, stateDir: config.stateDir };
  context.tools = createTools(context);
  return context;
}

/** Long-running mode: one process, one timer. Ctrl+C stops it after the current step. */
async function watch(context) {
  const stop = new AbortController();
  const onInterrupt = () => {
    context.log('watch', 'stop', 'Ctrl+C received: stopping after the current step');
    stop.abort();
  };
  // SIGTERM is only caught while the demo pause is on, so without it the signal behaves exactly as before.
  const onTerminate = () => {
    context.log('watch', 'stop', 'SIGTERM received: stopping after the current step');
    stop.abort();
  };
  const catchSigterm = context.config.stepDelaySeconds > 0;
  process.once('SIGINT', onInterrupt);
  if (catchSigterm) {
    process.once('SIGTERM', onTerminate);
  }
  try {
    await runWatch({ ...context, shouldStop: () => stop.signal.aborted, signal: stop.signal });
  } finally {
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onTerminate);
  }
  console.log(`log: ${context.logFile}`);
  return 0;
}

async function main(command) {
  const context = buildContext();
  const { store, log } = context;
  if (command === 'status') {
    console.log(JSON.stringify(summarize(store.read()), null, 2));
    return 0;
  }
  if (command === 'watch') {
    return watch(context);
  }
  log('main', 'start', `command ${command}`);
  archiveIfNewNight(store, config.stateDir, log, undefined, (state) =>
    writeMorningReport(config.runsDir, state, { final: true })
  );
  prepareState(store);
  if (command === 'tick' || command === 'scout') {
    await runScout(context);
  }
  if (command === 'tick' || command === 'update') {
    await runUpdater(context);
  }
  const summary = summarize(store.read());
  log('main', 'summary', 'night watch pass finished', summary);
  console.log(JSON.stringify(summary, null, 2));
  console.log(`log: ${context.logFile}`);
  return 0;
}

const command = process.argv[2] ?? 'tick';
if (!COMMANDS.includes(command)) {
  console.error(`Usage: node src/index.mjs <${COMMANDS.join('|')}>`);
  process.exitCode = 2;
} else {
  process.exitCode = await main(command);
}
