#!/usr/bin/env node
'use strict';

/**
 * Shared Playwright Chromium launcher & standalone HTML path resolver for Genmu tests.
 *
 * Browser resolution order:
 *   1. `GENMU_BROWSER_EXE` -> explicit executablePath.
 *   2. `GENMU_BROWSER` -> 'chromium'/'bundled' uses Playwright bundled Chromium;
 *      other values (e.g. 'chrome', 'msedge') pass through as Playwright `channel`.
 *   3. Auto-detect: Playwright bundled Chromium if installed, else 'chrome', else 'msedge'.
 */

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');

function resolveStandaloneHtml({ dev = false } = {}) {
  const name = dev ? 'genmu-dev.html' : 'genmu-standalone.html';
  const target = path.join(ROOT, 'dist', name);
  if (!fs.existsSync(target)) {
    const hint = dev ? 'npm run dev (or node tools/run-py.cjs tools/build.py --dev)' : 'npm run build';
    throw new Error(`Built bundle not found at ${target}. Run "${hint}" first.`);
  }
  return target;
}

function standaloneUrl(opts = {}) {
  return pathToFileURL(resolveStandaloneHtml(opts)).href;
}

async function launchBrowser(extraOpts = {}) {
  const base = { headless: true, ...extraOpts };

  const exe = (process.env.GENMU_BROWSER_EXE || '').trim();
  if (exe) {
    return chromium.launch({ ...base, executablePath: exe });
  }

  const envBrowser = (process.env.GENMU_BROWSER || '').trim();
  if (envBrowser) {
    if (envBrowser === 'chromium' || envBrowser === 'bundled') {
      return chromium.launch(base);
    }
    return chromium.launch({ ...base, channel: envBrowser });
  }

  // Prefer Playwright's bundled Chromium when installed.
  try {
    const bundled = chromium.executablePath();
    if (bundled && fs.existsSync(bundled)) {
      return await chromium.launch(base);
    }
  } catch (_) {
    // Fall through to system browser channels.
  }

  let lastErr;
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ ...base, channel });
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('No Chromium/Chrome/Edge browser found. Run "npx playwright-core install chromium".');
}

module.exports = {
  ROOT,
  launchBrowser,
  resolveStandaloneHtml,
  standaloneUrl,
};
