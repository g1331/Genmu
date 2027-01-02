#!/usr/bin/env node
'use strict';

/**
 * Genmu MCP Server (Zero-dependency pure Node.js JSON-RPC 2.0 stdio server)
 *
 * Exposes 11 tools for Genmu's Phase 1 Analysis-by-Synthesis AI Transcription Kit:
 *   1.  genmu_open_score
 *   2.  genmu_get_overview
 *   3.  genmu_read_bars
 *   4.  genmu_patch_bars
 *   5.  genmu_validate_fingering
 *   6.  genmu_infer_tuning_capo
 *   7.  genmu_optimize_fingering
 *   8.  genmu_analyze_reference_audio
 *   9.  genmu_render_segment
 *   10. genmu_diff_audio
 *   11. genmu_export_score
 *
 * Framing:
 *   - Accepts standard MCP newline-delimited JSON-RPC 2.0 (2024-11-05 / 2025-03-26)
 *     AND tolerates Content-Length framed messages (LSP-style).
 *   - Writes clean newline-delimited JSON-RPC 2.0 responses to stdout.
 *   - Writes diagnostics strictly to stderr.
 */

const fs = require('node:fs');
const path = require('node:path');

const SERVER_INFO = Object.freeze({
  name: 'genmu-mcp',
  version: '0.2.5',
});

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_SESSION_ID = 'default';

const MAX_FRAME_BYTES = 16 * 1024 * 1024; // 16 MB max JSON-RPC frame size
const MAX_HEADER_BYTES = 8 * 1024;        // 8 KB max Content-Length header block
const MAX_BATCH_SIZE = 32;
const MAX_SESSIONS = 32;
const MAX_IN_FLIGHT = 64;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const WRITE_EXT_WHITELIST = Object.freeze(['.genmu.json', '.json', '.musicxml', '.xml', '.gp', '.wav']);
const SCORE_WRITE_EXTS = Object.freeze(['.genmu.json', '.json']);
const WAV_WRITE_EXTS = Object.freeze(['.wav']);
const EXPORT_EXTS_BY_FORMAT = Object.freeze({
  'genmu.json': Object.freeze(['.genmu.json', '.json']),
  musicxml: Object.freeze(['.musicxml', '.xml']),
  gp: Object.freeze(['.gp']),
});

// Matches packages/score/model.js TUNINGS (high 1st string -> low 6th string)
const BUILTIN_TUNINGS = Object.freeze({
  standard: [64, 59, 55, 50, 45, 40],
  eadgbe: [64, 59, 55, 50, 45, 40],
  'drop d': [64, 59, 55, 50, 45, 38],
  dropd: [64, 59, 55, 50, 45, 38],
  dadgbe: [64, 59, 55, 50, 45, 38],
  'drop c#': [64, 59, 54, 49, 44, 37],
  'drop c♯': [64, 59, 54, 49, 44, 37],
  dropcsharp: [64, 59, 54, 49, 44, 37],
  'drop c': [64, 59, 55, 50, 45, 36],
  dropc: [64, 59, 55, 50, 45, 36],
  dadgad: [62, 57, 55, 50, 45, 38],
  'open d': [62, 57, 54, 50, 45, 38],
  opend: [62, 57, 54, 50, 45, 38],
  dadfsharpad: [62, 57, 54, 50, 45, 38],
  'open g': [62, 59, 55, 50, 43, 38],
  openg: [62, 59, 55, 50, 43, 38],
  dgdgbd: [62, 59, 55, 50, 43, 38],
  'c g d g a d': [62, 57, 55, 50, 43, 36],
  cgdgad: [62, 57, 55, 50, 43, 36],
  'half-step down': [63, 58, 54, 49, 44, 39],
  'eb standard': [63, 58, 54, 49, 44, 39],
  eb: [63, 58, 54, 49, 44, 39],
});

function resolveTuningInput(val) {
  if (val === undefined || val === null) return undefined;
  if (Array.isArray(val)) {
    if (val.length !== 6 || !val.every((n) => Number.isFinite(Number(n)))) {
      throw new Error('tuning array must contain exactly 6 numeric MIDI pitches (string 1 high -> string 6 low)');
    }
    return val.map((n) => Math.round(Number(n)));
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return undefined;
    const key = trimmed.toLowerCase().replace(/\s+/g, ' ');
    const compact = key.replace(/\s+/g, '');
    if (Object.hasOwn(BUILTIN_TUNINGS, key)) return [...BUILTIN_TUNINGS[key]];
    if (Object.hasOwn(BUILTIN_TUNINGS, compact)) return [...BUILTIN_TUNINGS[compact]];
    if (/^\d+(?:\s*,\s*\d+){5}$/.test(trimmed)) {
      return trimmed.split(',').map((s) => Math.round(Number(s.trim())));
    }
    if (trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed);
      return resolveTuningInput(parsed);
    }
    throw new Error(
      `Unknown tuning "${val}". Use a 6-MIDI array (e.g. [62,57,55,50,45,38]) or a named preset (Standard, Drop D, Drop C, DADGAD, Open D, Open G, CGDGAD, Half-Step Down).`
    );
  }
  throw new Error('tuning must be a 6-element MIDI array or a named tuning string');
}

function normalizeCaposInput(capos, capo) {
  if (Array.isArray(capos)) {
    if (capos.length !== 6 || !capos.every((n) => Number.isFinite(Number(n)))) {
      throw new Error('capos must be an array of 6 integers (0..14) for strings 1..6');
    }
    return capos.map((n) => Math.max(0, Math.min(14, Math.round(Number(n)))));
  }
  if (typeof capos === 'string' && capos.trim()) {
    const s = capos.trim();
    const arr = s.startsWith('[') ? JSON.parse(s) : s.split(',').map((x) => Number(x.trim()));
    return normalizeCaposInput(arr);
  }
  if (capo !== undefined && capo !== null) {
    if (Array.isArray(capo)) return normalizeCaposInput(capo);
    const n = Number(capo);
    if (!Number.isFinite(n)) throw new Error('capo must be an integer (0..14)');
    const c = Math.max(0, Math.min(14, Math.round(n)));
    return [c, c, c, c, c, c];
  }
  return undefined;
}

function resolveRootDir(rawRoot) {
  const abs = path.resolve(rawRoot || process.cwd());
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function isPathWithinRoot(candidatePath, rootReal) {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal;
  const normCand = process.platform === 'win32' ? candidatePath.toLowerCase() : candidatePath;
  const rel = path.relative(normRoot, normCand);
  if (rel === '') return true;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !rel.startsWith('../') && !path.isAbsolute(rel);
}

function resolveRealWithExistingAncestor(absPath) {
  // Check if the path itself exists or is a symlink (even broken)
  let hasLstat = false;
  try {
    fs.lstatSync(absPath);
    hasLstat = true;
  } catch {
    hasLstat = false;
  }
  if (hasLstat) {
    // Resolves symlinks; throws on broken symlinks so dangling-symlink writes are rejected
    return fs.realpathSync(absPath);
  }

  // Walk up to nearest existing ancestor directory and resolve symlinks on it
  const tail = [];
  let cur = absPath;
  while (true) {
    const parent = path.dirname(cur);
    if (parent === cur) {
      return absPath;
    }
    tail.unshift(path.basename(cur));
    cur = parent;
    if (fs.existsSync(cur)) {
      const realAncestor = fs.realpathSync(cur);
      return path.join(realAncestor, ...tail);
    }
  }
}

function hasAllowedExtension(filePath, allowedExts) {
  const base = path.basename(filePath).toLowerCase();
  if (!base || base.startsWith('.')) return false;
  return allowedExts.some((ext) => base.endsWith(ext) && base.length > ext.length);
}

function resolveSafePath(rawPath, { rootDir, allowAnyPath, mode = 'read', allowedExts = null, label = 'path' } = {}) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error(`${label} must be a non-empty file path string.`);
  }
  if (rawPath.includes('\0')) {
    throw new Error(`${label} contains invalid NUL byte.`);
  }

  const trimmed = rawPath.trim();
  const baseDir = rootDir || process.cwd();
  const resolved = path.resolve(baseDir, trimmed);

  if (!allowAnyPath && rootDir) {
    if (!isPathWithinRoot(resolved, rootDir)) {
      throw new Error(`Refused to ${mode} ${label} outside workspace root "${rootDir}": ${resolved}`);
    }
    let realTarget;
    try {
      realTarget = resolveRealWithExistingAncestor(resolved);
    } catch (err) {
      throw new Error(`Refused to ${mode} ${label}: failed to resolve path safely (${err?.message || err})`);
    }
    if (!isPathWithinRoot(realTarget, rootDir)) {
      throw new Error(`Refused to ${mode} ${label} escaping workspace root "${rootDir}" via symlink: ${resolved}`);
    }
  }

  if (mode === 'write') {
    const requiredExts = allowedExts || WRITE_EXT_WHITELIST;
    if (!hasAllowedExtension(resolved, WRITE_EXT_WHITELIST) || !hasAllowedExtension(resolved, requiredExts)) {
      throw new Error(
        `Refused to write ${label}: disallowed file extension "${path.basename(resolved)}". Allowed: ${requiredExts.join(', ')}`
      );
    }
  }

  return resolved;
}

