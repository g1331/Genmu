'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PACKAGES_DIR = path.resolve(REPO_ROOT, 'packages');
const MAX_SCORE_FILE_BYTES = 30 * 1024 * 1024; // 30 MB safety cap
const MAX_ZIP_ENTRIES = 64;
const MAX_ZIP_UNCOMPRESSED_BYTES = 32 * 1024 * 1024; // 32 MB total uncompressed cap
const MAX_ALPHATAB_DECODING_BUFFER_BYTES = 16_000_000;
const NOTE_NAMES_ASCII = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_SEMITONES = {
  c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3,
  e: 4, f: 5, 'f#': 6, gb: 6, g: 7, 'g#': 8, ab: 8,
  a: 9, 'a#': 10, bb: 10, b: 11,
};

let _cachedCore = null;

function midiToNoteName(midi) {
  if (!Number.isFinite(midi)) return '';
  const m = Math.round(midi);
  const pc = ((m % 12) + 12) % 12;
  const oct = Math.floor(m / 12) - 1;
  return NOTE_NAMES_ASCII[pc] + oct;
}

function noteNameToMidi(name) {
  if (typeof name !== 'string') return null;
  const cleaned = name.trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  const m = cleaned.match(/^([a-gA-G][#b]?)(-?\d)$/);
  if (!m) return null;
  const semi = NOTE_SEMITONES[m[1].toLowerCase()];
  if (semi == null) return null;
  const oct = Number(m[2]);
  return (oct + 1) * 12 + semi;
}

function createHeadlessBankProxy() {
  // Synthetic metadata entry [delayMs, peak, rms, cents, base64, durationSec]
  // Allows performanceNotes / arrangeAll to run headlessly in Node without
  // loading ~60 MB of base64 audio sample banks.
  const synthEntry = Object.freeze([0, 0.25, 0.05, 0, '', 5.0]);
  const basePattern = /^(?:[0-5]_\d+_[123]|rh_[0-5]_[234]_[123]|bo_\d+_\d+|bf_\d+_\d+|mu_[0-5]_\d+_[123]|tap\d+|slap\d+|body\d+|wood\d+|brush\d+|back\d+|scrape\d+|hit_.*|kick_.*)$/;
  return new Proxy({}, {
    get(target, prop) {
      if (typeof prop !== 'string') return target[prop];
      if (Object.prototype.hasOwnProperty.call(target, prop)) return target[prop];
      if (basePattern.test(prop)) return synthEntry;
      return undefined;
    },
  });
}

function toHostPlain(value) {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value));
}

function toHostProject(p) {
  const plain = toHostPlain(p);
  if (plain && typeof plain === 'object' && Array.isArray(plain.tracks) && plain.tracks.length) {
    const idx = Number.isInteger(plain.activeTrack)
      ? Math.max(0, Math.min(plain.tracks.length - 1, plain.activeTrack))
      : 0;
    const active = plain.tracks[idx];
    if (active) {
      if (Array.isArray(active.bars)) plain.bars = active.bars;
      if (Array.isArray(active.tuning)) plain.tuning = active.tuning;
    }
  }
  return plain;
}

function loadGenmuCore() {
  if (_cachedCore) return _cachedCore;

  const alphaTab = require('@coderline/alphatab');
  const manifestPath = path.join(REPO_ROOT, 'instrument.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  // Load all non-UI pure-JS engine/score modules in exact manifest order.
  const scriptPaths = (manifest.scripts || []).filter(
    rel => rel.startsWith('packages/') && rel.endsWith('.js')
  );

  // Minimal DOM/browser shims for isolated Node vm execution.
  const noopEl = {
    value: '',
    textContent: '',
    innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    append() {},
    replaceChildren() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const fakeDocument = {
    getElementById() { return null; },
    createElement() { return { ...noopEl }; },
    createElementNS() { return { ...noopEl }; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    body: { ...noopEl },
    head: { ...noopEl },
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    Blob: typeof Blob !== 'undefined' ? Blob : class FakeBlob {
      constructor(parts, opts) { this.parts = parts; this.type = opts?.type || ''; }
    },
    TextDecoder,
    TextEncoder,
    atob: typeof atob === 'function' ? atob : s => Buffer.from(s, 'base64').toString('binary'),
    btoa: typeof btoa === 'function' ? btoa : s => Buffer.from(s, 'binary').toString('base64'),
    document: fakeDocument,
    alphaTab,
    bank: createHeadlessBankProxy(),
    step: 480,
  };

  const ctx = vm.createContext(sandbox);
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;

  // Helpers shared between apps/web/reader.js and packages/score/rhythm.js
  vm.runInContext(`
    const noteValues = [1, 2, 4, 8, 16, 32, 64, 128, 256];
    function inferredValue(len) {
      let best = { den: 4, dots: 0, err: Infinity };
      for (const den of noteValues) {
        for (let dots = 0; dots < 3; dots++) {
          const err = Math.abs(3840 / den * (2 - Math.pow(2, -dots)) - len);
          if (err < best.err) best = { den, dots, err };
        }
      }
      return best;
    }
    function hasPitch(c) {
      return !!(c && Array.isArray(c.f) && c.f.some(n => n != null));
    }
  `, ctx, { filename: 'genmu-ai-shims.js' });

  for (const rel of scriptPaths) {
    if (typeof rel !== 'string' || rel.includes('\0')) {
      throw new Error(`Invalid script path in instrument.json: ${String(rel)}`);
    }
    const abs = path.resolve(REPO_ROOT, rel);
    const relToPkg = path.relative(PACKAGES_DIR, abs);
    if (
      relToPkg === '' ||
      relToPkg === '..' ||
      relToPkg.startsWith(`..${path.sep}`) ||
      relToPkg.startsWith('../') ||
      path.isAbsolute(relToPkg) ||
      !abs.endsWith('.js')
    ) {
      throw new Error(`Refused to load script outside packages/: ${rel}`);
    }
    let code = fs.readFileSync(abs, 'utf8');
    // Strip UTF-8 BOM if present
    if (code.charCodeAt(0) === 0xFEFF) code = code.slice(1);
    if (rel === 'packages/audio/first-string.js') {
      code = code.replace('/*STRING_WORKER*/', '""');
    }
    vm.runInContext(code, ctx, { filename: rel });
  }

  // Add barSummary helper wrapping inspectRhythm(b) cleanly
  vm.runInContext(`
    function barSummary(b) {
      const r = inspectRhythm(b);
      const missing = r.missing || 0;
      const over = r.over || 0;
      const collisions = r.collisions || [];
      const empty = r.beats.length === 0;
      let status = 'ok';
      let deltaTicks = 0;
      if (over > 1) {
        status = 'overflow';
        deltaTicks = Math.round(over);
      } else if (missing > 1) {
        status = empty ? 'empty' : 'underflow';
        deltaTicks = -Math.round(missing);
      } else if (collisions.length > 0) {
        status = 'collision';
        deltaTicks = 0;
      }
      return {
        ...r,
        empty,
        ok: status === 'ok',
        status,
        deltaTicks,
      };
    }
  `, ctx, { filename: 'genmu-ai-bar-summary.js' });

  const exported = vm.runInContext(`({
    blank,
    bar,
    column,
    example,
    exampleDuo,
    validate,
    ensureMultiTrack,
    activeTrackOf,
    selectTrack,
    syncActiveTrack,
    addTrack,
    removeTrack,
    insertMasterBar,
    deleteMasterBar,
    clearTrackBarContent,
    replaceTrackBarContent,
    sliceProject,
    makeTrack,
    effectiveCapoAt,
    baseCaposOf,
    normalizeCapos,
    isUniformCapo,
    caposEqual,
    formatCapoLabel,
    capoSpecFromArray,
    HARMONIC_NODE_SEMITONES,
    NH_FRET_SEMITONES,
    VALID_PLUCK_ZONES,
    VALID_BODY_PRESETS,
    ACOUSTICS_KEYS,
    ACOUSTICS_DEFAULT,
    normalizeAcoustics,
    acousticsValues,
    resolveEffectiveAcoustics,
    VALID_BAR_SFX_KINDS,
    RH_FINGER_LABELS,
    normalizeRhFinger,
    formatRhFinger,
    HIT_TONE_KEYS,
    HIT_TONE_DEFAULT,
    normalizeHitTone,
    hitToneValues,
    columnAutoPercLevel,
    BEHIND_NUT_CHIME_MIDI,
    shortStringChimeMidi,
    normalizeBarSfx,
    reconcileP2NoteFx,
    migrateColumnMuteForChimes,
    clearColumnChimesForMute,
    hasSfxAt,
    replaceSfxAt,
    stoppedHarmonic,
    harmonicNodeOffset,
    harmonicSemitonesAboveOpen,
    noteSoundingMidiAt,
    harmonicsCanSlide,
    hasExplicitPerStringRightTap,
    isStringRightTap,
    columnRightTapStrings,
    hasAnyRightTap,
    isWholeColumnRightTap,
    migrateColumnRightTap,
    hasExplicitPerStringTapH,
    isStringTapH,
    hasAnyTapH,
    baseTuningOf,
    buildTuningTimeline,
    effectiveTuningAt,
    snapshotSettledHarmonics,
    reconcileSettledHarmonics,
    reconcileTrackHarmonics,
    formatTuningChangeLabel,
    tuningLabel,
    CAPO_PRESETS,
    TUNINGS,
    TRACK_COLORS,
    std,
    toneDefaults,
    shapes,
    shape,
    clone,
    clamp,
    timing,
    random,
    inspectRhythm,
    barSummary,
    rhythmEvents,
    writtenBeat,
    writeBeat,
    beatAt,
    noteTimeChanged,
    barSplice,
    carryColumn,
    applyTimeMap,
    inferredValue,
    hasPitch,
    pitch,
    gpTracks,
    gpAllTracks,
    bodyTracks,
    percussionTracks,
    companionTracks,
    companionHit,
    fromGP,
    fromGPProject,
    parseGpBeatText,
    formatGpBeatText,
    octaveHarmonic,
    decodeScoreText,
    exportMusicXML,
    exportGP,
    exportGPBytes,
    inspectGpExportWarnings,
    arrangeAll,
    performanceNotes,
    performanceNotesAll,
    isWood228,
    isDeadStroke,
    boardStroke,
    pitchedMute,
    hasMute,
    alphaTab,
  })`, ctx, { filename: 'genmu-ai-exports.js' });

  // Convert VM-realm static values and project factories to Node main-realm
  // plain Objects/Arrays so `instanceof Array` and `assert.deepStrictEqual` work seamlessly.
  exported.std = toHostPlain(exported.std);
  exported.TUNINGS = toHostPlain(exported.TUNINGS);
  exported.CAPO_PRESETS = toHostPlain(exported.CAPO_PRESETS);
  exported.TRACK_COLORS = toHostPlain(exported.TRACK_COLORS);
  exported.RH_FINGER_LABELS = toHostPlain(exported.RH_FINGER_LABELS);
  exported.VALID_PLUCK_ZONES = toHostPlain(exported.VALID_PLUCK_ZONES);
  exported.VALID_BODY_PRESETS = toHostPlain(exported.VALID_BODY_PRESETS);
  exported.ACOUSTICS_KEYS = toHostPlain(exported.ACOUSTICS_KEYS);
  exported.toneDefaults = toHostPlain(exported.toneDefaults);
  exported.shapes = toHostPlain(exported.shapes);
  exported.clone = toHostPlain;

  for (const fnName of ['bar', 'column', 'normalizeAcoustics', 'acousticsValues', 'resolveEffectiveAcoustics']) {
    const orig = exported[fnName];
    exported[fnName] = (...args) => toHostPlain(orig(...args));
  }
  for (const fnName of ['blank', 'example', 'exampleDuo', 'fromGP', 'fromGPProject']) {
    const orig = exported[fnName];
    exported[fnName] = (...args) => toHostProject(orig(...args));
  }

  exported.midiToNoteName = midiToNoteName;
  exported.noteNameToMidi = noteNameToMidi;
  exported.toHostPlain = toHostPlain;
  exported.toHostProject = toHostProject;
  exported._context = ctx;

  _cachedCore = exported;
  return _cachedCore;
}

function normalizeTuningKey(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/[\s_-]+/g, '');
}

const TUNING_ALIASES = {
  standard: 'Standard',
  std: 'Standard',
  eadgbe: 'Standard',
  '标准调弦': 'Standard',
  '标准': 'Standard',
  dropd: 'Drop D',
  dadgbe: 'Drop D',
  'dropc#': 'Drop C♯',
  dropdb: 'Drop C♯',
  dropc: 'Drop C',
  dadgad: 'DADGAD',
  opend: 'Open D',
  'dadf#ad': 'Open D',
  openg: 'Open G',
  dgdgbd: 'Open G',
  cgdgad: 'C G D G A D',
  halfstepdown: 'Half-Step Down',
  eb: 'Half-Step Down',
  ebstandard: 'Half-Step Down',
  '降半音': 'Half-Step Down',
};

function resolveTuning(input, core = loadGenmuCore()) {
  if (input == null) return [...core.std];
  if (Array.isArray(input)) {
    if (input.length !== 6) {
      throw new Error('Invalid tuning array: expected 6 MIDI integers (high E to low E).');
    }
    const arr = input.map(v => Number(v));
    if (!arr.every(n => Number.isInteger(n) && n >= 15 && n <= 95)) {
      throw new Error('Invalid tuning array: all 6 MIDI values must be integers in 15..95.');
    }
    return arr;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    // Exact preset key match
    if (Object.prototype.hasOwnProperty.call(core.TUNINGS, trimmed)) {
      return [...core.TUNINGS[trimmed]];
    }
    const norm = normalizeTuningKey(trimmed);
    if (Object.hasOwn(TUNING_ALIASES, norm) && Object.hasOwn(core.TUNINGS, TUNING_ALIASES[norm])) {
      return [...core.TUNINGS[TUNING_ALIASES[norm]]];
    }
    for (const [name, arr] of Object.entries(core.TUNINGS)) {
      if (normalizeTuningKey(name) === norm) return [...arr];
    }
    // Parse explicit 6 note names with octaves (low-to-high or high-to-low)
    const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
    if (tokens.length === 6) {
      const parsed = tokens.map(noteNameToMidi);
      if (parsed.every(n => n != null && n >= 15 && n <= 95)) {
        // If given low-to-high (e.g. "E2 A2 D3 G3 B3 E4"), reverse to Genmu order (string 0 = high E)
        return parsed[0] < parsed[5] ? parsed.reverse() : parsed;
      }
    }
    throw new Error(`Unknown tuning preset or format: "${input}".`);
  }
  throw new Error('Tuning must be a 6-element MIDI array or preset name string.');
}

function resolveCapoSpec(capo, capos, core = loadGenmuCore()) {
  const resolvePresetId = val => {
    if (typeof val !== 'string') return null;
    const key = val.trim().toLowerCase();
    const preset = (core.CAPO_PRESETS || []).find(
      p => p.id.toLowerCase() === key || p.name.toLowerCase() === key || (p.enName || '').toLowerCase() === key
    );
    return preset ? [...preset.capos] : null;
  };

  let raw = capos !== undefined ? capos : capo;
  if (raw === undefined || raw === null) {
    return { capo: 0, capos: undefined };
  }
  if (typeof raw === 'string') {
    const presetArr = resolvePresetId(raw);
    if (!presetArr) throw new Error(`Unknown capo preset: "${raw}".`);
    raw = presetArr;
  }
  if (Array.isArray(raw)) {
    if (raw.length !== 6 || !raw.every(v => Number.isInteger(v) && v >= 0 && v <= 14)) {
      throw new Error('Invalid capos array: expected 6 integers in 0..14.');
    }
    if (core.isUniformCapo(raw)) return { capo: raw[0], capos: undefined };
    return { capo: 0, capos: [...raw] };
  }
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 0 || raw > 14) {
      throw new Error('Invalid capo value: expected integer in 0..14.');
    }
    return { capo: raw, capos: undefined };
  }
  throw new Error('Invalid capo specification.');
}

/**
 * Inspect a PK-ZIP container (.gp / .mxl) Central Directory & Local File Headers
 * before handing bytes to alphaTab, blocking multi-entry ZIP bombs and ZIP64 payloads.
 */
function inspectZipArchive(
  rawBytes,
  { maxEntries = MAX_ZIP_ENTRIES, maxUncompressedBytes = MAX_ZIP_UNCOMPRESSED_BYTES } = {}
) {
  const bytes = rawBytes instanceof Uint8Array
    ? rawBytes
    : new Uint8Array(rawBytes.buffer, rawBytes.byteOffset || 0, rawBytes.byteLength);
  if (bytes.length < 22) {
    throw new Error('Invalid ZIP archive: file too short.');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (PK\x05\x06) scanning backwards within max 65535-byte comment window
  const minPos = Math.max(0, bytes.length - 22 - 65535);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      const commentLen = dv.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.length) {
        eocd = i;
        break;
      }
    }
  }
  if (eocd < 0) {
    throw new Error('Invalid or corrupted ZIP archive: missing End of Central Directory.');
  }

  const diskNum = dv.getUint16(eocd + 4, true);
  const cdDisk = dv.getUint16(eocd + 6, true);
  const entriesDisk = dv.getUint16(eocd + 8, true);
  const entriesTotal = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);

  if (
    diskNum === 0xffff ||
    cdDisk === 0xffff ||
    entriesDisk === 0xffff ||
    entriesTotal === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error('ZIP64 archives are not allowed for score imports.');
  }
  if (entriesTotal > maxEntries || entriesDisk > maxEntries) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${entriesTotal} > ${maxEntries}).`);
  }
  if (cdOffset + cdSize > eocd) {
    throw new Error('Corrupted ZIP archive: Central Directory out of bounds.');
  }

  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  let count = 0;
  let totalUncompressed = 0;

  while (pos < cdEnd) {
    count++;
    if (count > maxEntries) {
      throw new Error(`ZIP archive exceeds maximum entry limit (${count} > ${maxEntries}).`);
    }
    if (pos + 46 > cdEnd || dv.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('Corrupted ZIP archive: invalid Central Directory entry header.');
    }

    const compSize = dv.getUint32(pos + 20, true);
    const uncompSize = dv.getUint32(pos + 24, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localOffset = dv.getUint32(pos + 42, true);

    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('ZIP64 entry sizes are not allowed for score imports.');
    }
    const nextPos = pos + 46 + nameLen + extraLen + commentLen;
    if (nextPos > cdEnd) {
      throw new Error('Corrupted ZIP archive: Central Directory entry truncated.');
    }

    let entryUncomp = uncompSize;
    if (localOffset + 30 <= bytes.length && dv.getUint32(localOffset, true) === 0x04034b50) {
      const lhUncomp = dv.getUint32(localOffset + 22, true);
      if (lhUncomp === 0xffffffff) {
        throw new Error('ZIP64 local header size is not allowed for score imports.');
      }
      if (lhUncomp > entryUncomp) entryUncomp = lhUncomp;
    }

    totalUncompressed += entryUncomp;
    if (totalUncompressed > maxUncompressedBytes) {
      throw new Error(
        `ZIP archive exceeds maximum uncompressed size limit (${totalUncompressed} > ${maxUncompressedBytes} bytes).`
      );
    }

    pos = nextPos;
  }

  return { entryCount: count, totalUncompressedBytes: totalUncompressed };
}

function loadScoreFile(filePath) {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('loadScoreFile requires a valid file path string.');
  }
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Score file not found: ${absPath}`);
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    throw new Error(`Score path is not a regular file: ${absPath}`);
  }
  if (stat.size > MAX_SCORE_FILE_BYTES) {
    throw new Error(
      `Score file exceeds ${MAX_SCORE_FILE_BYTES / (1024 * 1024)} MB limit (${stat.size} bytes): ${absPath}`
    );
  }

  const core = loadGenmuCore();
  const lower = absPath.toLowerCase();

  if (lower.endsWith('.json')) {
    let text = fs.readFileSync(absPath, 'utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const parsed = JSON.parse(text);
    return toHostProject(core.validate(parsed));
  }

  const gpOrXmlExts = ['.gp', '.gp3', '.gp4', '.gp5', '.gp6', '.gpx', '.gp7', '.gp8', '.musicxml', '.xml', '.mxl'];
  if (gpOrXmlExts.some(ext => lower.endsWith(ext))) {
    const buf = fs.readFileSync(absPath);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
      inspectZipArchive(bytes);
    }
    const settings = new core.alphaTab.Settings();
    settings.importer.maxDecodingBufferSize = MAX_ALPHATAB_DECODING_BUFFER_BYTES;
    const score = core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
    const baseName = path.basename(absPath, path.extname(absPath));
    return toHostProject(core.fromGPProject(score, { name: baseName }));
  }

  throw new Error(`Unsupported score file format: ${path.extname(absPath) || absPath}`);
}

