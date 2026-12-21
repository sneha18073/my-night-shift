import { defineWorkflow, inputStep, outputStep, toolStep } from '@future-agi/omega-core';

const RETRY = { maxAttempts: 2, backoffMs: 500 };

export function scoutWorkflow() {
  return defineWorkflow({
    id: 'night-watch-scout',
    name: 'Night watch scout',
    steps: [
      inputStep(),
      toolStep('scout', 'scout_outdated', { arguments: {}, retry: RETRY }),
      outputStep('final', { inputFrom: 'nodes.scout.content' })
    ]
  }).workflow;
}

/** Four steps per package. The result is recorded last, and only a passing test run records it as done. */
export function updateWorkflow() {
  return defineWorkflow({
    id: 'night-watch-updater',
    name: 'Night watch updater',
    steps: [
      inputStep(),
      toolStep('snapshot', 'snapshot_app', { arguments: { pkg: '{{input.pkg}}' } }),
      toolStep('update', 'update_package', { arguments: { pkg: '{{input.pkg}}' }, retry: RETRY }),
      toolStep('test', 'run_tests', { arguments: { pkg: '{{input.pkg}}' } }),
      toolStep('record', 'record_result', {
        arguments: { pkg: '{{input.pkg}}', passed: '{{nodes.test.content.passed}}' }
      }),
      outputStep('final', { inputFrom: 'nodes.record.content' })
    ]
  }).workflow;
}
