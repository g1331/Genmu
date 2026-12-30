#!/usr/bin/env node
'use strict';

/**
 * Cross-platform Python 3 launcher for Genmu scripts.
 *
 * - On Windows: prefers `python` then `py -3` then `python3`, probing each to
 *   skip Microsoft Store App Execution Aliases (empty stubs) and Python 2.
 * - On POSIX (macOS / Linux): prefers `python3` then `python`.
 * - Respects an explicit `GENMU_PYTHON` environment override.
 * - Always enables UTF-8 mode (`-X utf8`, `PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`).
 */

const { spawnSync } = require('node:child_process');

const PROBE_CODE = 'import sys; raise SystemExit(0 if sys.version_info >= (3, 9) else 2)';

function canRunPython(cmd, prefixArgs) {
  const res = spawnSync(cmd, [...prefixArgs, '-c', PROBE_CODE], {
    stdio: 'ignore',
    windowsHide: true,
  });
  return !res.error && res.status === 0;
}

function findPython() {
  const override = (process.env.GENMU_PYTHON || '').trim();
  if (override) {
    if (canRunPython(override, [])) return [override, []];
    console.error(`GENMU_PYTHON="${override}" is not a working Python 3.9+ executable.`);
    process.exit(1);
  }

  const candidates =
    process.platform === 'win32'
      ? [
          ['python', []],
          ['py', ['-3']],
          ['python3', []],
        ]
      : [
          ['python3', []],
          ['python', []],
        ];

  for (const [cmd, prefix] of candidates) {
    if (canRunPython(cmd, prefix)) return [cmd, prefix];
  }

  console.error(
    'Python 3.9+ is required to run Genmu build and development scripts.\n' +
      'Install Python 3 (https://www.python.org/downloads/) or set GENMU_PYTHON=/path/to/python3.'
  );
  process.exit(1);
}

function stripDuplicateUtf8Flag(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-X' && args[i + 1] === 'utf8') {
      i++;
      continue;
    }
    if (args[i] === '-Xutf8') continue;
    out.push(args[i]);
  }
  return out;
}

const userArgs = stripDuplicateUtf8Flag(process.argv.slice(2));
const [pyCmd, pyPrefix] = findPython();

const child = spawnSync(pyCmd, [...pyPrefix, '-X', 'utf8', ...userArgs], {
  stdio: 'inherit',
  env: {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  },
});

if (child.error) {
  console.error(`Failed to launch ${pyCmd}: ${child.error.message}`);
  process.exit(1);
}
if (child.signal) {
  process.kill(process.pid, child.signal);
}
process.exit(child.status ?? 1);
