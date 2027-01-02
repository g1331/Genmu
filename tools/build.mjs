#!/usr/bin/env node
/**
 * Genmu Unified esbuild Compiler for Browser, Workers, and Node CJS Core.
 *
 * Targets:
 *   --target=node               Compile packages/node-entry.js -> dist/node/genmu-core.cjs
 *   --target=browser-standalone Compile standalone browser app.js (with Base64 Workers) -> --out-file
 *   --target=browser-app        Compile split-asset app.js + 3 external Worker bundles -> --out-dir
 *   --target=workers            Compile & validate all 3 standalone Workers (write: false unless --out-dir)
 *   --check                     Verify full esbuild graph & Worker metafile invariants with zero writes
 *
 * Flags:
 *   --dev                       Disable production minification for fast dev iteration
 *   --has-scores                Install builtinScore loader in browser-app target (when instrument.json scores[] is non-empty)
 *   --out-file <path>           Output path for standalone app.js
 *   --out-dir <path>            Output directory for split-asset JS/Worker files
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT = path.resolve(__dirname, '..');

function readUtf8NoBom(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeTextIfChanged(dstPath, text) {
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  const data = Buffer.from(text, 'utf8');
  if (fs.existsSync(dstPath)) {
    const prev = fs.readFileSync(dstPath);
    if (prev.equals(data)) return false;
  }
  fs.writeFileSync(dstPath, data);
  return true;
}

/**
 * Case-insensitively escape inline `<script>` hazards (`</script` and `<!--`)
 * so standalone `dist/genmu-standalone.html` can safely embed arbitrary minified JS.
 */
export function escapeInlineScript(code) {
  return String(code)
    .replace(/<\/script/gi, '<\\/script')
    .replace(/<!--/g, '<\\!--');
}

/**
 * Safe single-marker string replacement using a function replacer so `$&`, `$$`,
 * and `` $` `` sequences inside minified JS never corrupt substituted payloads.
 */
export function replaceMarkerSafe(template, marker, payload, label = marker) {
  const first = template.indexOf(marker);
  if (first < 0 || template.indexOf(marker, first + marker.length) >= 0) {
    throw new Error(`Expected exactly 1 occurrence of marker ${label}`);
  }
  return template.replace(marker, () => payload);
}

function parseWasmHashes(text) {
  let cppSha = null;
  let wasmSha = null;
  const lines = text
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter((ln) => ln && !ln.startsWith('#'));
  if (lines.length === 1 && !lines[0].includes('=')) {
    return { cppSha: lines[0].toLowerCase(), wasmSha: null };
  }
  for (const ln of lines) {
    if (!ln.includes('=')) continue;
    const [kRaw, vRaw] = ln.split('=', 2);
    const k = kRaw.trim().toLowerCase();
    const v = vRaw.trim().toLowerCase();
    if (k === 'string.cpp' || k === 'cpp' || k === 'src') cppSha = v;
    else if (k === 'string.wasm' || k === 'wasm' || k === 'bin') wasmSha = v;
  }
  return { cppSha, wasmSha };
}

