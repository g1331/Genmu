#!/usr/bin/env node
'use strict';

// Repository-wide syntax, bundle-safety, CSS brace-balance, manifest integrity,
// 5-way version consistency, WASM binary sanitization, and OSS hygiene linter.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'instrument.json'), 'utf8'));

let failures = 0;

function check(ok, msg) {
  if (!ok) {
    console.error('FAIL:', msg);
    failures++;
  }
}

function readUtf8NoBom(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// 1. Copyright-free manifest check
check(
  Array.isArray(spec.scores) && spec.scores.length === 0,
  `instrument.json scores[] must be empty for open-source distribution (found ${spec.scores?.length})`
);

// 2. Check every bundled JS script exists and parses cleanly:
//    - ESM modules under packages/* via esbuild.transformSync
//    - Classic scripts under apps/web/* via vm.Script (individually & concatenated)
const webChunks = [];
let esmChecked = 0;
let webChecked = 0;
for (const rel of spec.scripts || []) {
  const full = path.join(ROOT, rel);
  check(fs.existsSync(full), `Missing script in instrument.json: ${rel}`);
  if (!fs.existsSync(full)) continue;
  const src = readUtf8NoBom(full);
  if (rel.startsWith('packages/')) {
    try {
      esbuild.transformSync(src, { loader: 'js', sourcefile: rel });
      esmChecked++;
    } catch (e) {
      check(false, `ESM syntax error in ${rel}: ${e.message}`);
    }
  } else {
    try {
      new vm.Script(src, { filename: rel });
      webChecked++;
    } catch (e) {
      check(false, `JS syntax error in ${rel}: ${e.message}`);
    }
    webChunks.push(src);
  }
}
try {
  new vm.Script(webChunks.join('\n'), { filename: 'apps-web-concat.js' });
} catch (e) {
  check(false, `Concatenated apps/web bundle syntax/collision error: ${e.message}`);
}

// 3. Check standalone JS/CJS/MJS modules across packages/*, apps/web/boot, tools, tests
const EXTRA_JS_DIRS = [
  'packages',
  'packages/shared',
  'packages/score',
  'packages/time',
  'packages/edit',
  'packages/instrument',
  'packages/core',
  'packages/audio',
  'packages/engine',
  'packages/gestures',
  'packages/workers',
  'packages/ai',
  'packages/ai/patch',
  'packages/mcp',
  'packages/physics',
  path.join('apps', 'web', 'boot'),
  path.join('apps', 'web', 'editor'),
  path.join('apps', 'web', 'engraver'),
  path.join('apps', 'web', 'workspace'),
  'tools',
  'tests',
  path.join('tests', 'lib'),
];
const seenExtra = new Set();
let extraJsChecked = 0;
for (const dir of EXTRA_JS_DIRS) {
  const fullDir = path.join(ROOT, dir);
  if (!fs.existsSync(fullDir)) continue;
  for (const ent of fs.readdirSync(fullDir, { withFileTypes: true })) {
    if (!ent.isFile()) continue;
    if (!ent.name.endsWith('.cjs') && !ent.name.endsWith('.js') && !ent.name.endsWith('.mjs')) continue;
    const rel = path.join(dir, ent.name).replace(/\\/g, '/');
    if (seenExtra.has(rel)) continue;
    seenExtra.add(rel);
    const full = path.join(fullDir, ent.name);
    const src = readUtf8NoBom(full).replace(/^#!.*\r?\n/, '');
    const isEsm = ent.name.endsWith('.mjs') || (rel.startsWith('packages/') && !ent.name.endsWith('.cjs'));
    try {
      if (isEsm) {
        esbuild.transformSync(src, { loader: 'js', sourcefile: rel });
      } else {
        new vm.Script(src, { filename: rel });
      }
      extraJsChecked++;
    } catch (e) {
      check(false, `Syntax error in ${rel}: ${e.message}`);
    }
  }
}

// 3a. Full esbuild graph & Worker metafile check (browser-entry, node-entry, and all 3 standalone Workers)
try {
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build.mjs'), '--check'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch (e) {
  check(false, `esbuild graph verification failed: ${e.stderr || e.message}`);
}

// 3b. Pure Zero-DOM architectural seam check:
//     packages/shared/, packages/score/, packages/time/, packages/instrument/,
//     packages/workers/, and packages/engine/resonance-core.js must never reference `document` or `window`.
const PURE_ZERO_DOM_DIRS = [
  'packages/shared',
  'packages/score',
  'packages/time',
  'packages/edit',
  'packages/instrument',
  'packages/workers',
];
const PURE_ZERO_DOM_FILES = [
  'packages/engine/resonance-core.js',
];
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'case', 'throw', 'typeof', 'void', 'delete',
  'in', 'instanceof', 'new', 'of', 'yield', 'await', 'else', 'do',
]);
function stripJsCommentsAndStrings(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  let inTemplate = false;
  const templateBraceDepths = [];
  // Track whether `/` can start a RegExp literal based on the previous code token.
  let canStartRegex = true;

  while (i < n) {
    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : '';

    if (inTemplate) {
      if (ch === '\\') {
        if (next === '\n') out += ' \n';
        else out += '  ';
        i += 2;
        continue;
      }
      if (ch === '`') {
        out += ' ';
        i++;
        inTemplate = false;
        canStartRegex = false;
        continue;
      }
      if (ch === '$' && next === '{') {
        out += '  ';
        i += 2;
        templateBraceDepths.push(0);
        inTemplate = false;
        canStartRegex = true;
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < n && code[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n) {
        if (code[i] === '*' && code[i + 1] === '/') {
          out += '  ';
          i += 2;
          break;
        }
        out += code[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }

    // Single or double quoted string
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      out += ' ';
      i++;
      while (i < n) {
        const c = code[i];
        if (c === '\\') {
          const nc = i + 1 < n ? code[i + 1] : '';
          out += nc === '\n' ? ' \n' : '  ';
          i += 2;
          continue;
        }
        if (c === quote) {
          out += ' ';
          i++;
          break;
        }
        if (c === '\n') {
          out += '\n';
          i++;
          break;
        }
        out += ' ';
        i++;
      }
      canStartRegex = false;
      continue;
    }

    // Template literal start
    if (ch === '`') {
      out += ' ';
      i++;
      inTemplate = true;
      continue;
    }

    // RegExp literal (only when syntactically allowed and closing `/` appears on the same line)
    if (ch === '/' && canStartRegex) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && code[j] !== '\n' && code[j] !== '\r') {
        const rc = code[j];
        if (rc === '\\') {
          j += 2;
          continue;
        }
        if (rc === '[') {
          inClass = true;
          j++;
          continue;
        }
        if (rc === ']' && inClass) {
          inClass = false;
          j++;
          continue;
        }
        if (rc === '/' && !inClass) {
          j++;
          while (j < n && /[a-zA-Z]/.test(code[j])) j++;
          closed = true;
          break;
        }
        j++;
      }
      if (closed) {
        out += ' '.repeat(j - i);
        i = j;
        canStartRegex = false;
        continue;
      }
    }

    // Braces (tracking nested braces inside `${ ... }` template expressions)
    if (ch === '{') {
      if (templateBraceDepths.length > 0) {
        templateBraceDepths[templateBraceDepths.length - 1]++;
      }
      out += ch;
      i++;
      canStartRegex = true;
      continue;
    }
    if (ch === '}') {
      if (templateBraceDepths.length > 0) {
        if (templateBraceDepths[templateBraceDepths.length - 1] === 0) {
          templateBraceDepths.pop();
          out += ' ';
          i++;
          inTemplate = true;
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1]--;
      }
      out += ch;
      i++;
      canStartRegex = true;
      continue;
    }

    // Identifiers / keywords
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(code[j])) j++;
      const word = code.slice(i, j);
      out += word;
      i = j;
      canStartRegex = REGEX_PRECEDING_KEYWORDS.has(word);
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[0-9a-zA-Z_.]/.test(code[j])) j++;
      out += code.slice(i, j);
      i = j;
      canStartRegex = false;
      continue;
    }

    // Whitespace
    if (/\s/.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    // Increment / decrement (`++` / `--`)
    if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
      out += ch + next;
      i += 2;
      continue;
    }

    // Other punctuation / operators
    out += ch;
    i++;
    canStartRegex = ch !== ')' && ch !== ']';
  }

  return out;
}
function walkJsFiles(rootDir, relPrefix) {
  const results = [];
  if (!fs.existsSync(rootDir)) return results;
  for (const ent of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, ent.name);
    const rel = `${relPrefix}/${ent.name}`;
    if (ent.isDirectory()) {
      results.push(...walkJsFiles(full, rel));
    } else if (ent.isFile() && (ent.name.endsWith('.js') || ent.name.endsWith('.cjs') || ent.name.endsWith('.mjs'))) {
      results.push({ full, rel });
    }
  }
  return results;
}
let pureZeroDomChecked = 0;
const zeroDomTargets = [];
for (const dir of PURE_ZERO_DOM_DIRS) {
  zeroDomTargets.push(...walkJsFiles(path.join(ROOT, dir), dir));
}
for (const rel of PURE_ZERO_DOM_FILES) {
  const full = path.join(ROOT, rel);
  if (fs.existsSync(full)) zeroDomTargets.push({ full, rel });
}
for (const { full, rel } of zeroDomTargets) {
  const cleaned = stripJsCommentsAndStrings(readUtf8NoBom(full));
  const lines = cleaned.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /\b(document|window)\b/.exec(lines[i]);
    if (m) {
      check(false, `Forbidden DOM/browser global "${m[1]}" in pure package ${rel}:${i + 1}`);
    }
  }
  pureZeroDomChecked++;
}

