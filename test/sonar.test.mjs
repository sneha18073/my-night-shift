import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMorningReport } from '../src/report.mjs';
import {
  checkSonar,
  openIssuesUrl,
  parseGate,
  parseIssueTotal,
  qualityGateUrl,
  runSonarStep
} from '../src/sonar.mjs';
import { newState, recordGateSkip } from '../src/state.mjs';

const GATE_URL = 'https://sonarcloud.io/api/qualitygates/project_status?projectKey=sneha18073_my-night-shift&branch=main';
const ISSUES_URL = 'https://sonarcloud.io/api/issues/search?componentKeys=sneha18073_my-night-shift&resolved=false&ps=1';

function gateBody(status, conditions = []) {
  return { projectStatus: { status, conditions } };
}

const COVERAGE_ERROR = {
  status: 'ERROR',
  metricKey: 'new_coverage',
  comparator: 'LT',
  errorThreshold: '80',
  actualValue: '42.5'
};
const DUPLICATION_OK = {
  status: 'OK',
  metricKey: 'new_duplicated_lines_density',
  comparator: 'GT',
  errorThreshold: '3',
  actualValue: '0'
};

/** A fake fetch: answers by URL and records every request. No network is used. */
function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const route = routes[url];
    if (typeof route === 'function') {
      return route(options);
    }
    return { ok: true, status: 200, json: async () => route };
  };
  return { fetchImpl, calls };
}

function fakeContext(fetchImpl, extra = {}) {
  const lines = [];
  const log = (agent, step, message, data) => lines.push({ agent, step, message, data });
  return { context: { log, fetchImpl, ...extra }, lines };
}

test('the two requests use the SonarCloud URLs from the task', () => {
  assert.equal(qualityGateUrl(), GATE_URL);
  assert.equal(openIssuesUrl(), ISSUES_URL);
});

test('parseGate reads the status and every condition; parseIssueTotal reads the total', () => {
  const gate = parseGate(gateBody('ERROR', [COVERAGE_ERROR, DUPLICATION_OK]));
  assert.equal(gate.status, 'ERROR');
  assert.deepEqual(gate.conditions[0], {
    metric: 'new_coverage',
    status: 'ERROR',
    comparator: 'LT',
    threshold: '80',
    actual: '42.5'
  });
  assert.equal(gate.conditions.length, 2);
  assert.equal(parseIssueTotal({ total: 7 }), 7);
  assert.throws(() => parseGate({}), /unexpected quality gate response/);
  assert.throws(() => parseIssueTotal({ total: 'x' }), /unexpected issues response/);
});

test('an ERROR gate logs status, conditions and issue count, and skips the updater', async () => {
  const { fetchImpl, calls } = fakeFetch({
    [GATE_URL]: gateBody('ERROR', [COVERAGE_ERROR, DUPLICATION_OK]),
    [ISSUES_URL]: { total: 12 }
  });
  const { context, lines } = fakeContext(fetchImpl);
  const result = await runSonarStep(context);
  assert.equal(result.skipUpdater, true);
  assert.match(result.reason, /quality gate status is ERROR \(failed conditions: new_coverage\)/);
  assert.deepEqual(calls.map((call) => call.url).sort(), [GATE_URL, ISSUES_URL].sort());
  assert.ok(calls.every((call) => call.options.signal instanceof AbortSignal));
  const steps = lines.map((line) => line.step);
  assert.deepEqual(steps, ['gate', 'condition', 'condition', 'issues', 'skip_updater']);
  assert.equal(lines[0].message, 'quality gate status: ERROR');
  assert.equal(lines[1].message, 'new_coverage: ERROR');
  assert.equal(lines[1].data.actual, '42.5');
  assert.equal(lines[3].message, '12 open issue(s)');
});