export function loadStringWasmBase64() {
  const physicsDir = path.join(ROOT, 'packages', 'physics');
  const cppPath = path.join(physicsDir, 'string.cpp');
  const prebuiltPath = path.join(physicsDir, 'string.wasm');
  const prebuiltShaPath = path.join(physicsDir, 'string.wasm.sha256');
  const cppNormalized = readUtf8NoBom(cppPath).replace(/\r\n/g, '\n');
  const cppSha = sha256Hex(Buffer.from(cppNormalized, 'utf8'));
  const cachedTarget = path.join(ROOT, '.cache', `first-string-${cppSha}.wasm`);

  let wasmBytes = null;
  if (fs.existsSync(cachedTarget)) {
    wasmBytes = fs.readFileSync(cachedTarget);
  } else if (fs.existsSync(prebuiltPath) && fs.existsSync(prebuiltShaPath)) {
    const { cppSha: expCpp, wasmSha: expWasm } = parseWasmHashes(readUtf8NoBom(prebuiltShaPath));
    if (expCpp === cppSha) {
      const cand = fs.readFileSync(prebuiltPath);
      const actualWasm = sha256Hex(cand);
      if (expWasm === null || expWasm === actualWasm) {
        wasmBytes = cand;
      } else {
        throw new Error(
          `Prebuilt packages/physics/string.wasm SHA-256 mismatch (expected ${expWasm}, actual ${actualWasm})`
        );
      }
    }
  }

  if (!wasmBytes) {
    fs.mkdirSync(path.dirname(cachedTarget), { recursive: true });
    const zig = process.env.ZIG || (process.platform === 'win32' ? '.cache/zig/ziglang/zig.exe' : 'zig');
    execFileSync(
      zig,
      [
        'build-exe',
        'packages/physics/string.cpp',
        '-target', 'wasm32-freestanding',
        '-O', 'ReleaseFast',
        '-fno-entry',
        '-rdynamic',
        '-fstrip',
        `-femit-bin=${cachedTarget}`,
        '--global-cache-dir', '.cache/global',
        '--cache-dir', '.cache/local',
      ],
      { cwd: ROOT, stdio: 'inherit' }
    );
    wasmBytes = fs.readFileSync(cachedTarget);
  }

  return wasmBytes.toString('base64');
}

function stripJsCommentsAndStrings(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  let inTemplate = false;
  const templateBraceDepths = [];
  let canStartRegex = true;
  const KW = new Set([
    'return', 'case', 'throw', 'typeof', 'void', 'delete',
    'in', 'instanceof', 'new', 'of', 'yield', 'await', 'else', 'do',
  ]);
  while (i < n) {
    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : '';
    if (inTemplate) {
      if (ch === '\\') { out += next === '\n' ? ' \n' : '  '; i += 2; continue; }
      if (ch === '`') { out += ' '; i++; inTemplate = false; canStartRegex = false; continue; }
      if (ch === '$' && next === '{') { out += '  '; i += 2; templateBraceDepths.push(0); inTemplate = false; canStartRegex = true; continue; }
      out += ch === '\n' ? '\n' : ' '; i++; continue;
    }
    if (ch === '/' && next === '/') { out += '  '; i += 2; while (i < n && code[i] !== '\n') { out += ' '; i++; } continue; }
    if (ch === '/' && next === '*') {
      out += '  '; i += 2;
      while (i < n) {
        if (code[i] === '*' && code[i + 1] === '/') { out += '  '; i += 2; break; }
        out += code[i] === '\n' ? '\n' : ' '; i++;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const q = ch; out += ' '; i++;
      while (i < n) {
        const c = code[i];
        if (c === '\\') { const nc = i + 1 < n ? code[i + 1] : ''; out += nc === '\n' ? ' \n' : '  '; i += 2; continue; }
        if (c === q) { out += ' '; i++; break; }
        if (c === '\n') { out += '\n'; i++; break; }
        out += ' '; i++;
      }
      canStartRegex = false; continue;
    }
    if (ch === '`') { out += ' '; i++; inTemplate = true; continue; }
    if (ch === '/' && canStartRegex) {
      let j = i + 1; let inCls = false; let closed = false;
      while (j < n && code[j] !== '\n' && code[j] !== '\r') {
        const rc = code[j];
        if (rc === '\\') { j += 2; continue; }
        if (rc === '[') { inCls = true; j++; continue; }
        if (rc === ']' && inCls) { inCls = false; j++; continue; }
        if (rc === '/' && !inCls) { j++; while (j < n && /[a-zA-Z]/.test(code[j])) j++; closed = true; break; }
        j++;
      }
      if (closed) { out += ' '.repeat(j - i); i = j; canStartRegex = false; continue; }
    }
    if (ch === '{') { if (templateBraceDepths.length) templateBraceDepths[templateBraceDepths.length - 1]++; out += ch; i++; canStartRegex = true; continue; }
    if (ch === '}') {
      if (templateBraceDepths.length) {
        if (templateBraceDepths[templateBraceDepths.length - 1] === 0) { templateBraceDepths.pop(); out += ' '; i++; inTemplate = true; continue; }
        templateBraceDepths[templateBraceDepths.length - 1]--;
      }
      out += ch; i++; canStartRegex = true; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1; while (j < n && /[A-Za-z0-9_$]/.test(code[j])) j++;
      const word = code.slice(i, j); out += word; i = j; canStartRegex = KW.has(word); continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1; while (j < n && /[0-9a-zA-Z_.]/.test(code[j])) j++;
      out += code.slice(i, j); i = j; canStartRegex = false; continue;
    }
    if (/\s/.test(ch)) { out += ch; i++; continue; }
    if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) { out += ch + next; i += 2; continue; }
    out += ch; i++; canStartRegex = ch !== ')' && ch !== ']';
  }
  return out;
}