// 3c. Authoritative OfficialWood228Profile JSON check & retired classic-script duplicate guard
const officialJsonPath = path.join(ROOT, 'packages', 'instrument', 'official-wood228.json');
const retiredOfficialJsPath = path.join(ROOT, 'packages', 'instrument', 'official-wood228-data.js');
check(fs.existsSync(officialJsonPath), 'Missing packages/instrument/official-wood228.json');
check(
  !fs.existsSync(retiredOfficialJsPath),
  'Retired classic-script duplicate packages/instrument/official-wood228-data.js must not exist (use direct JSON import)'
);
if (fs.existsSync(officialJsonPath)) {
  try {
    const jsonData = JSON.parse(readUtf8NoBom(officialJsonPath));
    check(
      Array.isArray(jsonData.quarantined) && jsonData.quarantined.length === 192,
      `official-wood228.json quarantined must have 192 entries (got ${jsonData.quarantined?.length})`
    );
    check(
      jsonData.steelCal && Object.keys(jsonData.steelCal).length === 183,
      `official-wood228.json steelCal must have 183 entries (got ${Object.keys(jsonData.steelCal || {}).length})`
    );
    check(
      jsonData.harmCal && Object.keys(jsonData.harmCal).length === 54,
      `official-wood228.json harmCal must have 54 entries (got ${Object.keys(jsonData.harmCal || {}).length})`
    );
    check(
      jsonData.contactCal && Object.keys(jsonData.contactCal).length === 14,
      `official-wood228.json contactCal must have 14 entries (got ${Object.keys(jsonData.contactCal || {}).length})`
    );
    check(
      Array.isArray(jsonData.bodyEq) && jsonData.bodyEq.length === 5,
      `official-wood228.json bodyEq must have 5 bands (got ${jsonData.bodyEq?.length})`
    );
    check(
      Array.isArray(jsonData.strings) && jsonData.strings.length === 6,
      `official-wood228.json strings must have 6 entries (got ${jsonData.strings?.length})`
    );
  } catch (e) {
    check(false, `Failed verifying OfficialWood228Profile JSON: ${e.message}`);
  }
}

