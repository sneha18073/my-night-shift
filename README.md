# Night Shift: dependency night watch

Built for the WeMakeDevs Night Shift hackathon (Dec 17 to 23, 2026).

Two small agents keep a project's npm dependencies fresh while you sleep, and keep an update only if the tests still pass. Tirion was the main tool used to write the code, and the agents run on [Omega](https://github.com/future-agi/omega). Every cycle they also read the project's SonarQube Cloud results and act on them.

## What it does

One long-running process wakes up every 10 minutes and does this:

1. **Scout agent** lists outdated packages in `sample-app/` and queues them.
2. **SonarQube check** reads the quality gate and the open issue count for `main` from SonarQube Cloud. If the gate is failing, the updater is skipped for that cycle and the reason goes into the morning report.
3. **Updater agent** takes one package at a time: back up the app, install the latest version, run the app's tests, then record the result.
   - Tests pass: the package is recorded as done.
   - Tests fail: `package.json` and the lockfile are restored and the package is recorded as failed.
4. If there is nothing to do, it logs `heartbeat: nothing to do`.

Both agents are plain code tools wired into Omega workflows. No model provider is registered, so a run makes **no paid model calls** and costs nothing to leave running.

## Proof for the hackathon checks

| Check | Where to find it |
|---|---|
| Public repo, built with Tirion | This repo |
| SonarQube Cloud, quality gate passing on `main` | [sneha18073_my-night-shift](https://sonarcloud.io/summary/overall?id=sneha18073_my-night-shift&branch=main) |
| Unattended run of at least 6 hours | `runs/[LOG FILE NAME].log`, from [START] to [END] UTC, [N] hours, [N] cycles, longest gap between cycles [N] minutes |
| Morning report | `runs/morning-report.md` |
| Pull-the-plug test | See [Try the pull-the-plug test](#try-the-pull-the-plug-test) below, and the demo video |
| Demo video (3 minutes or less) | https://youtu.be/LsAuL-EMQYc?si=3Q2fbE8tcrMabNw6 |

## Setup

Requires Node.js 22.18 or newer.

```
npm install              # installs @future-agi/omega-core, -sdk and -memory
npm run setup:app        # installs the sample app's deliberately old dependencies
```

Copy `.env.example` to `.env` if you want to change a setting (`copy .env.example .env` on Windows, `cp .env.example .env` on macOS and Linux). Nothing in it is required, and no API key is needed to run the agents.

The packages come from the `@future-agi` scope. Nothing from the `@omega` scope is used.

## Run

```
npm start                # one night-watch pass: scout, then update everything queued
npm run scout            # scout only
npm run update           # updater only (works through the saved queue)
npm run status           # print tonight's queue, done and failed lists
npm run watch            # long-running mode: a cycle every 10 minutes (Ctrl+C to stop)
npm run reset-demo       # restore sample-app/ to its old versions and clear saved progress
npm test                 # unit tests for the agents' code
npm run test:app         # the sample app's own test
```

`npm start` is safe to run as often as you like. It is meant for cron or Task Scheduler.

The updater changes `sample-app/package.json`. To try it without touching the checked-in app, copy `sample-app/` somewhere and point `SAMPLE_APP_DIR` at the copy.

## Long run (unattended)

```
npm run watch
```

- One process wakes up every 10 minutes, scouts `sample-app/` for outdated packages, and hands any it finds to the updater.
- Each cycle writes timestamped lines to `runs/`. A cycle with nothing to do logs `heartbeat: nothing to do`.
- **SonarQube step.** Each cycle, after the scout and before the updater, it asks SonarQube Cloud about project `sneha18073_my-night-shift`, branch `main`. It uses a 10 second timeout per request, needs no login and makes no paid calls. It logs the quality gate status, each gate condition and the open issue count.
  - If the gate status is `ERROR`, the updater is skipped for that cycle, the reason is logged, and `runs/morning-report.md` lists it under "Needs your attention".
  - If a request fails or times out, that is logged and the cycle carries on as normal.
- `Ctrl+C` stops it after the current step. A long `npm install` can delay the stop until that install finishes. Saved progress is kept either way.
- Set `WATCH_INTERVAL_MINUTES` to change the 10 minute wake-up.
- When a night ends, and when the watch stops, `runs/morning-report.md` is written: what was updated, what was rolled back, problems, and what needs your attention. If the machine dies before a night ends, no final report is written for it.

## Try the pull-the-plug test

The agents save a checkpoint after every step, so a stopped job carries on from where it stopped. The first cycle is quick, so there is an optional demo pause that gives you time to stop it.

1. Reset the demo and start the watch with a pause after every saved step:
   - Windows PowerShell: `npm run reset-demo; $env:STEP_DELAY_SECONDS='15'; npm run watch`
   - Windows Command Prompt: `npm run reset-demo`, then `set STEP_DELAY_SECONDS=15`, then `npm run watch`
   - macOS and Linux: `npm run reset-demo && STEP_DELAY_SECONDS=15 npm run watch`
2. Follow the newest file in `runs/`. Wait for `update_package: installed lodash@latest`, a checkpoint with `"next":["test"]` and a `pause: waiting 15 s (demo)` line.
3. Stop the program: press `Ctrl+C`, or close the terminal window, or kill the process.
4. Start it again with `npm run watch`.
5. In the new log, lodash resumes at the test step. It runs the tests, records lodash as done, and then moves on to the other packages. There is no second `snapshot_app` or `update_package` line for lodash, and no "tests failed" line.

`STEP_DELAY_SECONDS` takes 0 to 60 (default 0 means off; a larger value is cut to 60, an invalid one means 0). The updater waits that many seconds after each saved checkpoint and logs `pause: waiting N s (demo)`. `Ctrl+C` or `SIGTERM` ends the wait at once and stops the run before its next step. The package is not recorded as done or failed, and the saved step runs again on restart. With the variable unset, nothing changes.

## Crash safety

Modelled on the Omega cookbook recipes [39 crash-safe workflow](https://github.com/future-agi/omega/tree/main/examples/cookbook/39-crash-safe-workflow) and [41 nightly scheduled agent](https://github.com/future-agi/omega/tree/main/examples/cookbook/41-nightly-scheduled-agent).

- After every workflow step, Omega's checkpoint is written to `state/checkpoint-<agent>.json` (temp file, then rename, so a kill mid-write keeps the old file).
- `state/night-watch.json` holds the night's queue, done list and failed list.
- On restart, an unfinished checkpoint is resumed from the step after the last saved one. Finished steps do not run again.
- The step running at the moment of the crash may run again, so every tool is safe to repeat: the snapshot keeps an existing backup, `npm install` is repeatable, and recording a package twice changes nothing.
- **Interrupts are not failures.** If `Ctrl+C` or a kill stops an `npm install` or a test run (on Windows that shows up as exit code 3221225786), the step is not recorded as done or failed. The saved step stays, and a restart runs it again.
- A package whose workflow fails (for example, the network is down) is retried on the next pass, up to `MAX_ATTEMPTS` times, then marked failed.
- A new UTC day starts a fresh night once the previous queue is empty. The old state is archived as `state/night-watch-<date>.json`.

## Logs

Every process start writes `runs/run-<timestamp>-<pid>.log`. Each line has an ISO timestamp (UTC), the agent, the step and a message, for example:

```
2026-12-21T07:44:20.562Z [updater] snapshot_app: backed up files for lodash
2026-12-21T07:45:14.490Z [updater] run_tests: tests passed after updating semver {"exitCode":0}
```

## Nightly schedule (alternative to the long run)

Run a single pass every 15 minutes so a missed night is picked up by the next tick. A second tick on the same night does no repeat work.

```
*/15 * * * * cd /path/to/night-shift && npm start >> runs/cron.out 2>&1
```

On Windows, create a Task Scheduler task that runs `npm.cmd start` in this folder.

## How it was built

- **Tirion** (Sonar's coding agent) was the main build tool. It planned the project first, then wrote the code. Sonnet 5.5 built the first version and Haiku 5.5 handled smaller changes, and every edit was approved by hand.
- **Omega** runs the agents, saves their progress and resumes them after a restart.
- **SonarQube Cloud** scans every push, and the quality gate passes on `main`. The agents also read it while they run.
- **Other tools:** I used Claude in the chat app for guidance, explanations and debugging help while building. The code itself was written with Tirion.
- 29 unit tests (`npm test`) plus the sample app's own test.

## Honest notes

- **An earlier long run was not used.** My first 6-hour attempt had a gap of about 1 hour 40 minutes (05:47 to 07:27 UTC) because the laptop went to sleep. I turned sleep off and repeated the run. The log above is from the clean run.
- **A Windows bug found along the way.** An early version treated a `Ctrl+C` during a test as a failed test and rolled the package back. Interrupts are now detected and the step runs again on restart.
- **Omega's journal warning.** Omega prints a one-time `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning. It is expected: the tools are repeat-safe instead of journaled. `NODE_NO_WARNINGS=1` hides it.
- **Progress storage.** `@future-agi/omega-memory` and `@future-agi/omega-sdk` are installed but not used yet. Progress is kept in plain JSON files. Using `omega-memory` for it is a next step.
- **What it does not do yet.** The updater does not hand code changes to Tirion (`tirion --prompt`), and it only watches the sample app's npm packages.
- **SonarQube scans only `src/` and `test/`.** See `sonar-project.properties`.
- Tests run with `--test-isolation=none`, so they work in environments that block child processes.
- - Stopping the watch with Ctrl+C writes a report that calls itself a "snapshot".
## Layout

| Path | Purpose |
|---|---|
| `src/index.mjs` | Command line: tick, scout, update, status, watch |
| `src/agents.mjs` | The scout and updater agents |
| `src/workflows.mjs` | The Omega workflows: tool steps only |
| `src/tools.mjs` | The plain-code tools: scout, snapshot, update, test, record |
| `src/durable.mjs` | Checkpoint saving, resume and the demo pause hook |
| `src/watch.mjs` | Long-running mode: the 10 minute cycle |
| `src/sonar.mjs` | SonarQube Cloud quality gate and open issue check |
| `src/pause.mjs` | The optional `STEP_DELAY_SECONDS` demo pause |
| `src/report.mjs` | `runs/morning-report.md` |
| `src/reset-demo.mjs` | Restores the sample app for a repeat demo |
| `src/state.mjs`, `src/night.mjs` | Progress file and nightly rollover |
| `src/npm.mjs`, `src/logger.mjs`, `src/config.mjs` | npm calls, run logs, settings |
| `sample-app/` | Small app with old lodash, ms and semver, plus one test |
| `test/` | Unit tests |
| `runs/` | Run logs and the morning report |