test('an OK gate runs the updater as normal', async () => {
  const { fetchImpl } = fakeFetch({ [GATE_URL]: gateBody('OK', [DUPLICATION_OK]), [ISSUES_URL]: { total: 0 } });
  const { context, lines } = fakeContext(fetchImpl);
  const result = await runSonarStep(context);
  assert.deepEqual(result, { skipUpdater: false, reason: null });
  assert.equal(lines[0].message, 'quality gate status: OK');
  assert.equal(lines.at(-1).message, '0 open issue(s)');
});

test('a failed request is logged and the cycle continues as normal', async () => {
  const { fetchImpl } = fakeFetch({
    [GATE_URL]: () => ({ ok: false, status: 503, json: async () => ({}) }),
    [ISSUES_URL]: () => {
      throw new TypeError('fetch failed');
    }
  });
  const { context, lines } = fakeContext(fetchImpl);
  const result = await runSonarStep(context);
  assert.equal(result.skipUpdater, false);
  assert.equal(lines[0].step, 'gate_unavailable');
  assert.match(lines[0].message, /HTTP 503.*continuing as normal/);
  assert.equal(lines[1].step, 'issues_unavailable');
  assert.match(lines[1].message, /fetch failed/);
});

test('a bad body is treated like a failed request', async () => {
  const { fetchImpl } = fakeFetch({ [GATE_URL]: { nope: true }, [ISSUES_URL]: { total: 3 } });
  const { context, lines } = fakeContext(fetchImpl);
  const result = await runSonarStep(context);
  assert.equal(result.skipUpdater, false);
  assert.equal(lines[0].step, 'gate_unavailable');
  assert.equal(lines[1].message, '3 open issue(s)');
});

test('a request that hangs is cut off by the timeout and reported as a timeout', async () => {
  const hang = (options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason));
    });
  const { fetchImpl } = fakeFetch({ [GATE_URL]: hang, [ISSUES_URL]: { total: 1 } });
  const { gate, issues } = await checkSonar({ fetchImpl, timeoutMs: 20 });
  assert.equal(gate.ok, false);
  assert.match(gate.error, /timed out after/);
  assert.equal(issues.ok, true);
});

test('Ctrl+C aborts a request that is waiting; the step stops without skipping the updater', async () => {
  const stop = new AbortController();
  const hang = (options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason));
    });
  const { fetchImpl } = fakeFetch({ [GATE_URL]: hang, [ISSUES_URL]: hang });
  const { context, lines } = fakeContext(fetchImpl, { signal: stop.signal, shouldStop: () => stop.signal.aborted });
  const pending = runSonarStep(context);
  stop.abort();
  const result = await pending;
  assert.equal(result.skipUpdater, false);
  assert.match(lines[0].message, /cancelled by Ctrl\+C/);
});

test('no request is made once a stop was requested', async () => {
  const { fetchImpl, calls } = fakeFetch({});
  const { context } = fakeContext(fetchImpl, { shouldStop: () => true });
  assert.equal((await runSonarStep(context)).skipUpdater, false);
  assert.equal(calls.length, 0);
});

test('skipped cycles are counted once per night and listed under Needs your attention', () => {
  const state = newState('2026-05-01');
  const reason = 'SonarQube quality gate status is ERROR (failed conditions: new_coverage)';
  recordGateSkip(state, reason, '2026-05-01T02:00:00.000Z');
  recordGateSkip(state, reason, '2026-05-01T02:10:00.000Z');
  assert.equal(state.gateSkips.count, 2);
  assert.equal(state.gateSkips.firstAt, '2026-05-01T02:00:00.000Z');
  const report = buildMorningReport(state, { final: false, now: new Date('2026-05-01T03:00:00Z') });
  const attention = report.split('## Needs your attention')[1];
  assert.match(attention, /quality gate status is ERROR \(failed conditions: new_coverage\)/);
  assert.match(attention, /skipped in 2 cycle\(s\), most recently at 2026-05-01T02:10:00.000Z/);
});

test('a night without a gate skip has no SonarQube line in the report', () => {
  const report = buildMorningReport(newState('2026-05-01'), { final: false, now: new Date('2026-05-01T03:00:00Z') });
  assert.doesNotMatch(report, /SonarQube/);
});