// 3e. Retire vm.runInContext & fake-DOM shims in packages/ai/runtime.js
const aiRuntimePath = path.join(ROOT, 'packages', 'ai', 'runtime.js');
if (fs.existsSync(aiRuntimePath)) {
  const runtimeRaw = readUtf8NoBom(aiRuntimePath);
  const runtimeStripped = stripJsCommentsAndStrings(runtimeRaw);
  check(
    !/require\s*\(\s*['"](?:node:)?vm['"]\s*\)/.test(runtimeRaw),
    'packages/ai/runtime.js must not import node:vm / vm'
  );
  check(
    !/\b(?:runInContext|createContext|fakeDocument)\b/.test(runtimeStripped),
    'packages/ai/runtime.js must not use vm.runInContext, vm.createContext, or fakeDocument shims'
  );
}

// 3d. Forbid Function.prototype.toString() Worker source serialization in packages/engine/ and packages/workers/
const WORKER_SERIALIZATION_DIRS = ['packages/engine', 'packages/workers'];
for (const dir of WORKER_SERIALIZATION_DIRS) {
  for (const { full, rel } of walkJsFiles(path.join(ROOT, dir), dir)) {
    const cleaned = stripJsCommentsAndStrings(readUtf8NoBom(full));
    const lines = cleaned.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (/\bcreateResonanceCore\s*\.\s*toString\s*\(/.test(lines[i]) || /\bFunction\s*\.\s*prototype\s*\.\s*toString\b/.test(lines[i])) {
        check(false, `Forbidden function-source Worker serialization in ${rel}:${i + 1}`);
      }
    }
  }
}

// 3f. Forbid host globalThis mutations inside pure packages (packages/browser-entry.js is the SOLE browser global installer)
const NO_GLOBALTHIS_MUTATION_DIRS = [
  'packages/shared',
  'packages/score',
  'packages/time',
  'packages/edit',
  'packages/instrument',
  'packages/core',
  'packages/engine',
  'packages/gestures',
  'packages/physics',
  'packages/ai/patch',
];
for (const dir of NO_GLOBALTHIS_MUTATION_DIRS) {
  for (const { full, rel } of walkJsFiles(path.join(ROOT, dir), dir)) {
    const cleaned = stripJsCommentsAndStrings(readUtf8NoBom(full));
    const lines = cleaned.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (
        /\bglobalThis\s*(?:\.\s*[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]+\])\s*(?:=(?!=)|\+=|-=|\*=|\/=|&&=|\|\|=|\?\?=)/.test(lines[i]) ||
        /\bObject\s*\.\s*(?:assign|defineProperty|defineProperties)\s*\(\s*globalThis\b/.test(lines[i])
      ) {
        check(false, `Forbidden host globalThis mutation in ${rel}:${i + 1}`);
      }
    }
  }
}

// 3g. Forbid runtime <style> tag injection (`createElement('style')` / `ensureStyles`)
//     anywhere under apps/web/ outside pre-boot apps/web/boot/.
for (const { full, rel } of walkJsFiles(path.join(ROOT, 'apps', 'web'), 'apps/web')) {
  if (rel.startsWith('apps/web/boot/')) continue;
  const raw = readUtf8NoBom(full);
  const cleaned = stripJsCommentsAndStrings(raw);
  const rawLines = raw.split(/\r?\n/);
  const cleanedLines = cleaned.split(/\r?\n/);
  for (let i = 0; i < cleanedLines.length; i++) {
    if (/\bensureStyles\b/.test(cleanedLines[i])) {
      check(false, `Forbidden runtime ensureStyles() reference in ${rel}:${i + 1}`);
    }
    if (/createElement\s*\(\s*['"]style['"]\s*\)/.test(rawLines[i])) {
      check(false, `Forbidden runtime createElement('style') injection in ${rel}:${i + 1}`);
    }
  }
}

// 4. Check CSS files in instrument.json exist and have balanced braces
for (const rel of spec.styles || []) {
  const full = path.join(ROOT, rel);
  check(fs.existsSync(full), `Missing style in instrument.json: ${rel}`);
  if (!fs.existsSync(full)) continue;
  const css = readUtf8NoBom(full)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '');
  let depth = 0;
  for (const ch of css) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    if (depth < 0) break;
  }
  check(depth === 0, `Unbalanced braces in ${rel} (final depth=${depth})`);
}

// 5. Audio bank validation (supports both local assets/banks/*.json and externalized OSS assets/banks-manifest.json)
const listedBanks = spec.banks || [];
const existingJsonBanks = listedBanks.filter((rel) => fs.existsSync(path.join(ROOT, rel)));
let banksMode = 'manifest';
if (existingJsonBanks.length > 0) {
  banksMode = 'local-json';
  for (const rel of listedBanks) {
    const full = path.join(ROOT, rel);
    check(fs.existsSync(full), `Missing bank in instrument.json: ${rel}`);
    if (!fs.existsSync(full)) continue;
    try {
      const parsed = JSON.parse(readUtf8NoBom(full));
      check(
        parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0,
        `Empty or invalid audio bank JSON: ${rel}`
      );
    } catch (e) {
      check(false, `Invalid JSON in bank ${rel}: ${e.message}`);
    }
  }
}

const banksManifestPath = path.join(ROOT, 'assets', 'banks-manifest.json');
if (existingJsonBanks.length === 0) {
  check(
    fs.existsSync(banksManifestPath),
    'Neither local assets/banks/*.json nor assets/banks-manifest.json exists'
  );
}
if (fs.existsSync(banksManifestPath)) {
  try {
    const bm = JSON.parse(readUtf8NoBom(banksManifestPath));
    check(bm && typeof bm === 'object', 'assets/banks-manifest.json must be a JSON object');
    check(
      /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(bm.version || '')),
      `assets/banks-manifest.json version (${bm.version}) must be valid SemVer`
    );
    check(
      !spec.engine || bm.engine === spec.engine,
      `assets/banks-manifest.json engine (${bm.engine}) !== instrument.json (${spec.engine})`
    );
    check(/^[0-9a-f]{64}$/i.test(String(bm.sha256 || '')), 'assets/banks-manifest.json sha256 must be 64 hex chars');
    check(Number.isInteger(bm.entryCount) && bm.entryCount > 0, 'assets/banks-manifest.json entryCount must be > 0');
    check(
      Number.isInteger(bm.totalAudioBytes) && bm.totalAudioBytes > 0,
      'assets/banks-manifest.json totalAudioBytes must be > 0'
    );
    const manifestBankNames = new Set((bm.banks || []).map((b) => b.name));
    for (const rel of listedBanks) {
      const stem = path.basename(rel, '.json');
      check(
        manifestBankNames.has(stem),
        `Bank "${stem}" from instrument.json missing in assets/banks-manifest.json`
      );
    }
    const metaBinPath = path.join(ROOT, 'assets', 'banks-bin', 'banks-meta.json');
    if (fs.existsSync(metaBinPath)) {
      const metaBin = JSON.parse(readUtf8NoBom(metaBinPath));
      check(
        metaBin.entryCount === bm.entryCount,
        `assets/banks-bin/banks-meta.json entryCount (${metaBin.entryCount}) !== banks-manifest.json (${bm.entryCount})`
      );
    }
  } catch (e) {
    check(false, `Invalid JSON in assets/banks-manifest.json: ${e.message}`);
  }
}

