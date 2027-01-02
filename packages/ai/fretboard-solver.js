'use strict';

const { loadGenmuCore } = require('./runtime.js');

function validateFingering(...args) {
  return loadGenmuCore().fretboardSolver.validateFingering(...args);
}

function inferTuningAndCapo(...args) {
  return loadGenmuCore().fretboardSolver.inferTuningAndCapo(...args);
}

function optimizeFingering(...args) {
  return loadGenmuCore().fretboardSolver.optimizeFingering(...args);
}

module.exports = {
  validateFingering,
  inferTuningAndCapo,
  optimizeFingering,
};