function saveScoreFile(project, filePath) {
  if (!project || typeof project !== 'object') {
    throw new Error('saveScoreFile requires a valid project object.');
  }
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('saveScoreFile requires a valid output file path.');
  }

  const core = loadGenmuCore();
  const normalized = core.clone(project);
  core.ensureMultiTrack(normalized);
  core.syncActiveTrack(normalized);
  core.validate(normalized);

  const absPath = path.resolve(filePath);
  const dir = path.dirname(absPath);
  fs.mkdirSync(dir, { recursive: true });

  const tmpName = `.${path.basename(absPath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  const payload = JSON.stringify(normalized, null, 2) + '\n';

  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    try {
      fs.renameSync(tmpPath, absPath);
    } catch (renameErr) {
      // Windows antivirus / indexer can briefly lock target files during rename
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EACCES' || renameErr.code === 'EBUSY')) {
        fs.copyFileSync(tmpPath, absPath);
        fs.unlinkSync(tmpPath);
      } else {
        throw renameErr;
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {
      // ignore cleanup error
    }
    throw err;
  }

  return toHostProject(normalized);
}

function createBlankScore({
  title = 'Untitled',
  bpm = 100,
  tuning,
  capo = 0,
  capos,
  bars = 4,
  timeSig = [4, 4],
} = {}) {
  const core = loadGenmuCore();
  const p = core.blank();

  p.title = String(title ?? 'Untitled');

  const tempoNum = Number(bpm);
  if (!Number.isFinite(tempoNum) || tempoNum < 20 || tempoNum > 400) {
    throw new Error(`Invalid bpm: ${bpm}. Expected 20..400.`);
  }
  p.bpm = tempoNum;
  p.base = tempoNum;

  const resolvedTuning = resolveTuning(tuning, core);
  p.tuning = resolvedTuning;

  const capoSpec = resolveCapoSpec(capo, capos, core);
  p.capo = capoSpec.capo;
  if (capoSpec.capos) p.capos = capoSpec.capos;
  else delete p.capos;

  const barCount = Math.round(Number(bars));
  if (!Number.isInteger(barCount) || barCount < 1 || barCount > 5000) {
    throw new Error(`Invalid bars count: ${bars}. Expected 1..5000.`);
  }

  if (!Array.isArray(timeSig) || timeSig.length !== 2) {
    throw new Error('Invalid timeSig: expected [numerator, denominator].');
  }
  const [n, d] = timeSig.map(Number);
  if (!Number.isInteger(n) || n < 1 || n > 64 || !Number.isInteger(d) || d < 1 || d > 128) {
    throw new Error(`Invalid timeSig: [${n}, ${d}].`);
  }

  p.bars = Array.from({ length: barCount }, () => core.bar(n, d));
  if (p.tracks && p.tracks[0]) {
    p.tracks[0].bars = p.bars;
    p.tracks[0].tuning = [...resolvedTuning];
    p.tracks[0].capo = capoSpec.capo;
    if (capoSpec.capos) p.tracks[0].capos = [...capoSpec.capos];
    else delete p.tracks[0].capos;
  }

  core.syncActiveTrack(p);
  return toHostProject(core.validate(p));
}

module.exports = {
  loadGenmuCore,
  loadScoreFile,
  saveScoreFile,
  createBlankScore,
  resolveTuning,
  resolveCapoSpec,
  inspectZipArchive,
  midiToNoteName,
  noteNameToMidi,
  toHostPlain,
  toHostProject,
  MAX_SCORE_FILE_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_UNCOMPRESSED_BYTES,
  MAX_ALPHATAB_DECODING_BUFFER_BYTES,
};