for (const rel of spec.scores || []) {
  check(fs.existsSync(path.join(ROOT, rel)), `Missing score in instrument.json: ${rel}`);
}
check(fs.existsSync(path.join(ROOT, 'apps', 'web', 'shell.html')), 'Missing apps/web/shell.html');

// 5b. First-party CC0 1.0 wood228-room impulse response integrity & retired OpenAIR blocklist
const RETIRED_OPENAIR_ROOM_SHA256 = '467344445e9d3f8003f2e7e9adaf1dcaf495407d09560cf8b25d296b2f3de0d9';
const irPcmPath = path.join(ROOT, 'assets', 'ir', 'room_wood228.pcm');
const irJsonPath = path.join(ROOT, 'assets', 'ir', 'room_wood228.json');
const irLicensePath = path.join(ROOT, 'assets', 'ir', 'LICENSE');
check(fs.existsSync(irPcmPath), 'Missing assets/ir/room_wood228.pcm');
check(fs.existsSync(irJsonPath), 'Missing assets/ir/room_wood228.json');
check(fs.existsSync(irLicensePath), 'Missing assets/ir/LICENSE');
if (fs.existsSync(irPcmPath) && fs.existsSync(irJsonPath)) {
  try {
    const pcmBuf = fs.readFileSync(irPcmPath);
    const irMeta = JSON.parse(readUtf8NoBom(irJsonPath));
    const actualSha = sha256Buf(pcmBuf);
    check(pcmBuf.length === 182400, `assets/ir/room_wood228.pcm must be 182400 bytes (got ${pcmBuf.length})`);
    check(irMeta.sampleRate === 48000, `assets/ir/room_wood228.json sampleRate must be 48000 (got ${irMeta.sampleRate})`);
    check(irMeta.frames === 45600, `assets/ir/room_wood228.json frames must be 45600 (got ${irMeta.frames})`);
    check(irMeta.cents === 0, `assets/ir/room_wood228.json cents must be 0 (got ${irMeta.cents})`);
    check(typeof irMeta.peak === 'number' && irMeta.peak > 0, `assets/ir/room_wood228.json peak must be > 0`);
    check(irMeta.license === 'CC0-1.0', `assets/ir/room_wood228.json license must be "CC0-1.0" (got ${irMeta.license})`);
    check(
      typeof irMeta.label === 'string' && irMeta.label.includes('CC0 1.0') && !/openair/i.test(irMeta.label),
      `assets/ir/room_wood228.json label must declare CC0 1.0 and not reference OpenAIR (got ${irMeta.label})`
    );
    check(
      String(irMeta.sha256 || '').toLowerCase() === actualSha,
      `assets/ir/room_wood228.pcm SHA-256 mismatch (json=${irMeta.sha256}, actual=${actualSha})`
    );
    check(
      actualSha !== RETIRED_OPENAIR_ROOM_SHA256,
      'assets/ir/room_wood228.pcm matches retired OpenAIR Spring Lane IR hash!'
    );
  } catch (e) {
    check(false, `Failed validating assets/ir/room_wood228: ${e.message}`);
  }
}

