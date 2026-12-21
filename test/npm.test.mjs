import assert from 'node:assert/strict';
import test from 'node:test';
import { assertPackageName, parseOutdated, tail } from '../src/npm.mjs';

test('parseOutdated keeps outdated packages, sorted by name', () => {
  const stdout = JSON.stringify({
    semver: { current: '5.7.1', wanted: '5.7.2', latest: '7.6.0' },
    lodash: { current: '4.17.15', wanted: '4.17.15', latest: '4.17.21' },
    ms: { current: '2.1.3', wanted: '2.1.3', latest: '2.1.3' }
  });
  assert.deepEqual(parseOutdated(stdout).map((p) => p.name), ['lodash', 'semver']);
});

test('parseOutdated treats empty output as nothing outdated', () => {
  assert.deepEqual(parseOutdated('  \n'), []);
});

test('assertPackageName accepts real names and rejects option-like input', () => {
  assert.equal(assertPackageName('lodash'), 'lodash');
  assert.equal(assertPackageName('@scope/pkg-name'), '@scope/pkg-name');
  for (const bad of ['--global', 'a b', 'x;rm', '', undefined]) {
    assert.throws(() => assertPackageName(bad), /Invalid package name/);
  }
});

test('tail keeps the end of long text', () => {
  assert.equal(tail('abcdef', 3), 'def');
  assert.equal(tail('abc', 10), 'abc');
});
