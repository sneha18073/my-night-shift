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
| `src/state.mjs`, `src/night.mjs` | Progress file and nightly rollover |
| `src/npm.mjs`, `src/logger.mjs`, `src/config.mjs` | npm calls, run logs, settings |
| `sample-app/` | Small app with old `lodash`, `ms` and `semver`, plus one test |
| `test/` | Unit tests |

## Notes

- `@future-agi/omega-memory` and `@future-agi/omega-sdk` are installed as requested but not used yet. Progress is kept in plain JSON files.
- Omega prints a one-time `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning. It is expected: the tools are idempotent instead of journaled. `NODE_NO_WARNINGS=1` hides it.
- `sonar-project.properties` is included for a SonarQube scan of `src/` and `test/`.
- Tests run with `--test-isolation=none`, so they work in environments that block child processes.