function assertCleanWorkerBundle(name, res) {
  if (!res.outputFiles || res.outputFiles.length !== 1) {
    throw new Error(`Worker "${name}" must emit exactly 1 standalone bundle (got ${res.outputFiles?.length})`);
  }
  const outputs = Object.values(res.metafile?.outputs || {});
  if (outputs.length !== 1) {
    throw new Error(`Worker "${name}" metafile must contain exactly 1 output chunk (got ${outputs.length})`);
  }
  const externalImports = outputs[0].imports || [];
  if (externalImports.length > 0) {
    throw new Error(
      `Worker "${name}" contains unresolved/external imports: ${externalImports.map((i) => i.path).join(', ')}`
    );
  }
  const code = res.outputFiles[0].text;
  const cleaned = stripJsCommentsAndStrings(code);
  const domMatch = /\b(document|window)\b/.exec(cleaned);
  if (domMatch) {
    throw new Error(`Worker "${name}" emitted forbidden DOM/browser global "${domMatch[1]}"`);
  }
  return {
    name,
    code,
    b64: Buffer.from(code, 'utf8').toString('base64'),
    inputs: Object.keys(res.metafile.inputs || {}),
    bytes: Buffer.byteLength(code, 'utf8'),
  };
}

export function buildWorkers({ dev = false, includeWasm = true } = {}) {
  const wasmB64 = includeWasm ? loadStringWasmBase64() : '';
  const specs = [
    {
      name: 'resonance',
      fileName: 'resonance-worker.js',
      entry: path.join(ROOT, 'packages', 'workers', 'resonance.worker.js'),
      define: {},
    },
    {
      name: 'playbackClock',
      fileName: 'playback-clock-worker.js',
      entry: path.join(ROOT, 'packages', 'workers', 'playback-clock.worker.js'),
      define: {},
    },
    {
      name: 'firstString',
      fileName: 'first-string-worker.js',
      entry: path.join(ROOT, 'packages', 'workers', 'first-string.worker.js'),
      define: {
        __GENMU_STRING_WASM_B64__: JSON.stringify(wasmB64),
      },
    },
  ];

  const built = {};
  for (const spec of specs) {
    const res = esbuild.buildSync({
      entryPoints: [spec.entry],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: ['es2022'],
      splitting: false,
      minify: !dev,
      legalComments: 'none',
      write: false,
      metafile: true,
      define: spec.define,
    });
    built[spec.name] = {
      ...assertCleanWorkerBundle(spec.name, res),
      fileName: spec.fileName,
    };
  }
  return built;
}

export function buildNodeCore({ outFile = path.join(ROOT, 'dist', 'node', 'genmu-core.cjs'), write = true } = {}) {
  if (write) fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const res = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'packages', 'node-entry.js')],
    outfile: outFile,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: ['node20'],
    minify: false,
    write,
    metafile: true,
    define: {
      __GENMU_RESONANCE_WORKER_B64__: '""',
      __GENMU_PLAYBACK_CLOCK_WORKER_B64__: '""',
      __GENMU_FIRST_STRING_WORKER_B64__: '""',
    },
  });
  return {
    outFile,
    inputs: Object.keys(res.metafile?.inputs || {}),
    bytes: write ? fs.statSync(outFile).size : res.outputFiles[0].contents.length,
    warnings: res.warnings,
  };
}