// 6. Binary string.wasm validation: WebAssembly.validate(), dual hash integrity, and 0 private path literals
const wasmPath = path.join(ROOT, 'packages', 'physics', 'string.wasm');
const wasmShaPath = path.join(ROOT, 'packages', 'physics', 'string.wasm.sha256');
const cppPath = path.join(ROOT, 'packages', 'physics', 'string.cpp');
check(fs.existsSync(wasmPath), 'Missing packages/physics/string.wasm');
check(fs.existsSync(wasmShaPath), 'Missing packages/physics/string.wasm.sha256');
if (fs.existsSync(wasmPath)) {
  const wasmBuf = fs.readFileSync(wasmPath);
  check(WebAssembly.validate(wasmBuf), 'packages/physics/string.wasm failed WebAssembly.validate()');
  // Dynamically constructed so linter never self-matches.
  const WASM_FORBIDDEN_RE = new RegExp(
    ['Genmu', 'Codebase', 'clang', 'Users[\\\\/]', 'ProgramData', '/home/'].join('|'),
    'i'
  );
  const wasmLatin1 = wasmBuf.toString('latin1');
  const wasmMatch = WASM_FORBIDDEN_RE.exec(wasmLatin1);
  check(!wasmMatch, `Private/debug literal leaked in packages/physics/string.wasm: ${wasmMatch ? wasmMatch[0] : ''}`);

  if (fs.existsSync(wasmShaPath) && fs.existsSync(cppPath)) {
    const shaLines = readUtf8NoBom(wasmShaPath)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const hashMap = {};
    for (const ln of shaLines) {
      if (ln.includes('=')) {
        const [k, v] = ln.split('=', 2);
        hashMap[k.trim().toLowerCase()] = v.trim().toLowerCase();
      }
    }
    const cppNormalized = readUtf8NoBom(cppPath).replace(/\r\n/g, '\n');
    const actualCppSha = sha256Buf(Buffer.from(cppNormalized, 'utf8'));
    const actualWasmSha = sha256Buf(wasmBuf);
    check(
      hashMap['string.cpp'] === actualCppSha,
      `packages/physics/string.wasm.sha256 string.cpp hash mismatch (expected ${actualCppSha}, found ${hashMap['string.cpp'] || 'missing'})`
    );
    check(
      hashMap['string.wasm'] === actualWasmSha,
      `packages/physics/string.wasm.sha256 string.wasm hash mismatch (expected ${actualWasmSha}, found ${hashMap['string.wasm'] || 'missing'})`
    );
  }
}

