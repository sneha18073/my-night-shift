'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { titleCase, toMilliseconds, isCompatible } = require('../index.js');

test('sample app helpers keep working', () => {
  assert.equal(titleCase('night SHIFT ready'), 'Night Shift Ready');
  assert.equal(toMilliseconds('2h'), 7200000);
  assert.equal(isCompatible('1.4.2', '^1.2.0'), true);
  assert.equal(isCompatible('2.0.0', '^1.2.0'), false);
});