function validateSchemaValue(val, schema, fieldPath) {
  if (!schema || typeof schema !== 'object') return null;

  if (Array.isArray(schema.oneOf)) {
    for (const branch of schema.oneOf) {
      if (validateSchemaValue(val, branch, fieldPath) === null) {
        return null;
      }
    }
    return `Invalid ${fieldPath}: does not match any allowed schema type.`;
  }

  if (Array.isArray(schema.enum)) {
    if (!schema.enum.includes(val)) {
      return `Invalid ${fieldPath}: expected one of [${schema.enum.join(', ')}], got ${JSON.stringify(val)}.`;
    }
  }

  if (schema.type === 'string') {
    if (typeof val !== 'string') return `Invalid ${fieldPath}: expected string.`;
    if (val.includes('\0')) return `Invalid ${fieldPath}: string contains NUL byte.`;
    return null;
  }

  if (schema.type === 'boolean') {
    if (typeof val !== 'boolean') return `Invalid ${fieldPath}: expected boolean.`;
    return null;
  }

  if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return `Invalid ${fieldPath}: expected finite ${schema.type}.`;
    }
    if (schema.type === 'integer' && !Number.isInteger(val)) {
      return `Invalid ${fieldPath}: expected integer, got ${val}.`;
    }
    if (schema.minimum !== undefined && val < schema.minimum) {
      return `Invalid ${fieldPath}: ${val} is below minimum ${schema.minimum}.`;
    }
    if (schema.maximum !== undefined && val > schema.maximum) {
      return `Invalid ${fieldPath}: ${val} exceeds maximum ${schema.maximum}.`;
    }
    return null;
  }

  if (schema.type === 'array') {
    if (!Array.isArray(val)) return `Invalid ${fieldPath}: expected array.`;
    if (schema.minItems !== undefined && val.length < schema.minItems) {
      return `Invalid ${fieldPath}: array must contain at least ${schema.minItems} item(s).`;
    }
    if (schema.maxItems !== undefined && val.length > schema.maxItems) {
      return `Invalid ${fieldPath}: array exceeds maximum length ${schema.maxItems}.`;
    }
    if (schema.items) {
      for (let i = 0; i < val.length; i++) {
        const err = validateSchemaValue(val[i], schema.items, `${fieldPath}[${i}]`);
        if (err) return err;
      }
    }
    return null;
  }

  if (schema.type === 'object') {
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      return `Invalid ${fieldPath}: expected object.`;
    }
    const keys = Object.getOwnPropertyNames(val);
    for (const k of keys) {
      if (FORBIDDEN_KEYS.has(k)) {
        return `Invalid ${fieldPath}: forbidden property "${k}".`;
      }
    }
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (!Object.hasOwn(val, reqKey) || val[reqKey] === undefined) {
          return `Missing required argument "${reqKey}".`;
        }
      }
    }
    const props = schema.properties || {};
    if (schema.additionalProperties === false) {
      for (const k of keys) {
        if (!Object.hasOwn(props, k)) {
          return `Unknown argument "${k}".`;
        }
      }
    }
    for (const [k, propSchema] of Object.entries(props)) {
      if (!Object.hasOwn(val, k) || val[k] === undefined) continue;
      const err = validateSchemaValue(val[k], propSchema, fieldPath ? `${fieldPath}.${k}` : k);
      if (err) return err;
    }
    return null;
  }

  return null;
}

function validateToolArgs(toolDef, rawArgs) {
  if (rawArgs !== undefined && rawArgs !== null) {
    if (typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      return 'Tool arguments must be a JSON object.';
    }
  }
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const err = validateSchemaValue(args, toolDef.inputSchema, '');
  if (err) return err;

  if (typeof args.sessionId === 'string' && args.sessionId.length > 128) {
    return 'Invalid sessionId: length exceeds 128 characters.';
  }
  if (args.fromBar !== undefined && args.toBar !== undefined && args.toBar < args.fromBar) {
    return `Invalid bar range: toBar (${args.toBar}) must be >= fromBar (${args.fromBar}).`;
  }
  if (args.minMidi !== undefined && args.maxMidi !== undefined && args.maxMidi < args.minMidi) {
    return `Invalid MIDI range: maxMidi (${args.maxMidi}) must be >= minMidi (${args.minMidi}).`;
  }
  if (Array.isArray(args.ops) && args.ops.length > 2000) {
    return `Too many patch operations: ${args.ops.length} exceeds limit of 2000.`;
  }
  if (Array.isArray(args.beats) && args.beats.length > 4096) {
    return `Too many beats: ${args.beats.length} exceeds limit of 4096.`;
  }
  if (Array.isArray(args.pitchEvents) && args.pitchEvents.length > 50000) {
    return `Too many pitchEvents: ${args.pitchEvents.length} exceeds limit of 50000.`;
  }
  return null;
}

function parseServerCliArgs(argv) {
  let rootDir;
  let allowAnyPath = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--allow-any-path') {
      allowAnyPath = true;
    } else if (arg === '--root') {
      if (i + 1 >= argv.length) {
        throw new Error('Option --root requires a directory path');
      }
      rootDir = argv[++i];
    } else if (arg.startsWith('--root=')) {
      rootDir = arg.slice('--root='.length);
      if (!rootDir) throw new Error('Option --root requires a directory path');
    } else {
      throw new Error(`Unknown MCP server option: ${arg}`);
    }
  }
  return { rootDir, allowAnyPath };
}

function atomicWriteBytes(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (_) {
      // ignore cleanup error
    }
    throw err;
  }
}

function atomicWriteUtf8(filePath, text) {
  atomicWriteBytes(filePath, Buffer.from(String(text), 'utf8'));
}