// 7. Version consistency check: package.json, instrument.json, packages/shared/version.js, desktop, mcp, cli
const expectedVer = String(pkg.version || '').trim();
check(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(expectedVer), `Invalid semver in package.json: ${expectedVer}`);
check(
  spec.version === expectedVer,
  `Version mismatch: instrument.json (${spec.version}) !== package.json (${expectedVer})`
);

const sharedVerPath = path.join(ROOT, 'packages', 'shared', 'version.js');
check(fs.existsSync(sharedVerPath), 'Missing packages/shared/version.js');
if (fs.existsSync(sharedVerPath)) {
  const sharedVerText = readUtf8NoBom(sharedVerPath);
  const m = sharedVerText.match(/export\s+const\s+GENMU_VERSION\s*=\s*['"]([^'"]+)['"]/);
  check(
    Boolean(m && m[1] === expectedVer),
    `Version mismatch: packages/shared/version.js (${m ? m[1] : 'missing'}) !== package.json (${expectedVer})`
  );
}

const desktopPkgPath = path.join(ROOT, 'desktop', 'package.json');
if (fs.existsSync(desktopPkgPath)) {
  const desktopPkg = JSON.parse(readUtf8NoBom(desktopPkgPath));
  check(
    desktopPkg.version === expectedVer,
    `Version mismatch: desktop/package.json (${desktopPkg.version}) !== package.json (${expectedVer})`
  );
}
const tauriConfPath = path.join(ROOT, 'desktop', 'src-tauri', 'tauri.conf.json');
if (fs.existsSync(tauriConfPath)) {
  const tauriConf = JSON.parse(readUtf8NoBom(tauriConfPath));
  check(
    tauriConf.version === expectedVer,
    `Version mismatch: desktop/src-tauri/tauri.conf.json (${tauriConf.version}) !== package.json (${expectedVer})`
  );
}
const cargoTomlPath = path.join(ROOT, 'desktop', 'src-tauri', 'Cargo.toml');
if (fs.existsSync(cargoTomlPath)) {
  const cargoText = readUtf8NoBom(cargoTomlPath);
  const m = cargoText.match(/\[package\][\s\S]*?^\s*version\s*=\s*"([^"]+)"/m);
  check(
    Boolean(m && m[1] === expectedVer),
    `Version mismatch: desktop/src-tauri/Cargo.toml (${m ? m[1] : 'missing'}) !== package.json (${expectedVer})`
  );
}

