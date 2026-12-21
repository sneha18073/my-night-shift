import { archiveIfNewNight, prepareState, summarize } from './night.mjs';
import { runScout, runUpdater } from './agents.mjs';
import { config } from './config.mjs';
import { createLogger } from './logger.mjs';
import { createTools } from './tools.mjs';
import { join } from 'node:path';
import { createStateStore } from './state.mjs';

const COMMANDS = ['tick', 'scout', 'update', 'status'];

function buildContext() {
  const { file, log } = createLogger(config.runsDir);
  const store = createStateStore(join(config.stateDir, 'night-watch.json'));
  const context = { config, store, log, logFile: file, appDir: config.appDir, stateDir: config.stateDir };
  context.tools = createTools(context);
  return context;
}

async function main(command) {
  const context = buildContext();
  const { store, log } = context;
  if (command === 'status') {
    console.log(JSON.stringify(summarize(store.read()), null, 2));
    return 0;
  }
  log('main', 'start', `command ${command}`);
  archiveIfNewNight(store, config.stateDir, log);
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