function resolveDeps(injected = {}) {
  const cache = {};

  function loadModule(key, loader) {
    if (injected && injected[key]) return injected[key];
    if (!cache[key]) {
      cache[key] = loader();
    }
    return cache[key];
  }

  function getFn(key, loader, fnName, moduleLabel) {
    if (injected && typeof injected[fnName] === 'function') {
      return injected[fnName];
    }
    const mod = loadModule(key, loader);
    if (!mod || typeof mod[fnName] !== 'function') {
      throw new Error(`Missing required export "${fnName}" from ${moduleLabel}`);
    }
    return mod[fnName];
  }

  const loadRuntime = () => require('../ai/runtime.js');
  const loadScorePatch = () => require('../ai/score-patch.js');
  const loadFretboardSolver = () => require('../ai/fretboard-solver.js');
  const loadRenderOffline = () => require('../ai/render-offline.js');
  const loadAudioDiff = () => require('../ai/audio-diff.js');

  return {
    loadGenmuCore: (...a) => getFn('runtime', loadRuntime, 'loadGenmuCore', '../ai/runtime.js')(...a),
    loadScoreFile: (...a) => getFn('runtime', loadRuntime, 'loadScoreFile', '../ai/runtime.js')(...a),
    saveScoreFile: (...a) => getFn('runtime', loadRuntime, 'saveScoreFile', '../ai/runtime.js')(...a),
    createBlankScore: (...a) => getFn('runtime', loadRuntime, 'createBlankScore', '../ai/runtime.js')(...a),

    getScoreOverview: (...a) => getFn('scorePatch', loadScorePatch, 'getScoreOverview', '../ai/score-patch.js')(...a),
    readBars: (...a) => getFn('scorePatch', loadScorePatch, 'readBars', '../ai/score-patch.js')(...a),
    patchBars: (...a) => getFn('scorePatch', loadScorePatch, 'patchBars', '../ai/score-patch.js')(...a),

    validateFingering: (...a) =>
      getFn('fretboardSolver', loadFretboardSolver, 'validateFingering', '../ai/fretboard-solver.js')(...a),
    inferTuningAndCapo: (...a) =>
      getFn('fretboardSolver', loadFretboardSolver, 'inferTuningAndCapo', '../ai/fretboard-solver.js')(...a),
    optimizeFingering: (...a) =>
      getFn('fretboardSolver', loadFretboardSolver, 'optimizeFingering', '../ai/fretboard-solver.js')(...a),

    readWav: (...a) => getFn('renderOffline', loadRenderOffline, 'readWav', '../ai/render-offline.js')(...a),
    writeWav: (...a) => getFn('renderOffline', loadRenderOffline, 'writeWav', '../ai/render-offline.js')(...a),
    createRenderer: (...a) =>
      getFn('renderOffline', loadRenderOffline, 'createRenderer', '../ai/render-offline.js')(...a),

    analyzeReferenceAudio: (...a) =>
      getFn('audioDiff', loadAudioDiff, 'analyzeReferenceAudio', '../ai/audio-diff.js')(...a),
    diffAudio: (...a) => getFn('audioDiff', loadAudioDiff, 'diffAudio', '../ai/audio-diff.js')(...a),
  };
}