const mcpPath = path.join(ROOT, 'packages', 'mcp', 'server.cjs');
if (fs.existsSync(mcpPath)) {
  const mcpText = readUtf8NoBom(mcpPath);
  const m = mcpText.match(/SERVER_INFO\s*=\s*Object\.freeze\(\{[\s\S]*?version\s*:\s*['"]([^'"]+)['"]/);
  check(
    Boolean(m && m[1] === expectedVer),
    `Version mismatch: packages/mcp/server.cjs (${m ? m[1] : 'missing'}) !== package.json (${expectedVer})`
  );
}

const cliPath = path.join(ROOT, 'tools', 'genmu-cli.cjs');
if (fs.existsSync(cliPath)) {
  const cliText = readUtf8NoBom(cliPath);
  const m = cliText.match(/CLI_VERSION\s*=\s*['"]([^'"]+)['"]/);
  check(
    Boolean(m && m[1] === expectedVer),
    `Version mismatch: tools/genmu-cli.cjs (${m ? m[1] : 'missing'}) !== package.json (${expectedVer})`
  );
}

// 8. OSS hygiene check: ensure no personal filesystem paths leak into tracked text files
const TEXT_EXTS = new Set([
  '.js', '.cjs', '.mjs', '.ts', '.tsx', '.css', '.html', '.htm',
  '.rs', '.toml', '.py', '.sh', '.ps1', '.json', '.md', '.yml', '.yaml',
  '.cpp', '.h', '.txt', '.svg',
]);
const SKIP_DIRS = new Set(['node_modules', 'target', '.git', '.cache', 'dist', '__pycache__', 'banks-bin']);
const isInternalDevRepo =
  fs.existsSync(path.join(ROOT, 'research')) || fs.existsSync(path.join(ROOT, 'tools', 'export_oss.py'));
const INTERNAL_ONLY_PREFIXES = ['research/', 'docs/', 'assets/scores/', 'apps/lab/'];

// Constructed dynamically so this linter never self-matches on its own pattern definition.
const PERSONAL_PATH_RE = new RegExp(
  '(?:[A-Za-z]:[\\\\/]+(?:' + ['Users', 'ProgramData', 'Codebase'].join('|') + ')[\\\\/])' +
    '|(?:(?:^|[\\s"\'`(])\\/(?:' + ['Users', 'home'].join('|') + ')\\/[A-Za-z0-9._-]+\\/)',
  'i'
);

function collectTrackedFiles() {
  if (fs.existsSync(path.join(ROOT, '.git'))) {
    try {
      const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z'], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return out
        .split('\0')
        .filter(Boolean)
        .filter((rel) => fs.existsSync(path.join(ROOT, rel)));
    } catch (_) {
      // Fall back to filesystem walk when git is unavailable.
    }
  }
  const files = [];
  function walk(relDir) {
    const abs = relDir ? path.join(ROOT, relDir) : ROOT;
    if (!fs.existsSync(abs)) return;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) walk(rel);
      } else if (ent.isFile()) {
        files.push(rel.replace(/\\/g, '/'));
      }
    }
  }
  walk('');
  return files;
}

