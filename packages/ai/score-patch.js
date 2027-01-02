'use strict';

const { loadGenmuCore } = require('./runtime.js');

function getScoreOverview(...args) {
  return loadGenmuCore().scorePatch.getScoreOverview(...args);
}

function readBars(...args) {
  return loadGenmuCore().scorePatch.readBars(...args);
}

function patchBars(...args) {
  return loadGenmuCore().scorePatch.patchBars(...args);
}

module.exports = {
  getScoreOverview,
  readBars,
  patchBars,
};
