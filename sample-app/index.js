'use strict';

const _ = require('lodash');
const ms = require('ms');
const semver = require('semver');

function titleCase(text) {
  return _.startCase(_.toLower(text));
}

function toMilliseconds(duration) {
  return ms(duration);
}

function isCompatible(version, range) {
  return semver.satisfies(version, range);
}

module.exports = { titleCase, toMilliseconds, isCompatible };