function loadWebScriptsCode(spec) {
  const webScripts = (spec.scripts || []).filter((rel) => rel.startsWith('apps/web/'));
  if (!webScripts.length) {
    throw new Error('No apps/web/*.js scripts found in instrument.json');
  }
  return webScripts.map((rel) => readUtf8NoBom(path.join(ROOT, rel))).join('\n');
}

export function buildBrowserBundle({
  mode = 'standalone', // 'standalone' | 'app'
  dev = false,
  workers = null,
  hasBuiltinScores = false,
  standaloneScoresLoader = null,
} = {}) {
  const spec = JSON.parse(readUtf8NoBom(path.join(ROOT, 'instrument.json')));
  const compiledWorkers = workers || buildWorkers({ dev, includeWasm: true });

  const workerDefines = mode === 'standalone'
    ? {
        __GENMU_RESONANCE_WORKER_B64__: JSON.stringify(compiledWorkers.resonance.b64),
        __GENMU_PLAYBACK_CLOCK_WORKER_B64__: JSON.stringify(compiledWorkers.playbackClock.b64),
        __GENMU_FIRST_STRING_WORKER_B64__: JSON.stringify(compiledWorkers.firstString.b64),
      }
    : {
        __GENMU_RESONANCE_WORKER_B64__: '""',
        __GENMU_PLAYBACK_CLOCK_WORKER_B64__: '""',
        __GENMU_FIRST_STRING_WORKER_B64__: '""',
      };

  const coreRes = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'packages', 'browser-entry.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    minify: !dev,
    legalComments: 'none',
    write: false,
    metafile: true,
    define: workerDefines,
  });

  const coreOutputs = Object.values(coreRes.metafile?.outputs || {});
  if (coreOutputs.length !== 1 || (coreOutputs[0].imports || []).length > 0) {
    throw new Error('browser-entry bundle must emit 1 self-contained IIFE with zero external imports');
  }
  const coreCode = coreRes.outputFiles[0].text;

  let webCode = loadWebScriptsCode(spec);
  if (mode === 'standalone' && standaloneScoresLoader) {
    webCode = replaceMarkerSafe(webCode, 'let project=example(),tm=', standaloneScoresLoader, 'project loader');
  } else if (mode === 'app' && hasBuiltinScores) {
    const appScoresLoader =
      'function builtinSong(i){' +
      'const raw=window.__GENMU_SCORES__&&window.__GENMU_SCORES__[i];' +
      'if(!raw)return example();' +
      'const song=validate(JSON.parse(JSON.stringify(raw)));' +
      'song.pmLevel=toneDefaults.pmLevel;return song}' +
      ' let project=builtinSong(0),tm=';
    webCode = replaceMarkerSafe(webCode, 'let project=example(),tm=', appScoresLoader, 'app project loader');
  }

  // Minify whitespace and syntax of classic apps/web/*.js while preserving top-level
  // identifiers (project, tm, running, playVoice, refresh, etc.) for E2E & studio scripts.
  const webTransformed = dev
    ? webCode
    : esbuild.transformSync(webCode, {
        loader: 'js',
        target: 'es2022',
        minifyWhitespace: true,
        minifySyntax: true,
        minifyIdentifiers: false,
        legalComments: 'none',
      }).code;

  const combined = `${coreCode}\n${webTransformed}`;
  return {
    code: mode === 'standalone' ? escapeInlineScript(combined) : combined,
    rawCode: combined,
    workers: compiledWorkers,
    coreInputs: Object.keys(coreRes.metafile?.inputs || {}),
    bytes: Buffer.byteLength(combined, 'utf8'),
  };
}

export function checkAllTargets() {
  const workers = buildWorkers({ dev: false, includeWasm: false });
  const nodeRes = buildNodeCore({ write: false });
  const browserStandalone = buildBrowserBundle({ mode: 'standalone', dev: false, workers });
  const browserApp = buildBrowserBundle({ mode: 'app', dev: false, workers });
  return {
    workers: Object.fromEntries(
      Object.entries(workers).map(([k, v]) => [k, { inputs: v.inputs.length, bytes: v.bytes }])
    ),
    node: { inputs: nodeRes.inputs.length, bytes: nodeRes.bytes },
    browserStandalone: { inputs: browserStandalone.coreInputs.length, bytes: browserStandalone.bytes },
    browserApp: { inputs: browserApp.coreInputs.length, bytes: browserApp.bytes },
  };
}

