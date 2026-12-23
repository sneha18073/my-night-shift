export const SONAR_PROJECT_KEY = 'sneha18073_my-night-shift';
export const SONAR_BRANCH = 'main';
export const SONAR_TIMEOUT_MS = 10_000;
const API = 'https://sonarcloud.io/api';

export function qualityGateUrl() {
  const query = new URLSearchParams({ projectKey: SONAR_PROJECT_KEY, branch: SONAR_BRANCH });
  return `${API}/qualitygates/project_status?${query}`;
}

export function openIssuesUrl() {
  const query = new URLSearchParams({ componentKeys: SONAR_PROJECT_KEY, resolved: 'false', ps: '1' });
  return `${API}/issues/search?${query}`;
}

/** Turn a fetch failure into one short sentence for the log. */
function describeError(error, timeoutMs) {
  if (error?.name === 'TimeoutError') {
    return `timed out after ${timeoutMs / 1000}s`;
  }
  if (error?.name === 'AbortError') {
    return 'cancelled by Ctrl+C';
  }
  const message = error instanceof Error ? error.message : String(error);
  return error?.cause?.message ? `${message} (${error.cause.message})` : message;
}

/** GET a URL as JSON. The request is cut off after timeoutMs, or at once when the watch is told to stop. */
async function getJson(url, { fetchImpl, signal, timeoutMs }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
  try {
    const response = await fetchImpl(url, { signal: combined, headers: { accept: 'application/json' } });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    throw new Error(describeError(error, timeoutMs), { cause: error });
  }
}

export function parseGate(body) {
  const status = body?.projectStatus?.status;
  if (typeof status !== 'string') {
    throw new Error('unexpected quality gate response');
  }
  const conditions = (body.projectStatus.conditions ?? []).map((item) => ({
    metric: item.metricKey,
    status: item.status,
    comparator: item.comparator ?? null,
    threshold: item.errorThreshold ?? null,
    actual: item.actualValue ?? null
  }));
  return { status, conditions };
}

export function parseIssueTotal(body) {
  if (!Number.isInteger(body?.total) || body.total < 0) {
    throw new Error('unexpected issues response');
  }
  return body.total;
}

/** Run one request and turn any failure into { ok: false, error } so one bad call never stops the other. */
async function attempt(url, parse, options) {
  try {
    return { ok: true, value: parse(await getJson(url, options)) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Fetch the quality gate and the open issue count. Never throws. */
export async function checkSonar({ fetchImpl = globalThis.fetch, signal, timeoutMs = SONAR_TIMEOUT_MS } = {}) {
  const options = { fetchImpl, signal, timeoutMs };
  const [gate, issues] = await Promise.all([
    attempt(qualityGateUrl(), parseGate, options),
    attempt(openIssuesUrl(), parseIssueTotal, options)
  ]);
  return { gate, issues };
}

function failedConditions(gate) {
  return gate.conditions.filter((item) => item.status === 'ERROR').map((item) => item.metric);
}

/**
 * The SonarQube step of a watch cycle. Logs the gate status, every condition and the open issue count.
 * Returns { skipUpdater, reason }. Only a gate status of ERROR skips the updater;
 * a failed or timed-out request is logged and the cycle goes on as normal.
 */
export async function runSonarStep(context) {
  const { log, signal, fetchImpl } = context;
  if (context.shouldStop?.()) {
    return { skipUpdater: false, reason: null };
  }
  const { gate, issues } = await checkSonar({ fetchImpl, signal });

  if (gate.ok) {
    log('sonar', 'gate', `quality gate status: ${gate.value.status}`, { branch: SONAR_BRANCH });
    for (const item of gate.value.conditions) {
      log('sonar', 'condition', `${item.metric}: ${item.status}`, item);
    }
  } else {
    log('sonar', 'gate_unavailable', `could not read the quality gate (${gate.error}); continuing as normal`);
  }
  if (issues.ok) {
    log('sonar', 'issues', `${issues.value} open issue(s)`, { total: issues.value });
  } else {
    log('sonar', 'issues_unavailable', `could not read the open issue count (${issues.error}); continuing as normal`);
  }

  if (gate.ok && gate.value.status === 'ERROR') {
    const failed = failedConditions(gate.value);
    const detail = failed.length > 0 ? ` (failed conditions: ${failed.join(', ')})` : '';
    const reason = `SonarQube quality gate status is ERROR${detail}`;
    log('sonar', 'skip_updater', `${reason}; the updater is skipped this cycle`);
    return { skipUpdater: true, reason };
  }
  return { skipUpdater: false, reason: null };
}
