# Night Shift: dependency night watch

Built for the WeMakeDevs Night Shift hackathon.

Two small agents built on [Omega](https://github.com/future-agi/omega) keep a sample app's npm dependencies fresh while you sleep.

- **Scout** lists outdated packages in `sample-app/` and queues them.
- **Updater** takes one package at a time, installs the latest version, runs the app's tests, and records the package as **done only if the tests pass**. If they fail, it restores `package.json` and the lockfile and records the package as **failed**.

Both agents are plain code tools wired into Omega workflows. No model provider is registered, so a run makes **no paid model calls**.

## Setup

Requires Node.js 22 or newer.

```sh
npm install              # installs @future-agi/omega-core, -sdk and -memory
npm run setup:app        # installs the sample app's deliberately old dependencies
cp .env.example .env     # optional: nothing in it is required
```

The packages come from the `@future-agi` scope. Nothing from the `@omega` scope is used.

## Run

```sh
npm start                # one night-watch pass: scout, then update everything queued
npm run scout            # scout only
npm run update           # updater only (works through the saved queue)
npm run status           # print tonight's queue, done and failed lists
npm run watch            # long-running mode: scout and update every 10 minutes (Ctrl+C to stop)
npm run reset-demo       # restore sample-app/ to its old versions and clear saved progress
npm test                 # unit tests for the agents' code
npm run test:app         # the sample app's own test
```

`npm start` is safe to run as often as you like. It is meant for cron or Task Scheduler.

> The updater changes `sample-app/package.json`. To try it without touching the checked-in app, copy `sample-app/` somewhere and point `SAMPLE_APP_DIR` at the copy.

### Nightly schedule

Run a pass every 15 minutes so a missed night is picked up by the next tick. A second tick on the same night does no repeat work.

```sh
*/15 * * * * cd /path/to/night-shift && npm start >> runs/cron.out 2>&1
```

On Windows, create a Task Scheduler task that runs `npm.cmd start` in this folder.

## Long run (unattended)

```sh
npm run watch
```

- One process wakes up every 10 minutes, scouts `sample-app/` for outdated packages, and hands any it finds to the updater.
- Each cycle writes a timestamped line to `runs/`. A cycle with nothing to do logs `heartbeat: nothing to do`.
- Each cycle, after the scout and before the updater, it checks SonarCloud (project `sneha18073_my-night-shift`, branch `main`; 10 second timeout per request, no login or paid calls). It logs the quality gate status, each gate condition and the open issue count. If the gate status is `ERROR`, the updater is skipped for that cycle, the reason is logged, and `runs/morning-report.md` lists it under Needs your attention. If a request fails or times out, that is logged and the cycle carries on as normal.
- Ctrl+C stops it after the current step. A long npm install can delay the stop until that install finishes. Saved progress is kept either way.
- Optional demo pause: set `STEP_DELAY_SECONDS` (0 to 60, default 0 = off; a larger value is cut to 60, an invalid one means 0) and the updater waits that many seconds after each saved checkpoint, logging `pause: waiting N s (demo)`. Ctrl+C or SIGTERM ends the wait at once and stops the run before its next step. The package is not recorded as done or failed, and the saved step runs again on restart. With the variable unset nothing changes. For example, in PowerShell: `$env:STEP_DELAY_SECONDS='5'; npm run watch`.
- Restarting `npm run watch` resumes from the last saved step. Set `WATCH_INTERVAL_MINUTES` to change the 10-minute wake-up.
- When a night ends, and when the watch stops, `runs/morning-report.md` is written: what was updated, what was rolled back, problems, and what needs your attention. If the machine dies before a night ends, no final report is written for it.
- `npm run reset-demo` restores `sample-app/` to its old versions and clears saved progress so you can repeat the demo. Run logs are kept.

## Crash safety

Modelled on the Omega cookbook recipes [39 crash-safe workflow](https://github.com/future-agi/omega/tree/main/examples/cookbook/39-crash-safe-workflow) and [41 nightly scheduled agent](https://github.com/future-agi/omega/tree/main/examples/cookbook/41-nightly-scheduled-agent).

- After every workflow step, Omega's checkpoint is written to `state/checkpoint-<agent>.json` (temp file, then rename, so a kill mid-write keeps the old file).
- `state/night-watch.json` holds the night's queue, done list and failed list.
- On restart, an unfinished checkpoint is **resumed** from the step after the last saved one. Finished steps do not run again. The step running at the moment of the crash may run again, so every tool is safe to repeat. The snapshot keeps an existing backup, `npm install` is repeatable, and recording a package twice changes nothing.
- A package whose workflow fails (for example, the network is down) is retried on the next pass, up to `MAX_ATTEMPTS` times, then marked failed.
- A new UTC day starts a fresh night once the previous queue is empty. The old state is archived as `state/night-watch-<date>.json`.

## Logs

Every process start writes `runs/run-<timestamp>-<pid>.log`. Each line has an ISO timestamp, the agent, the step and a message, for example:

```text
2026-12-21T07:44:20.562Z [updater] snapshot_app: backed up files for lodash
2026-12-21T07:45:14.490Z [updater] run_tests: tests passed after updating semver {"exitCode":0}
```

## Layout

| Path | Purpose |
| --- | --- |
| `src/index.mjs` | Command line: `tick`, `scout`, `update`, `status` |
| `src/agents.mjs` | The scout and updater agents |
| `src/workflows.mjs` | The Omega workflows: tool steps only |
| `src/tools.mjs` | The plain-code tools: scout, snapshot, update, test, record |
| `src/durable.mjs` | Checkpoint saving and resume |
| `src/watch.mjs` | Long-running mode: the 10-minute cycle |
| `src/sonar.mjs` | SonarCloud quality gate and open issue check, run each watch cycle |
| `src/pause.mjs` | The optional `STEP_DELAY_SECONDS` demo pause |
| `src/report.mjs` | `runs/morning-report.md` |
| `src/reset-demo.mjs` | Restores the sample app for a repeat demo |
| `src/state.mjs`, `src/night.mjs` | Progress file and nightly rollover |
| `src/npm.mjs`, `src/logger.mjs`, `src/config.mjs` | npm calls, run logs, settings |
| `sample-app/` | Small app with old `lodash`, `ms` and `semver`, plus one test |
| `test/` | Unit tests |

## Notes

- `@future-agi/omega-memory` and `@future-agi/omega-sdk` are installed as requested but not used yet. Progress is kept in plain JSON files.
- Omega prints a one-time `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning. It is expected: the tools are idempotent instead of journaled. `NODE_NO_WARNINGS=1` hides it.
- `sonar-project.properties` is included for a SonarQube scan of `src/` and `test/`.
- Tests run with `--test-isolation=none`, so they work in environments that block child processes.