const hygieneFiles = collectTrackedFiles();
let hygieneScanned = 0;
for (const rel of hygieneFiles) {
  if (rel.startsWith('assets/banks/') && rel.endsWith('.json')) continue;
  if (rel.startsWith('assets/banks-bin/')) continue;
  if (isInternalDevRepo && INTERNAL_ONLY_PREFIXES.some((p) => rel.startsWith(p))) continue;
  const ext = path.extname(rel).toLowerCase();
  const base = path.basename(rel);
  if (!TEXT_EXTS.has(ext) && base !== 'LICENSE' && base !== '.gitattributes' && base !== '.gitignore') continue;
  const full = path.join(ROOT, rel);
  let text;
  try {
    text = fs.readFileSync(full, 'utf8');
  } catch (_) {
    continue;
  }
  hygieneScanned++;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = PERSONAL_PATH_RE.exec(lines[i]);
    if (m) {
      check(false, `Personal path leak in ${rel}:${i + 1}: ${m[0].trim()}`);
    }
  }
}

if (failures) {
  console.error(`Lint failed with ${failures} issue(s).`);
  process.exit(1);
}
console.log(
  `Lint PASSED (v${expectedVer}, ${esmChecked} ESM core + ${webChecked} web scripts, ${extraJsChecked} standalone JS/CJS/MJS, ` +
    `${(spec.styles || []).length} stylesheets, ${listedBanks.length} banks [${banksMode}], ` +
    `esbuild 5-target graph valid, string.wasm valid & clean, ${hygieneScanned} tracked text files hygiene-checked, 0 embedded scores).`
);