function parseCliArgs(argv) {
  const opts = {
    target: '',
    check: false,
    dev: false,
    hasScores: false,
    outFile: '',
    outDir: '',
    scoresLoaderFile: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') opts.check = true;
    else if (a === '--dev') opts.dev = true;
    else if (a === '--has-scores') opts.hasScores = true;
    else if (a.startsWith('--target=')) opts.target = a.slice('--target='.length);
    else if (a === '--target') opts.target = argv[++i] || '';
    else if (a.startsWith('--out-file=')) opts.outFile = a.slice('--out-file='.length);
    else if (a === '--out-file') opts.outFile = argv[++i] || '';
    else if (a.startsWith('--out-dir=')) opts.outDir = a.slice('--out-dir='.length);
    else if (a === '--out-dir') opts.outDir = argv[++i] || '';
    else if (a.startsWith('--scores-loader-file=')) opts.scoresLoaderFile = a.slice('--scores-loader-file='.length);
    else if (a === '--scores-loader-file') opts.scoresLoaderFile = argv[++i] || '';
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

const isCliMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isCliMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.check) {
      const summary = checkAllTargets();
      console.log(JSON.stringify(summary));
    } else if (opts.target === 'node') {
      const res = buildNodeCore(opts.outFile ? { outFile: path.resolve(opts.outFile), write: true } : {});
      console.log(`Built Node CJS core -> ${path.relative(ROOT, res.outFile)} (${res.inputs.length} inputs, ${res.bytes} B)`);
    } else if (opts.target === 'browser-standalone') {
      const outFile = opts.outFile
        ? path.resolve(opts.outFile)
        : path.join(ROOT, 'dist', '.standalone-app.js');
      const loaderText = opts.scoresLoaderFile ? readUtf8NoBom(path.resolve(opts.scoresLoaderFile)) : null;
      const res = buildBrowserBundle({
        mode: 'standalone',
        dev: opts.dev,
        standaloneScoresLoader: loaderText,
      });
      writeTextIfChanged(outFile, res.code);
      console.log(JSON.stringify({
        outFile,
        bytes: Buffer.byteLength(res.code, 'utf8'),
        coreInputs: res.coreInputs.length,
        workers: Object.fromEntries(Object.entries(res.workers).map(([k, v]) => [k, v.bytes])),
      }));
    } else if (opts.target === 'browser-app') {
      const outDir = opts.outDir
        ? path.resolve(opts.outDir)
        : path.join(ROOT, 'dist', 'app', 'assets');
      const workers = buildWorkers({ dev: opts.dev, includeWasm: true });
      const res = buildBrowserBundle({
        mode: 'app',
        dev: opts.dev,
        workers,
        hasBuiltinScores: opts.hasScores,
      });
      writeTextIfChanged(path.join(outDir, 'app.js'), res.code);
      for (const w of Object.values(workers)) {
        writeTextIfChanged(path.join(outDir, w.fileName), w.code);
      }
      console.log(JSON.stringify({
        outDir,
        appJsBytes: Buffer.byteLength(res.code, 'utf8'),
        coreInputs: res.coreInputs.length,
        workers: Object.fromEntries(Object.entries(workers).map(([k, v]) => [k, { fileName: v.fileName, bytes: v.bytes }])),
      }));
    } else if (opts.target === 'workers') {
      const workers = buildWorkers({ dev: opts.dev, includeWasm: true });
      if (opts.outDir) {
        const outDir = path.resolve(opts.outDir);
        for (const w of Object.values(workers)) {
          writeTextIfChanged(path.join(outDir, w.fileName), w.code);
        }
      }
      console.log(JSON.stringify(Object.fromEntries(Object.entries(workers).map(([k, v]) => [k, v.bytes]))));
    } else {
      throw new Error('Specify --check or --target=<node|browser-standalone|browser-app|workers>');
    }
  } catch (err) {
    console.error(`tools/build.mjs FAILED: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  }
}