const TOOL_DEFINITIONS = Object.freeze([
  {
    name: 'genmu_open_score',
    description:
      'Open an existing score (.genmu.json, .gp/.gp3-.gp8/.gpx, .musicxml/.xml) or create a blank Genmu score in an in-memory session and return its overview.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
          description: 'Path to score file (.genmu.json, .gp*, .musicxml, .xml). Required unless createBlank is true.',
        },
        createBlank: {
          type: 'boolean',
          description: 'Set true to initialize a new blank score instead of reading filePath.',
        },
        title: { type: 'string', description: 'Title for blank score.' },
        bpm: { type: 'number', minimum: 20, maximum: 320, description: 'Tempo in BPM for blank score.' },
        tuning: {
          oneOf: [
            {
              type: 'array',
              items: { type: 'integer', minimum: 24, maximum: 96 },
              minItems: 6,
              maxItems: 6,
            },
            { type: 'string' },
          ],
          description: '6-MIDI tuning array [str1..str6] or preset name (e.g. "Standard", "DADGAD", "CGDGAD").',
        },
        capo: { type: 'integer', minimum: 0, maximum: 14, description: 'Uniform capo fret (0..14).' },
        capos: {
          type: 'array',
          items: { type: 'integer', minimum: 0, maximum: 14 },
          minItems: 6,
          maxItems: 6,
          description: 'Per-string partial/spider capo array [str1..str6].',
        },
        bars: { type: 'integer', minimum: 1, maximum: 999, description: 'Initial bar count for blank score.' },
        timeSig: {
          type: 'array',
          items: { type: 'integer', minimum: 1, maximum: 32 },
          minItems: 2,
          maxItems: 2,
          description: 'Time signature tuple [numerator, denominator], e.g. [4, 4].',
        },
        sessionId: {
          type: 'string',
          description: 'Session identifier (defaults to "default").',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_get_overview',
    description:
      'Return a compact structural overview of a score (tracks, tuning, capo, sections, bar count, meter issues, per-bar summary).',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID (defaults to "default").' },
        filePath: { type: 'string', description: 'Optional path to inspect directly from disk.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_read_bars',
    description:
      'Read structured 1-indexed bars [fromBar, toBar] including beats, string/fret notes with sounding MIDI & note names, techniques, percussion hits, optional layer projection (all|score|performance), and optional resolved sustain timings.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID (defaults to "default").' },
        filePath: { type: 'string', description: 'Optional score file path to read directly.' },
        fromBar: { type: 'integer', minimum: 1, description: '1-indexed start bar (default 1).' },
        toBar: { type: 'integer', minimum: 1, description: '1-indexed inclusive end bar.' },
        trackIndex: { type: 'integer', minimum: 0, description: '0-indexed track index (defaults to active track).' },
        layer: {
          type: 'string',
          enum: ['all', 'score', 'performance'],
          description: 'Projection layer: "all" (default), "score" (pure human notation), or "performance" (acoustics + micro-voicing overrides).',
        },
        sustain: {
          type: 'boolean',
          description: 'If true, run timing + performanceNotes to attach onsetSec, notatedEndSec, actualEndSec, sustainSec, and dampReason per note.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_patch_bars',
    description:
      'Atomically apply an array of score patch operations (set_note, delete_note, set_beat, clear_beat, set_technique, set_hit, set_bar_meta, insert_bar, delete_bar, set_tuning, set_track, setAcoustics, resetPerformance) with transactional rollback on error.',
    inputSchema: {
      type: 'object',
      required: ['ops'],
      properties: {
        sessionId: { type: 'string', description: 'Active session ID (defaults to "default").' },
        filePath: { type: 'string', description: 'Optional score file path (also used as save target when save=true).' },
        ops: {
          type: 'array',
          minItems: 1,
          description: 'Ordered list of atomic patch operations (1-indexed bars; ticks or 1-indexed beats).',
          items: {
            type: 'object',
            required: ['op'],
            properties: {
              op: {
                type: 'string',
                enum: [
                  'set_note',
                  'delete_note',
                  'set_beat',
                  'clear_beat',
                  'set_technique',
                  'set_hit',
                  'set_bar_meta',
                  'insert_bar',
                  'delete_bar',
                  'set_tuning',
                  'set_track',
                  'setAcoustics',
                  'set_acoustics',
                  'resetPerformance',
                  'reset_performance',
                ],
              },
            },
            additionalProperties: true,
          },
        },
        trackIndex: { type: 'integer', minimum: 0, description: '0-indexed target track.' },
        save: { type: 'boolean', description: 'If true, atomically save patched score to filePath.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_validate_fingering',
    description:
      'Validate physical playability of a score segment: left-hand fret span (including spider capo offsets), finger count, fret bounds, technique combinations, same-string sustain clipping, and bar meter.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID (defaults to "default").' },
        filePath: { type: 'string', description: 'Optional score file path.' },
        fromBar: { type: 'integer', minimum: 1, description: '1-indexed start bar (default 1).' },
        toBar: { type: 'integer', minimum: 1, description: '1-indexed inclusive end bar.' },
        trackIndex: { type: 'integer', minimum: 0, description: '0-indexed track index.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_infer_tuning_capo',
    description:
      'Infer top-K candidate guitar tunings and uniform/spider capos from an active score, score file, reference WAV file, or explicit pitchEvents array.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID (defaults to "default").' },
        filePath: {
          type: 'string',
          description: 'Optional score file path OR reference .wav path (auto-analyzed for pitchEvents).',
        },
        pitchEvents: {
          type: 'array',
          description: 'Optional array of pitch events [{ midi, timeSec?, durationSec?, velocity? }].',
          items: {
            type: 'object',
            required: ['midi'],
            properties: {
              midi: { type: 'number' },
              timeSec: { type: 'number' },
              durationSec: { type: 'number' },
              velocity: { type: 'number' },
            },
            additionalProperties: true,
          },
        },
        allowSpiderCapo: {
          type: 'boolean',
          description: 'Evaluate built-in partial/spider capo presets in addition to uniform capos (default true).',
        },
        topK: { type: 'integer', minimum: 1, maximum: 50, description: 'Number of top candidates to return (default 5).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_optimize_fingering',
    description:
      'Run Viterbi dynamic programming fretboard solver to map pitch-only beats [{ tick, notes: [{ midi, len?, voice? }] }] to optimal playable 6-string { s, f } fingerings with alternative positions.',
    inputSchema: {
      type: 'object',
      required: ['beats'],
      properties: {
        beats: {
          type: 'array',
          description: 'Pitch-only beats [{ tick, notes: [{ midi, len?, voice? }] }].',
          items: {
            type: 'object',
            required: ['notes'],
            properties: {
              tick: { type: 'number' },
              notes: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['midi'],
                  properties: {
                    midi: { type: 'number' },
                    len: { type: 'number' },
                    voice: { type: 'string' },
                  },
                  additionalProperties: true,
                },
              },
            },
            additionalProperties: true,
          },
        },
        tuning: {
          oneOf: [
            {
              type: 'array',
              items: { type: 'integer', minimum: 24, maximum: 96 },
              minItems: 6,
              maxItems: 6,
            },
            { type: 'string' },
          ],
          description: '6-MIDI tuning array or preset name (default Standard [64,59,55,50,45,40]).',
        },
        capo: {
          type: 'integer',
          minimum: 0,
          maximum: 14,
          description: 'Optional uniform capo fret shorthand (0..14) when capos is not provided.',
        },
        capos: {
          type: 'array',
          items: { type: 'integer', minimum: 0, maximum: 14 },
          minItems: 6,
          maxItems: 6,
          description: 'Per-string capo offsets [str1..str6] (default [0,0,0,0,0,0]).',
        },
        capoChanges: {
          type: 'array',
          maxItems: 64,
          description: 'Optional mid-passage per-tick capo changes [[tick, capoOrCapos], ...] applied at beat.tick >= tick.',
          items: {
            type: 'array',
            minItems: 2,
            maxItems: 2,
          },
        },
        maxSpan: { type: 'integer', minimum: 1, maximum: 12, description: 'Maximum left-hand fret span (default 5).' },
        preferOpenStrings: { type: 'boolean', description: 'Reward open strings when scoring fingerings (default true).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_analyze_reference_audio',
    description:
      'Analyze a reference acoustic guitar WAV recording in pure Node.js DSP: estimates BPM, beats, onsets, polyphonic semitone pitchEvents, and percussion candidates (PM palm kicks & body slaps).',
    inputSchema: {
      type: 'object',
      required: ['wavPath'],
      properties: {
        wavPath: { type: 'string', description: 'Path to reference .wav file.' },
        bpmHint: { type: 'number', minimum: 30, maximum: 300, description: 'Optional tempo hint in BPM.' },
        minMidi: { type: 'integer', minimum: 24, maximum: 108, description: 'Lowest MIDI note to track (default 36).' },
        maxMidi: { type: 'integer', minimum: 24, maximum: 108, description: 'Highest MIDI note to track (default 96).' },
        hopMs: { type: 'number', minimum: 5, maximum: 100, description: 'STFT hop size in milliseconds (default 20).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_render_segment',
    description:
      'Render bars [fromBar, toBar] of the active score through Genmu wood228 offline acoustic engine using a warm persistent renderer, optionally writing a stereo 48 kHz WAV file.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID (defaults to "default").' },
        filePath: { type: 'string', description: 'Optional score file path.' },
        fromBar: { type: 'integer', minimum: 1, description: '1-indexed start bar (default 1).' },
        toBar: { type: 'integer', minimum: 1, description: '1-indexed inclusive end bar.' },
        trackIndex: { type: 'integer', minimum: 0, description: 'Optional 0-indexed single track to render.' },
        outWavPath: { type: 'string', description: 'Optional output .wav path to write on disk.' },
        padTailSec: { type: 'number', minimum: 0, maximum: 10, description: 'Extra decay tail in seconds (default 0.55).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_diff_audio',
    description:
      'Compare a reference WAV against either synthWavPath OR an automatically rendered [fromBar, toBar] segment of the active score via wood228 in a single closed-loop call. Returns pitchF1, onsetF1, spectralCosine, overallScore, missingPitches, extraPitches, techniqueHints, perBar, and prioritized nextActions.',
    inputSchema: {
      type: 'object',
      required: ['refWavPath'],
      properties: {
        refWavPath: { type: 'string', description: 'Path to reference acoustic guitar .wav file.' },
        synthWavPath: {
          type: 'string',
          description: 'Optional pre-rendered synth .wav path. If omitted, automatically renders [fromBar, toBar] of the active score via wood228.',
        },
        sessionId: { type: 'string', description: 'Active session ID (defaults to "default").' },
        filePath: { type: 'string', description: 'Optional score file path to load/render when synthWavPath is omitted or for bar mapping.' },
        fromBar: { type: 'integer', minimum: 1, description: '1-indexed start bar (default 1).' },
        toBar: { type: 'integer', minimum: 1, description: '1-indexed inclusive end bar.' },
        trackIndex: { type: 'integer', minimum: 0, description: 'Optional 0-indexed track to render.' },
        autoAlign: { type: 'boolean', description: 'Auto-align time offset via onset cross-correlation (default true).' },
        maxLagMs: { type: 'number', minimum: 0, maximum: 5000, description: 'Maximum alignment lag in ms (default 450).' },
        bpm: { type: 'number', minimum: 20, maximum: 320, description: 'Optional BPM override for bar segmentation.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'genmu_export_score',
    description: 'Export the active score (or score at filePath) to .genmu.json, W3C MusicXML 4.0 (.musicxml), or Guitar Pro 7/8 (.gp, with lossy feature-downgrade warnings).',
    inputSchema: {
      type: 'object',
      required: ['outPath', 'format'],
      properties: {
        sessionId: { type: 'string', description: 'Active session ID (defaults to "default").' },
        filePath: { type: 'string', description: 'Optional source score file path.' },
        outPath: { type: 'string', description: 'Destination output file path.' },
        format: {
          type: 'string',
          enum: ['genmu.json', 'musicxml', 'gp'],
          description: 'Export format: "genmu.json", "musicxml", or "gp" (Guitar Pro 7/8).',
        },
      },
      additionalProperties: false,
    },
  },
]);

const TOOL_MAP = new Map(TOOL_DEFINITIONS.map((t) => [t.name, t]));

/**
 * Dual-mode JSON-RPC 2.0 stream frame parser with strict MAX_FRAME_BYTES protection.
 * Handles:
 *  - Newline-delimited JSON-RPC 2.0 (MCP stdio standard)
 *  - Content-Length framed JSON-RPC 2.0 (LSP / legacy MCP clients), byte-accurate for UTF-8
 *  - Partial reads across arbitrary chunk boundaries & coalesced multi-message chunks
 *  - Oversized frame rejection (emits error with rpcCode = -32600 without OOM buffering)
 */
function createFrameParser(onMessage, onParseError, opts = {}) {
  const maxFrameBytes =
    Number.isInteger(opts.maxFrameBytes) && opts.maxFrameBytes > 0
      ? opts.maxFrameBytes
      : MAX_FRAME_BYTES;
  let buf = Buffer.alloc(0);
  let droppingOversizedLine = false;

  function emitOversized(msg) {
    if (!onParseError) return;
    const err = new Error(msg);
    err.rpcCode = -32600;
    onParseError(err, '');
  }

  function stripLeadingEmptyLines() {
    let i = 0;
    while (i < buf.length && (buf[i] === 0x0d || buf[i] === 0x0a)) {
      i++;
    }
    if (i > 0) buf = buf.subarray(i);
  }

  function looksLikeHeaderBlock(b) {
    const prefix = b.subarray(0, Math.min(b.length, 32)).toString('ascii').toLowerCase();
    if (/^content-(length|type)\s*:/.test(prefix)) return true;
    // Partial header prefix split across chunks before the first newline
    if (
      b.indexOf(0x0a) === -1 &&
      prefix.length > 0 &&
      prefix.length < 16 &&
      ('content-length:'.startsWith(prefix) || 'content-type:'.startsWith(prefix))
    ) {
      return 'incomplete';
    }
    return false;
  }

  function findHeaderSeparator(b) {
    const crlf = b.indexOf('\r\n\r\n');
    const lf = b.indexOf('\n\n');
    if (crlf !== -1 && (lf === -1 || crlf < lf)) {
      return { index: crlf, sepLen: 4 };
    }
    if (lf !== -1) {
      return { index: lf, sepLen: 2 };
    }
    return null;
  }

  function dispatchJsonText(text) {
    const trimmed = text.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      if (onParseError) onParseError(err, trimmed);
      return;
    }
    onMessage(parsed);
  }

  function drain(eof = false) {
    while (buf.length > 0) {
      stripLeadingEmptyLines();
      if (buf.length === 0) break;

      const headerState = looksLikeHeaderBlock(buf);
      if (headerState === 'incomplete') {
        if (eof) {
          const rest = buf.toString('utf8');
          buf = Buffer.alloc(0);
          dispatchJsonText(rest);
        }
        break;
      }

      if (headerState === true) {
        const sep = findHeaderSeparator(buf);
        if (!sep) {
          if (buf.length > MAX_HEADER_BYTES) {
            buf = Buffer.alloc(0);
            emitOversized(`Header block exceeds ${MAX_HEADER_BYTES} bytes limit`);
            break;
          }
          if (eof) {
            const rest = buf.toString('utf8');
            buf = Buffer.alloc(0);
            if (onParseError) onParseError(new Error('Truncated Content-Length header at EOF'), rest);
          }
          break;
        }
        if (sep.index > MAX_HEADER_BYTES) {
          buf = buf.subarray(sep.index + sep.sepLen);
          emitOversized(`Header block exceeds ${MAX_HEADER_BYTES} bytes limit`);
          continue;
        }
        const headerText = buf.subarray(0, sep.index).toString('ascii');
        const match = headerText.match(/content-length\s*:\s*(\d+)/i);
        if (!match) {
          buf = buf.subarray(sep.index + sep.sepLen);
          if (onParseError) onParseError(new Error('Missing Content-Length header'), headerText);
          continue;
        }
        const bodyLen = Number.parseInt(match[1], 10);
        const bodyStart = sep.index + sep.sepLen;
        if (!Number.isSafeInteger(bodyLen) || bodyLen < 0 || bodyLen > maxFrameBytes) {
          const skipEnd = Math.min(buf.length, bodyStart + (Number.isSafeInteger(bodyLen) && bodyLen > 0 ? bodyLen : buf.length));
          buf = skipEnd < buf.length ? buf.subarray(skipEnd) : Buffer.alloc(0);
          emitOversized(`Content-Length ${bodyLen} exceeds MAX_FRAME_BYTES (${maxFrameBytes})`);
          continue;
        }
        if (buf.length < bodyStart + bodyLen) {
          if (eof) {
            const rest = buf.subarray(bodyStart).toString('utf8');
            buf = Buffer.alloc(0);
            if (onParseError) onParseError(new Error('Truncated Content-Length body at EOF'), rest);
          }
          break;
        }
        const bodyText = buf.subarray(bodyStart, bodyStart + bodyLen).toString('utf8');
        buf = buf.subarray(bodyStart + bodyLen);
        dispatchJsonText(bodyText);
        continue;
      }

      // Standard newline-delimited JSON-RPC 2.0
      const nlIdx = buf.indexOf(0x0a);
      if (nlIdx === -1) {
        if (buf.length > maxFrameBytes) {
          buf = Buffer.alloc(0);
          droppingOversizedLine = true;
          emitOversized(`JSON-RPC frame exceeds MAX_FRAME_BYTES (${maxFrameBytes})`);
          break;
        }
        if (eof) {
          const rest = buf.toString('utf8');
          buf = Buffer.alloc(0);
          dispatchJsonText(rest);
        }
        break;
      }
      if (nlIdx > maxFrameBytes) {
        buf = buf.subarray(nlIdx + 1);
        emitOversized(`JSON-RPC frame (${nlIdx} bytes) exceeds MAX_FRAME_BYTES (${maxFrameBytes})`);
        continue;
      }
      const lineText = buf.subarray(0, nlIdx).toString('utf8').replace(/\r$/, '');
      buf = buf.subarray(nlIdx + 1);
      dispatchJsonText(lineText);
    }
  }

  return {
    push(chunk) {
      if (!chunk || chunk.length === 0) return;
      let piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');

      while (piece.length > 0) {
        if (droppingOversizedLine) {
          const nl = piece.indexOf(0x0a);
          if (nl === -1) return;
          droppingOversizedLine = false;
          piece = piece.subarray(nl + 1);
          if (piece.length === 0) return;
        }

        // Guard against unbounded single-chunk / streaming line growth before concatenating
        if (buf.length + piece.length > maxFrameBytes && looksLikeHeaderBlock(buf.length ? buf : piece) === false) {
          const nlInPiece = piece.indexOf(0x0a);
          if (nlInPiece === -1) {
            buf = Buffer.alloc(0);
            droppingOversizedLine = true;
            emitOversized(`JSON-RPC frame exceeds MAX_FRAME_BYTES (${maxFrameBytes})`);
            return;
          }
          if (buf.length + nlInPiece > maxFrameBytes) {
            buf = Buffer.alloc(0);
            emitOversized(`JSON-RPC frame exceeds MAX_FRAME_BYTES (${maxFrameBytes})`);
            piece = piece.subarray(nlInPiece + 1);
            continue;
          }
        }

        buf = buf.length === 0 ? piece : Buffer.concat([buf, piece]);
        piece = Buffer.alloc(0);
        drain(false);
      }
    },
    end() {
      droppingOversizedLine = false;
      drain(true);
    },
  };
}

function makeToolSuccess(payload) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function makeToolError(message, extra = {}) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({ ok: false, error: String(message || 'Unknown error'), ...extra }, null, 2),
      },
    ],
    isError: true,
  };
}

function stripPcmBuffers(renderRes) {
  if (!renderRes || typeof renderRes !== 'object') return {};
  return {
    wavPath: renderRes.wavPath || null,
    sampleRate: renderRes.sampleRate ?? 48000,
    durationSec: renderRes.durationSec ?? null,
    startSec: renderRes.startSec ?? null,
    endSec: renderRes.endSec ?? null,
    eventCount: renderRes.eventCount ?? null,
  };
}

function createMcpServer(opts = {}) {
  const deps = resolveDeps(opts.deps || {});
  const rendererOptions = opts.rendererOptions || {};
  const allowAnyPath = Boolean(opts.allowAnyPath);
  const rootDir = allowAnyPath
    ? null
    : resolveRootDir(opts.rootDir || process.env.GENMU_MCP_ROOT || process.cwd());
  const logger =
    typeof opts.logger === 'function'
      ? opts.logger
      : (msg) => {
          process.stderr.write(`[genmu-mcp] ${msg}\n`);
        };

  const sessions = new Map();
  let rendererPromise = null;
  let renderChain = Promise.resolve();
  let closed = false;

  function checkPath(rawPath, { mode = 'read', allowedExts = null, label = 'path' } = {}) {
    return resolveSafePath(rawPath, { rootDir, allowAnyPath, mode, allowedExts, label });
  }

  function getSession(sessionId) {
    if (!sessions.has(sessionId)) return undefined;
    const entry = sessions.get(sessionId);
    // Refresh LRU recency
    sessions.delete(sessionId);
    sessions.set(sessionId, entry);
    return entry;
  }

  function setSession(sessionId, entry) {
    if (sessions.has(sessionId)) {
      sessions.delete(sessionId);
    }
    sessions.set(sessionId, entry);
    while (sessions.size > MAX_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      sessions.delete(oldestKey);
    }
  }

  function getSessionId(args) {
    return typeof args?.sessionId === 'string' && args.sessionId.trim()
      ? args.sessionId.trim()
      : DEFAULT_SESSION_ID;
  }

  async function resolveScore(args, { storeInSession = false, required = true } = {}) {
    const sessionId = getSessionId(args);
    if (typeof args?.filePath === 'string' && args.filePath.trim()) {
      const resolvedPath = checkPath(args.filePath, { mode: 'read', label: 'filePath' });
      const project = await deps.loadScoreFile(resolvedPath);
      const entry = { project, filePath: resolvedPath, dirty: false };
      if (storeInSession) {
        setSession(sessionId, entry);
      }
      return { sessionId, ...entry, ephemeral: !storeInSession };
    }

    const existing = getSession(sessionId);
    if (existing) {
      return { sessionId, ...existing, ephemeral: false };
    }

    if (!required) {
      return { sessionId, project: null, filePath: null, dirty: false, ephemeral: true };
    }

    throw new Error(
      `No active score in session "${sessionId}". Call genmu_open_score first or supply filePath.`
    );
  }

  async function getWarmRenderer() {
    if (closed) {
      throw new Error('MCP server is closing; renderer is unavailable');
    }
    if (!rendererPromise) {
      rendererPromise = Promise.resolve()
        .then(() => deps.createRenderer(rendererOptions))
        .catch((err) => {
          rendererPromise = null;
          throw err;
        });
    }
    return rendererPromise;
  }

  function enqueueRender(fn) {
    const next = renderChain.then(fn, fn);
    renderChain = next.catch(() => {});
    return next;
  }

  async function close() {
    if (closed) return;
    closed = true;
    const pending = rendererPromise;
    rendererPromise = null;
    if (pending) {
      try {
        const r = await pending;
        if (r && typeof r.close === 'function') {
          await r.close();
        }
      } catch (err) {
        logger(`renderer close warning: ${err?.message || err}`);
      }
    }
  }

  async function callTool(name, rawArgs) {
    const toolDef = TOOL_MAP.get(name);
    if (!toolDef) {
      throw new Error(`Unknown tool: ${name}`);
    }
    const validationErr = validateToolArgs(toolDef, rawArgs);
    if (validationErr) {
      return makeToolError(validationErr, { tool: name });
    }
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};

    try {
      return await executeTool(name, args);
    } catch (err) {
      logger(`tool ${name} error: ${err?.message || err}`);
      return makeToolError(err?.message || String(err), { tool: name });
    }
  }

  async function executeTool(name, args) {
    switch (name) {
      case 'genmu_open_score': {
        const sessionId = getSessionId(args);
        const hasFile = typeof args.filePath === 'string' && args.filePath.trim().length > 0;
        const createBlank = Boolean(args.createBlank);

        if (!hasFile && !createBlank) {
          return makeToolError('Specify either filePath or createBlank: true.', { tool: name });
        }

        let project;
        let boundPath = null;
        let dirty = false;

        if (createBlank) {
          const tuning = resolveTuningInput(args.tuning);
          const capos = args.capos !== undefined ? normalizeCaposInput(args.capos) : undefined;
          project = await deps.createBlankScore({
            title: args.title,
            bpm: args.bpm,
            tuning,
            capo: args.capo,
            capos,
            bars: args.bars,
            timeSig: args.timeSig,
          });
          if (hasFile) {
            boundPath = checkPath(args.filePath, {
              mode: 'write',
              allowedExts: SCORE_WRITE_EXTS,
              label: 'filePath',
            });
          }
          dirty = true;
        } else {
          boundPath = checkPath(args.filePath, { mode: 'read', label: 'filePath' });
          project = await deps.loadScoreFile(boundPath);
          dirty = false;
        }

        setSession(sessionId, { project, filePath: boundPath, dirty });
        const overview = await deps.getScoreOverview(project);
        return makeToolSuccess({
          ok: true,
          sessionId,
          filePath: boundPath,
          dirty,
          overview,
        });
      }

      case 'genmu_get_overview': {
        const target = await resolveScore(args, { storeInSession: false, required: true });
        const overview = await deps.getScoreOverview(target.project);
        return makeToolSuccess({
          ok: true,
          sessionId: target.sessionId,
          filePath: target.filePath,
          dirty: target.dirty,
          overview,
        });
      }

      case 'genmu_read_bars': {
        const target = await resolveScore(args, { storeInSession: false, required: true });
        const res = await deps.readBars(target.project, {
          fromBar: args.fromBar,
          toBar: args.toBar,
          trackIndex: args.trackIndex,
          ...(args.layer !== undefined ? { layer: args.layer } : {}),
          ...(args.sustain !== undefined ? { sustain: Boolean(args.sustain) } : {}),
        });
        return makeToolSuccess({
          ok: true,
          sessionId: target.sessionId,
          filePath: target.filePath,
          ...res,
        });
      }

      case 'genmu_patch_bars': {
        if (!Array.isArray(args.ops) || args.ops.length === 0) {
          return makeToolError('ops must be a non-empty array of patch operations.', { tool: name });
        }
        const sessionId = getSessionId(args);
        const hasFile = typeof args.filePath === 'string' && args.filePath.trim().length > 0;
        const target = await resolveScore(args, { storeInSession: false, required: true });
        const boundPath = hasFile
          ? checkPath(args.filePath, { mode: 'read', label: 'filePath' })
          : target.filePath;

        if (args.save && !boundPath) {
          return makeToolError(
            'save=true requires a bound filePath (open a score from disk, pass filePath, or use genmu_export_score).',
            { tool: name, sessionId }
          );
        }

        let savePath = boundPath;
        if (args.save) {
          savePath = checkPath(boundPath, {
            mode: 'write',
            allowedExts: SCORE_WRITE_EXTS,
            label: 'filePath',
          });
        }

        const patchRes = await deps.patchBars(target.project, args.ops, {
          trackIndex: args.trackIndex,
        });

        if (!patchRes || !patchRes.ok) {
          return makeToolError('Patch failed validation; score was not modified.', {
            tool: name,
            sessionId,
            errors: patchRes?.errors || ['Unknown patch error'],
          });
        }

        const nextProject = patchRes.project || target.project;
        let dirty = true;
        let saved = false;

        if (args.save) {
          await deps.saveScoreFile(nextProject, savePath);
          dirty = false;
          saved = true;
        }

        setSession(sessionId, { project: nextProject, filePath: savePath, dirty });

        return makeToolSuccess({
          ok: true,
          sessionId,
          applied: patchRes.applied ?? args.ops.length,
          saved,
          filePath: savePath,
          dirty,
          meterIssues: patchRes.meterIssues || [],
          warnings: patchRes.warnings || [],
        });
      }

      case 'genmu_validate_fingering': {
        const target = await resolveScore(args, { storeInSession: false, required: true });
        const res = await deps.validateFingering(target.project, {
          fromBar: args.fromBar,
          toBar: args.toBar,
          trackIndex: args.trackIndex,
        });
        return makeToolSuccess({
          ok: true,
          sessionId: target.sessionId,
          ...res,
        });
      }

      case 'genmu_infer_tuning_capo': {
        const optsArg = {
          allowSpiderCapo: args.allowSpiderCapo !== undefined ? Boolean(args.allowSpiderCapo) : true,
          topK: args.topK !== undefined ? args.topK : 5,
        };
        let input;
        let source = 'session';

        if (Array.isArray(args.pitchEvents)) {
          if (args.pitchEvents.length === 0) {
            return makeToolError('pitchEvents must be a non-empty array.', { tool: name });
          }
          input = args.pitchEvents;
          source = 'pitchEvents';
        } else if (typeof args.filePath === 'string' && /\.wav$/i.test(args.filePath.trim())) {
          const wavPath = checkPath(args.filePath, { mode: 'read', label: 'filePath' });
          const analyzed = await deps.analyzeReferenceAudio(wavPath, {});
          input = analyzed?.pitchEvents || [];
          if (!input.length) {
            return makeToolError(`No pitch events extracted from reference audio: ${wavPath}`, { tool: name });
          }
          source = `wav:${wavPath}`;
        } else {
          const target = await resolveScore(args, { storeInSession: false, required: true });
          input = target.project;
          source = target.filePath ? `score:${target.filePath}` : `session:${target.sessionId}`;
        }

        const res = await deps.inferTuningAndCapo(input, optsArg);
        return makeToolSuccess({
          ok: true,
          source,
          ...res,
        });
      }

      case 'genmu_optimize_fingering': {
        if (!Array.isArray(args.beats)) {
          return makeToolError('beats must be an array of pitch-only beat objects.', { tool: name });
        }
        const tuning = resolveTuningInput(args.tuning);
        const capos = normalizeCaposInput(args.capos, args.capo);
        const solverOpts = {};
        if (tuning) solverOpts.tuning = tuning;
        if (capos) solverOpts.capos = capos;
        if (Array.isArray(args.capoChanges)) solverOpts.capoChanges = args.capoChanges;
        if (args.maxSpan !== undefined) solverOpts.maxSpan = args.maxSpan;
        if (args.preferOpenStrings !== undefined) solverOpts.preferOpenStrings = Boolean(args.preferOpenStrings);

        const res = await deps.optimizeFingering(args.beats, solverOpts);
        if (Array.isArray(res)) {
          return makeToolSuccess({ ok: true, beats: res });
        }
        return makeToolSuccess({ ok: true, ...res });
      }

      case 'genmu_analyze_reference_audio': {
        if (typeof args.wavPath !== 'string' || !args.wavPath.trim()) {
          return makeToolError('wavPath is required.', { tool: name });
        }
        const resolvedWav = checkPath(args.wavPath, { mode: 'read', label: 'wavPath' });
        const res = await deps.analyzeReferenceAudio(resolvedWav, {
          bpmHint: args.bpmHint,
          minMidi: args.minMidi,
          maxMidi: args.maxMidi,
          hopMs: args.hopMs,
        });
        return makeToolSuccess({
          ok: true,
          wavPath: resolvedWav,
          ...res,
        });
      }

      case 'genmu_render_segment': {
        const target = await resolveScore(args, { storeInSession: false, required: true });
        const outWavPath =
          typeof args.outWavPath === 'string' && args.outWavPath.trim()
            ? checkPath(args.outWavPath, { mode: 'write', allowedExts: WAV_WRITE_EXTS, label: 'outWavPath' })
            : undefined;
        if (outWavPath) {
          fs.mkdirSync(path.dirname(outWavPath), { recursive: true });
        }

        const renderer = await getWarmRenderer();
        const renderRes = await enqueueRender(() =>
          renderer.renderSegment(target.project, {
            fromBar: args.fromBar ?? 1,
            toBar: args.toBar,
            trackIndex: args.trackIndex,
            outWavPath,
            padTailSec: args.padTailSec,
          })
        );

        return makeToolSuccess({
          ok: true,
          sessionId: target.sessionId,
          fromBar: args.fromBar ?? 1,
          toBar: args.toBar ?? null,
          ...stripPcmBuffers(renderRes),
        });
      }

      case 'genmu_diff_audio': {
        if (typeof args.refWavPath !== 'string' || !args.refWavPath.trim()) {
          return makeToolError('refWavPath is required.', { tool: name });
        }
        const resolvedRef = checkPath(args.refWavPath, { mode: 'read', label: 'refWavPath' });
        const hasSynthWav = typeof args.synthWavPath === 'string' && args.synthWavPath.trim().length > 0;
        const target = await resolveScore(args, { storeInSession: false, required: !hasSynthWav });

        let synthInput;
        let resolvedSynthWav = null;
        let renderMeta = null;

        if (hasSynthWav) {
          resolvedSynthWav = checkPath(args.synthWavPath, { mode: 'read', label: 'synthWavPath' });
          synthInput = resolvedSynthWav;
        } else {
          const renderer = await getWarmRenderer();
          const renderRes = await enqueueRender(() =>
            renderer.renderSegment(target.project, {
              fromBar: args.fromBar ?? 1,
              toBar: args.toBar,
              trackIndex: args.trackIndex,
            })
          );
          renderMeta = {
            fromBar: args.fromBar ?? 1,
            toBar: args.toBar ?? null,
            ...stripPcmBuffers(renderRes),
          };
          if (renderRes && renderRes.mono) {
            synthInput = {
              mono: renderRes.mono,
              sampleRate: renderRes.sampleRate || 48000,
            };
          } else if (renderRes && renderRes.wavPath) {
            synthInput = renderRes.wavPath;
          } else {
            throw new Error('Offline renderer returned neither PCM buffer nor wavPath');
          }
        }

        const diffRes = await deps.diffAudio(resolvedRef, synthInput, {
          project: target.project || undefined,
          fromBar: args.fromBar ?? 1,
          toBar: args.toBar,
          autoAlign: args.autoAlign,
          maxLagMs: args.maxLagMs,
          bpm: args.bpm,
        });

        return makeToolSuccess({
          ok: true,
          refWavPath: resolvedRef,
          synthSource: hasSynthWav ? resolvedSynthWav : 'auto_rendered_wood228',
          ...(renderMeta ? { render: renderMeta } : {}),
          ...diffRes,
        });
      }

      case 'genmu_export_score': {
        if (typeof args.outPath !== 'string' || !args.outPath.trim()) {
          return makeToolError('outPath is required.', { tool: name });
        }
        const format = args.format;
        if (format !== 'genmu.json' && format !== 'musicxml' && format !== 'gp') {
          return makeToolError('format must be "genmu.json", "musicxml", or "gp".', { tool: name });
        }
        const resolvedOut = checkPath(args.outPath, {
          mode: 'write',
          allowedExts: EXPORT_EXTS_BY_FORMAT[format],
          label: 'outPath',
        });
        const target = await resolveScore(args, { storeInSession: false, required: true });
        fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

        let bytes = null;
        let warnings = undefined;
        if (format === 'genmu.json') {
          await deps.saveScoreFile(target.project, resolvedOut);
          if (fs.existsSync(resolvedOut)) {
            bytes = fs.statSync(resolvedOut).size;
          }
        } else if (format === 'gp') {
          const core = await deps.loadGenmuCore();
          if (!core || typeof core.exportGP !== 'function') {
            throw new Error('Genmu core does not expose exportGP(project)');
          }
          const res = core.exportGP(target.project);
          const buf = Buffer.from(res.bytes);
          atomicWriteBytes(resolvedOut, buf);
          bytes = buf.length;
          warnings = res.warnings;
        } else {
          const core = await deps.loadGenmuCore();
          if (!core || typeof core.exportMusicXML !== 'function') {
            throw new Error('Genmu core does not expose exportMusicXML(project)');
          }
          const xml = core.exportMusicXML(target.project);
          if (typeof xml !== 'string' || !xml.trim()) {
            throw new Error('exportMusicXML returned empty output');
          }
          atomicWriteUtf8(resolvedOut, xml);
          bytes = Buffer.byteLength(xml, 'utf8');
        }

        return makeToolSuccess({
          ok: true,
          sessionId: target.sessionId,
          outPath: resolvedOut,
          format,
          bytes,
          ...(warnings ? { warnings } : {}),
        });
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  async function handleSingleMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }

    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    const id = hasId ? msg.id : null;

    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      if (!hasId) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid Request: expected jsonrpc="2.0" and string method' },
      };
    }

    const method = msg.method;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

    // Notifications (no id) never receive a JSON-RPC response
    if (!hasId || method.startsWith('notifications/')) {
      return null;
    }

    if (method === 'initialize') {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : DEFAULT_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: { ...SERVER_INFO },
          instructions:
            'Genmu AI Transcription Kit MCP server. Typical Analysis-by-Synthesis loop: genmu_analyze_reference_audio -> genmu_infer_tuning_capo -> genmu_optimize_fingering -> genmu_open_score -> genmu_patch_bars -> genmu_validate_fingering -> genmu_diff_audio (auto-renders via wood228) -> genmu_export_score.',
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: TOOL_DEFINITIONS,
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = params.name;
      if (typeof toolName !== 'string' || !TOOL_MAP.has(toolName)) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: `Unknown tool: ${String(toolName)}`,
          },
        };
      }
      try {
        const result = await callTool(toolName, params.arguments);
        return { jsonrpc: '2.0', id, result };
      } catch (err) {
        logger(`tool ${toolName} error: ${err?.message || err}`);
        return {
          jsonrpc: '2.0',
          id,
          result: makeToolError(err?.message || String(err), { tool: toolName }),
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    };
  }

  async function handleMessage(parsed) {
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) {
        return {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid Request: empty batch' },
        };
      }
      if (parsed.length > MAX_BATCH_SIZE) {
        return {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: `Invalid Request: batch size ${parsed.length} exceeds limit of ${MAX_BATCH_SIZE}`,
          },
        };
      }
      const results = [];
      for (const item of parsed) {
        const res = await handleSingleMessage(item);
        if (res !== null) results.push(res);
      }
      return results.length > 0 ? results : null;
    }
    return handleSingleMessage(parsed);
  }

  return {
    serverInfo: SERVER_INFO,
    tools: TOOL_DEFINITIONS,
    sessions,
    rootDir,
    allowAnyPath,
    callTool,
    handleMessage,
    close,
  };
}

