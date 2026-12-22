import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const REPORT_FILE = 'morning-report.md';
const TESTS_FAILED = /tests failed/;

function list(lines) {
  return lines.length ? lines.map((line) => `- ${line}`).join('\n') : '- None.';
}

/** Plain-language summary of one night. Only facts from state are written, nothing is guessed. */
export function buildMorningReport(state, { final, now = new Date() }) {
  const updated = state.done.map((item) => `${item.name}: ${item.from} -> ${item.to}`);
  const rolledBack = state.failed.filter((item) => TESTS_FAILED.test(item.reason));
  const otherFailures = state.failed.filter((item) => !TESTS_FAILED.test(item.reason));
  const recorded = state.problems ?? [];
  const problems = [
    ...(state.scout.status === 'done' ? [] : [`scout has not finished (status: ${state.scout.status})`]),
    ...otherFailures.map((item) => `${item.name}: ${item.reason}`),
    ...recorded.map((item) => `${item.message} (at ${item.at})`)
  ];
  const attention = [
    ...rolledBack.map((item) => `${item.name}: its tests fail on the new version. Fix the code or hold this version back.`),
    ...otherFailures.map((item) => `${item.name}: ${item.reason}. Check the run log.`),
    ...(state.gateSkips
      ? [
          `${state.gateSkips.reason}. The updater was skipped in ${state.gateSkips.count} cycle(s), most recently at ${state.gateSkips.lastAt}. Fix the failing conditions on SonarCloud.`
        ]
      : []),
    ...state.queue.map((item) => `${item.name}: still queued, not yet tried.`),
    ...(problems.length > 0 ? ['Look at the problems listed above.'] : [])
  ];
  return [
    `# Night watch morning report: ${state.night}`,
    '',
    `Written ${now.toISOString()}. ${final ? 'The night is over.' : 'The night is still in progress, so this is a snapshot.'}`,
    '',
    '## Updated (tests passed)',
    list(updated),
    '',
    '## Rolled back (tests failed, previous version restored)',
    list(rolledBack.map((item) => `${item.name}: ${item.reason}.`)),
    '',
    '## Problems',
    list(problems),
    '',
    '## Needs your attention',
    list(attention),
    '',
    'Step-by-step logs are in runs/.',
    ''
  ].join('\n');
}

/** Write runs/morning-report.md atomically: temp file, then rename. */
export function writeMorningReport(runsDir, state, { final = false, now = new Date() } = {}) {
  if (!state) {
    return null;
  }
  mkdirSync(runsDir, { recursive: true });
  const file = join(runsDir, REPORT_FILE);
  const temp = `${file}.tmp`;
  writeFileSync(temp, buildMorningReport(state, { final, now }));
  renameSync(temp, file);
  return file;
}