function startStdioServer(opts = {}) {
  const input = opts.input || process.stdin;
  const output = opts.output || process.stdout;
  const errStream = opts.stderr || process.stderr;
  const installSignals = opts.installSignals !== undefined ? Boolean(opts.installSignals) : input === process.stdin;

  if (opts.redirectConsole) {
    const writeErr = (...args) => {
      errStream.write(`${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
    };
    console.log = writeErr;
    console.info = writeErr;
    console.warn = writeErr;
  }

  const logger =
    typeof opts.logger === 'function'
      ? opts.logger
      : (msg) => {
          errStream.write(`[genmu-mcp] ${msg}\n`);
        };

  const server = createMcpServer({ ...opts, logger });
  const inFlight = new Set();
  let stopped = false;
  let resolveDone;
  const done = new Promise((r) => {
    resolveDone = r;
  });

  function writeJson(payload) {
    if (!payload || output.destroyed || output.writableEnded) return;
    output.write(`${JSON.stringify(payload)}\n`);
  }

  function track(promise) {
    inFlight.add(promise);
    if (inFlight.size >= MAX_IN_FLIGHT && typeof input.pause === 'function') {
      input.pause();
    }
    promise.finally(() => {
      inFlight.delete(promise);
      if (!stopped && inFlight.size < MAX_IN_FLIGHT && typeof input.resume === 'function') {
        input.resume();
      }
    });
  }

  const parser = createFrameParser(
    (msg) => {
      const p = Promise.resolve()
        .then(() => server.handleMessage(msg))
        .then((response) => {
          if (response !== null && response !== undefined) {
            writeJson(response);
          }
        })
        .catch((err) => {
          logger(`unhandled dispatch error: ${err?.stack || err}`);
          const id = msg && typeof msg === 'object' && !Array.isArray(msg) && msg.id !== undefined ? msg.id : null;
          writeJson({
            jsonrpc: '2.0',
            id,
            error: { code: -32603, message: `Internal error: ${err?.message || err}` },
          });
        });
      track(p);
    },
    (err) => {
      logger(`parse error: ${err?.message || err}`);
      const code = Number.isInteger(err?.rpcCode) ? err.rpcCode : -32700;
      const prefix = code === -32600 ? 'Invalid Request' : 'Parse error';
      writeJson({
        jsonrpc: '2.0',
        id: null,
        error: { code, message: `${prefix}: ${err?.message || err}` },
      });
    },
    { maxFrameBytes: opts.maxFrameBytes }
  );

  async function shutdown(reason) {
    if (stopped) return done;
    stopped = true;
    try {
      if (inFlight.size > 0) {
        await Promise.allSettled([...inFlight]);
      }
      await server.close();
    } catch (err) {
      logger(`shutdown (${reason}) error: ${err?.message || err}`);
    } finally {
      if (installSignals) {
        process.off('SIGINT', onSigInt);
        process.off('SIGTERM', onSigTerm);
      }
      resolveDone();
    }
    return done;
  }

  const onSigInt = () => {
    shutdown('SIGINT').finally(() => process.exit(0));
  };
  const onSigTerm = () => {
    shutdown('SIGTERM').finally(() => process.exit(0));
  };

  if (installSignals) {
    process.on('SIGINT', onSigInt);
    process.on('SIGTERM', onSigTerm);
  }

  input.on('data', (chunk) => {
    parser.push(chunk);
  });
  input.on('end', () => {
    parser.end();
    shutdown('stdin-end');
  });
  input.on('close', () => {
    shutdown('stdin-close');
  });
  input.on('error', (err) => {
    logger(`input stream error: ${err?.message || err}`);
    shutdown('stdin-error');
  });

  if (typeof input.resume === 'function') {
    input.resume();
  }

  return {
    server,
    done,
    shutdown,
  };
}

module.exports = {
  SERVER_INFO,
  TOOL_DEFINITIONS,
  BUILTIN_TUNINGS,
  MAX_FRAME_BYTES,
  MAX_BATCH_SIZE,
  MAX_SESSIONS,
  WRITE_EXT_WHITELIST,
  resolveTuningInput,
  normalizeCaposInput,
  resolveSafePath,
  validateToolArgs,
  parseServerCliArgs,
  createFrameParser,
  createMcpServer,
  startStdioServer,
};

if (require.main === module) {
  let cliOpts;
  try {
    cliOpts = parseServerCliArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`[genmu-mcp] ${err.message}\n`);
    process.exit(1);
  }
  startStdioServer({ ...cliOpts, redirectConsole: true });
}
