#!/usr/bin/env node
'use strict';

/**
 * Genmu Headless CLI (Zero external npm dependencies)
 *
 * Usage:
 *   node tools/genmu-cli.cjs <command> [args] [options]
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  resolveTuningInput,
  normalizeCaposInput,
  startStdioServer,
} = require('../packages/mcp/server.cjs');

const CLI_VERSION = '0.2.5';

function resolveDeps(injected = {}) {
  const cache = {};
  const load = (key, loader) => {
    if (injected && injected[key]) return injected[key];
    if (!cache[key]) cache[key] = loader();
    return cache[key];
  };
  const fn = (key, loader, name, label) => {
    if (injected && typeof injected[name] === 'function') return injected[name];
    const mod = load(key, loader);
    if (!mod || typeof mod[name] !== 'function') {
      throw new Error(`Missing required export "${name}" from ${label}`);
    }
    return mod[name];
  };

  const loadRuntime = () => require('../packages/ai/runtime.js');
  const loadScorePatch = () => require('../packages/ai/score-patch.js');
  const loadFretboardSolver = () => require('../packages/ai/fretboard-solver.js');
  const loadRenderOffline = () => require('../packages/ai/render-offline.js');
  const loadAudioDiff = () => require('../packages/ai/audio-diff.js');

  return {
    loadGenmuCore: (...a) => fn('runtime', loadRuntime, 'loadGenmuCore', '../packages/ai/runtime.js')(...a),
    loadScoreFile: (...a) => fn('runtime', loadRuntime, 'loadScoreFile', '../packages/ai/runtime.js')(...a),
    saveScoreFile: (...a) => fn('runtime', loadRuntime, 'saveScoreFile', '../packages/ai/runtime.js')(...a),
    createBlankScore: (...a) => fn('runtime', loadRuntime, 'createBlankScore', '../packages/ai/runtime.js')(...a),
    getScoreOverview: (...a) => fn('scorePatch', loadScorePatch, 'getScoreOverview', '../packages/ai/score-patch.js')(...a),
    readBars: (...a) => fn('scorePatch', loadScorePatch, 'readBars', '../packages/ai/score-patch.js')(...a),
    patchBars: (...a) => fn('scorePatch', loadScorePatch, 'patchBars', '../packages/ai/score-patch.js')(...a),
    validateFingering: (...a) =>
      fn('fretboardSolver', loadFretboardSolver, 'validateFingering', '../packages/ai/fretboard-solver.js')(...a),
    inferTuningAndCapo: (...a) =>
      fn('fretboardSolver', loadFretboardSolver, 'inferTuningAndCapo', '../packages/ai/fretboard-solver.js')(...a),
    optimizeFingering: (...a) =>
      fn('fretboardSolver', loadFretboardSolver, 'optimizeFingering', '../packages/ai/fretboard-solver.js')(...a),
    readWav: (...a) => fn('renderOffline', loadRenderOffline, 'readWav', '../packages/ai/render-offline.js')(...a),
    writeWav: (...a) => fn('renderOffline', loadRenderOffline, 'writeWav', '../packages/ai/render-offline.js')(...a),
    createRenderer: (...a) =>
      fn('renderOffline', loadRenderOffline, 'createRenderer', '../packages/ai/render-offline.js')(...a),
    analyzeReferenceAudio: (...a) =>
      fn('audioDiff', loadAudioDiff, 'analyzeReferenceAudio', '../packages/ai/audio-diff.js')(...a),
    diffAudio: (...a) => fn('audioDiff', loadAudioDiff, 'diffAudio', '../packages/ai/audio-diff.js')(...a),
  };
}

const MAIN_HELP = `genmu-cli v${CLI_VERSION} — Genmu AI Fingerstyle Transcription Kit CLI

Usage:
  genmu-cli <command> [arguments] [options]

Commands:
  overview <score>                                    Print score overview (tracks, tuning, capo, sections, meter)
  read <score> [--from 1] [--to 4] [--track 0] [--layer all|score|performance] [--sustain]
                                                      Read structured bar/beat/note data (optional layer view & sustain timings)
  patch <score> --ops <file-or-json> [--out <path>] [--in-place] [--track 0]
                                                      Atomically patch a score (dry-run if neither --out nor --in-place)
  validate <score> [--from 1] [--to N] [--track 0]    Validate fingering playability, spans, techniques & meter
  infer-tuning <score-or-wav> [--no-spider] [--top 5] Infer candidate tunings & capos from a score or reference WAV
  optimize --beats <file-or-json> [--tuning DADGAD] [--capo 0] [--capos 0,0,2,2,2,0] [--capo-changes <json>] [--max-span 5] [--no-prefer-open]
                                                      Optimize 6-string fingerings via Viterbi DP solver
  analyze-audio <wav> [--bpm 120] [--min-midi 36] [--max-midi 96] [--hop-ms 20]
                                                      Analyze reference WAV (BPM, onsets, pitchEvents, percussion)
  render <score> --out <wav> [--from 1] [--to 4] [--track 0] [--pad-tail 0.55]
                                                      Render score segment to 48 kHz stereo WAV via wood228
  diff <ref.wav> <score-or-synth.wav> [--from 1] [--to 4] [--track 0] [--no-align] [--max-lag-ms 450] [--bpm 120]
                                                      Compare reference WAV vs synth WAV or auto-rendered score segment
  export <score> --out <path> [--format gp|musicxml|genmu.json]
                                                      Export score to Guitar Pro (.gp), MusicXML 4.0, or Genmu JSON
  mcp [--root <dir>] [--allow-any-path]               Launch Genmu MCP stdio server (packages/mcp/server.cjs)

Global Options:
  --json                                              Output machine-readable JSON
  -h, --help                                          Show help (works globally or per subcommand)
  -v, --version                                       Show CLI version
`;

const SUBCOMMAND_HELP = {
  overview: 'Usage: genmu-cli overview <score> [--json]\nShow tracks, tuning, capo, sections, bar count, and meter status.',
  read: 'Usage: genmu-cli read <score> [--from 1] [--to 4] [--track 0] [--layer all|score|performance] [--sustain] [--json]\nRead structured bars, beats, MIDI pitches, techniques, percussion hits, optional layer view, and resolved sustain timings.',
  patch:
    'Usage: genmu-cli patch <score> --ops <file-or-json> [--out <path>] [--in-place] [--track 0] [--json]\nAtomically apply patch operations. Without --out or --in-place, runs as a dry-run.',
  validate:
    'Usage: genmu-cli validate <score> [--from 1] [--to N] [--track 0] [--json]\nCheck physical fret span, finger count, spider capo offsets, techniques, sustain clips, and meter.\nExit codes: 0 = valid, 2 = playability errors found, 1 = command/IO error.',
  'infer-tuning':
    'Usage: genmu-cli infer-tuning <score-or-wav> [--no-spider] [--top 5] [--json]\nRank candidate tunings and uniform/spider capos from a score file or reference WAV.',
  optimize:
    'Usage: genmu-cli optimize --beats <file-or-json> [--tuning DADGAD] [--capo 0] [--capos 0,0,2,2,2,0] [--capo-changes <json>] [--max-span 5] [--no-prefer-open] [--json]\nSolve optimal 6-string fingerings for pitch-only beats.',
  'analyze-audio':
    'Usage: genmu-cli analyze-audio <wav> [--bpm 120] [--min-midi 36] [--max-midi 96] [--hop-ms 20] [--json]\nExtract estimated BPM, beats, onsets, polyphonic pitchEvents, and percussion candidates.',
  render:
    'Usage: genmu-cli render <score> --out <wav> [--from 1] [--to 4] [--track 0] [--pad-tail 0.55] [--json]\nRender [from..to] bars offline through Genmu wood228 acoustic engine.',
  diff:
    'Usage: genmu-cli diff <ref.wav> <score-or-synth.wav> [--from 1] [--to 4] [--track 0] [--no-align] [--max-lag-ms 450] [--bpm 120] [--json]\nAnalysis-by-Synthesis diff against a synth WAV or auto-rendered score segment.',
  export:
    'Usage: genmu-cli export <score> --out <path> [--format gp|musicxml|genmu.json] [--json]\nExport score to Guitar Pro 7/8 (.gp), W3C MusicXML 4.0, or .genmu.json.',
  mcp: 'Usage: genmu-cli mcp [--root <dir>] [--allow-any-path]\nStart the Genmu MCP server over stdio (JSON-RPC 2.0).\nRestricts file I/O to --root (or GENMU_MCP_ROOT, default cwd) unless --allow-any-path is set.',
};

const VALUE_FLAGS = new Set([
  'from',
  'to',
  'track',
  'layer',
  'ops',
  'out',
  'top',
  'beats',
  'tuning',
  'capo',
  'capos',
  'capo-changes',
  'max-span',
  'bpm',
  'min-midi',
  'max-midi',
  'hop-ms',
  'pad-tail',
  'max-lag-ms',
  'format',
  'root',
]);

const BOOL_FLAGS = new Set([
  'json',
  'help',
  'h',
  'version',
  'v',
  'in-place',
  'no-spider',
  'no-prefer-open',
  'no-align',
  'allow-any-path',
  'sustain',
]);

function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token === '-h' || token === '--help') {
      flags.help = true;
      continue;
    }
    if (token === '-v' || token === '--version') {
      flags.version = true;
      continue;
    }
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        if (!VALUE_FLAGS.has(key) && !BOOL_FLAGS.has(key)) {
          throw new Error(`Unknown option: --${key}`);
        }
        flags[key] = BOOL_FLAGS.has(key) ? val !== 'false' && val !== '0' : val;
        continue;
      }
      const key = token.slice(2);
      if (BOOL_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
      if (VALUE_FLAGS.has(key)) {
        if (i + 1 >= argv.length) {
          throw new Error(`Option --${key} requires a value`);
        }
        flags[key] = argv[++i];
        continue;
      }
      throw new Error(`Unknown option: --${key}`);
    }
    if (token.startsWith('-') && token.length > 1 && !/^-\d/.test(token)) {
      throw new Error(`Unknown option: ${token}`);
    }
    positionals.push(token);
  }

  return { positionals, flags };
}

function parseIntOpt(val, name) {
  if (val === undefined) return undefined;
  const n = Number(val);
  if (!Number.isInteger(n)) throw new Error(`--${name} must be an integer (got "${val}")`);
  return n;
}

function parseNumOpt(val, name) {
  if (val === undefined) return undefined;
  const n = Number(val);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number (got "${val}")`);
  return n;
}

function parseJsonOrFile(raw, label) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`--${label} requires a JSON string or path to a JSON file`);
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed);
    } catch (err) {
      throw new Error(`Invalid JSON for --${label}: ${err.message}`);
    }
  }
  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved)) {
    throw new Error(`File not found for --${label}: ${resolved}`);
  }
  try {
    return JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (err) {
    throw new Error(`Failed to parse JSON file ${resolved}: ${err.message}`);
  }
}

function atomicWriteBytes(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (_) {
      // ignore cleanup failure
    }
    throw err;
  }
}

function atomicWriteUtf8(filePath, text) {
  atomicWriteBytes(filePath, Buffer.from(String(text), 'utf8'));
}

function formatNoteTags(n, bt) {
  const fx = n && n.fx && typeof n.fx === 'object' ? n.fx : {};
  const tags = [];
  if (fx.dead) tags.push('dead');
  if (fx.rightTap) tags.push('rightTap');
  if (fx.tapH) {
    tags.push('tapH');
    if (fx.harmonicType === 2) tags.push(fx.touch != null ? `ah@${fx.touch}` : 'ah');
  } else if (fx.harmonicType === 2) {
    tags.push(fx.touch != null ? `ah@${fx.touch}` : 'ah');
  } else if (fx.harmonicType === 1 || fx.harmonicType === 4 || fx.pitch != null) {
    tags.push('nh');
  }
  if (fx.link === 'hammer') tags.push('hammer');
  else if (fx.link === 'pull') tags.push('pull');
  else if (fx.link === 'tap') tags.push('lht');
  if (fx.entry) tags.push('slideIn');
  if (fx.slide) {
    if (fx.exit) tags.push('slideOut');
    else tags.push(fx.slideLegato ? 'slide' : 'shift');
  }
  if (fx.glideIn) tags.push('glideIn');
  if (Array.isArray(fx.bend) && fx.bend.length >= 2) tags.push('bend');
  if (fx.neckVib) tags.push('neckVib');
  else if (fx.wideVib) tags.push('wideVib');
  else if (fx.vib) tags.push('vib');
  if (fx.grace && Number.isInteger(fx.grace.fret)) tags.push('grace');
  if (!fx.dead && (fx.mute || bt?.mode === 'mute')) tags.push('pm');
  if (fx.short) tags.push('stac');
  if (fx.accent >= 20) tags.push('heavyAccent');
  else if (fx.accent > 5) tags.push('accent');
  else if (fx.accent < -5) tags.push('ghost');
  if (fx.writtenRing || fx.naturalLength || fx.hold === 'hold') tags.push('letRing');
  if (fx.buzzMode && fx.buzzMode !== 'off') tags.push('buzz');
  if (fx.tremolo >= 1) tags.push('tremolo');
  if (fx.snap) tags.push('snap');
  if (fx.nailClick) tags.push('nailClick');
  if (fx.zone) tags.push(`zone:${fx.zone}`);
  if (fx.nail != null) tags.push(`nail:${fx.nail}`);
  if (fx.pluckPos != null) tags.push(`pluckPos:${fx.pluckPos}`);
  if (fx.releaseMs != null) tags.push(`releaseMs:${fx.releaseMs}`);
  if (fx.am) tags.push('am');
  if (fx.roll) tags.push(`ras${fx.roll}`);
  if (fx.arpeggio) tags.push(`arp:${fx.arpeggio}`);
  if (fx.tambora) tags.push('tambora');
  if (fx.thumb) tags.push('ta');
  if (fx.boardSlap) tags.push('boardSlap');
  if (fx.lightMute) tags.push('lightMute');
  if (fx.catchBrush) tags.push('catchBrush');
  if (fx.clearTop) tags.push('clearTop');
  return tags.length ? `[${tags.join(',')}]` : '';
}

function formatHumanOutput(cmd, data) {
  const lines = [];
  switch (cmd) {
    case 'overview': {
      lines.push(`Title:  ${data.title || '(untitled)'} (${data.format || 'genmu2'})`);
      lines.push(`Tempo:  ${data.bpm ?? '?'} BPM | Bars: ${data.barCount ?? 0} | Tracks: ${data.trackCount ?? 0}`);
      if (Array.isArray(data.tracks)) {
        for (const t of data.tracks) {
          const capoTxt = t.capoLabel || (t.capo ? `Capo ${t.capo}` : 'No Capo');
          lines.push(`  [${t.index}] ${t.name || t.kind} (${t.kind}) — ${t.tuningName || (t.tuning || []).join(',')} | ${capoTxt}`);
        }
      }
      if (Array.isArray(data.sections) && data.sections.length) {
        lines.push(`Sections: ${data.sections.map((s) => `bar ${s.bar}: ${s.name}`).join(', ')}`);
      }
      if (Array.isArray(data.meterIssues) && data.meterIssues.length) {
        lines.push(`Meter issues (${data.meterIssues.length}): ${data.meterIssues.map((m) => `bar ${m.bar} (${m.status})`).join(', ')}`);
      } else {
        lines.push('Meter: OK');
      }
      return lines.join('\n');
    }

    case 'read': {
      const layerHdr = data.layer && data.layer !== 'all' ? ` | Layer: ${data.layer}` : '';
      lines.push(
        `Track [${data.trackIndex ?? 0}] ${data.trackName || ''} | Bars ${data.fromBar}..${data.toBar} | Tuning: ${(data.tuning || []).join(',')}${layerHdr}`
      );
      if (data.acoustics) {
        lines.push(`Acoustics: ${JSON.stringify(data.acoustics)}`);
      }
      for (const b of data.bars || []) {
        const ts = Array.isArray(b.timeSig) ? `${b.timeSig[0]}/${b.timeSig[1]}` : '';
        const sec = b.section ? ` [${b.section}]` : '';
        lines.push(`Bar ${b.bar} (${ts}${b.tempo ? `, ${b.tempo} BPM` : ''})${sec}: ${(b.beats || []).length} beat(s)`);
        for (const bt of b.beats || []) {
          const notesStr = (bt.notes || [])
            .map((n) => {
              const sus = n.sustain ? `{${n.sustain.sustainSec}s:${n.sustain.dampReason}}` : '';
              return `s${n.s + 1}f${n.f}(${n.note || n.midi})${formatNoteTags(n, bt)}${sus}`;
            })
            .join(' ');
          const modeStr = bt.mode && bt.mode !== 'pick' && bt.mode !== 'mute' ? ` mode=${bt.mode}` : '';
          const autoPercStr = bt.autoPerc !== undefined
            ? ` autoPerc=${bt.autoPerc === false ? 'off' : `${bt.autoPerc}%`}`
            : '';
          const hitsStr = Array.isArray(bt.hits) && bt.hits.length ? ` hits=${JSON.stringify(bt.hits)}` : '';
          const sfxStr = Array.isArray(bt.sfx) && bt.sfx.length ? ` sfx=${JSON.stringify(bt.sfx)}` : '';
          lines.push(`  tick=${bt.tick} len=${bt.len}${modeStr}${autoPercStr} ${bt.rest ? 'REST' : notesStr || '(empty)'}${hitsStr}${sfxStr}`);
        }
      }
      return lines.join('\n');
    }

    case 'patch': {
      lines.push(
        `Patched ${data.applied} op(s) | Saved: ${data.saved ? data.outPath : 'no (dry-run; pass --out or --in-place)'}`
      );
      if (Array.isArray(data.meterIssues) && data.meterIssues.length) {
        lines.push(`Meter issues: ${data.meterIssues.length}`);
      }
      if (Array.isArray(data.warnings) && data.warnings.length) {
        for (const w of data.warnings) lines.push(`  WARN: ${typeof w === 'string' ? w : JSON.stringify(w)}`);
      }
      return lines.join('\n');
    }

    case 'validate': {
      lines.push(
        `Fingering Validation: ${data.ok ? 'PASS' : 'FAIL'} | Score: ${data.score ?? '?'}/100 | Errors: ${data.errorCount ?? 0} | Warnings: ${data.warningCount ?? 0}`
      );
      for (const iss of data.issues || []) {
        lines.push(
          `  [${String(iss.severity || 'info').toUpperCase()}] bar ${iss.bar} tick ${iss.tick} ${iss.code}: ${iss.message}${iss.suggestion ? ` -> ${iss.suggestion}` : ''}`
        );
      }
      return lines.join('\n');
    }

    case 'infer-tuning': {
      lines.push(`Top Tuning / Capo Candidates (${(data.candidates || []).length}):`);
      for (const [idx, c] of (data.candidates || []).entries()) {
        lines.push(
          `  ${idx + 1}. ${c.tuningName} | ${c.capoLabel || `Capo ${c.capo ?? 0}`} | score=${Number(c.score ?? 0).toFixed(2)} | open=${Math.round((c.openStringRatio ?? 0) * 100)}% | unplayable=${c.unplayableCount ?? 0}`
        );
      }
      return lines.join('\n');
    }

    case 'optimize': {
      const beats = Array.isArray(data.beats) ? data.beats : [];
      const status = data.playable === false ? ' | PLAYABLE=false' : '';
      lines.push(`Optimized ${beats.length} beat(s)${data.totalCost !== undefined ? ` | totalCost=${Number(data.totalCost).toFixed(2)}` : ''}${status}`);
      for (const b of beats) {
        const notes = (b.notes || [])
          .map((n) => (n.unplayable || n.s == null
            ? `midi ${n.midi}->UNPLAYABLE${n.conflictReason ? `(${n.conflictReason})` : ''}`
            : `midi ${n.midi}->s${n.s + 1}f${n.f ?? 0}`))
          .join(', ');
        lines.push(`  tick=${b.tick ?? 0}: ${notes}`);
      }
      if (Array.isArray(data.conflicts) && data.conflicts.length) {
        lines.push(`Conflicts (${data.conflicts.length}):`);
        for (const c of data.conflicts) {
          lines.push(`  - [tick ${c.tick}] ${c.code}: ${c.message}`);
        }
      }
      return lines.join('\n');
    }

    case 'analyze-audio': {
      lines.push(
        `Reference Audio: ${data.wavPath || ''} | Duration: ${Number(data.durationSec ?? 0).toFixed(2)}s @ ${data.sampleRate ?? '?'} Hz`
      );
      lines.push(
        `Estimated BPM: ${data.estimatedBpm ?? '?'} | Onsets: ${(data.onsets || []).length} | Pitch Events: ${(data.pitchEvents || []).length} | Percussion: ${(data.percussionCandidates || []).length}`
      );
      return lines.join('\n');
    }

    case 'render': {
      lines.push(
        `Rendered bars ${data.fromBar}..${data.toBar ?? 'end'} -> ${data.wavPath} (${Number(data.durationSec ?? 0).toFixed(2)}s @ ${data.sampleRate ?? 48000} Hz, ${data.eventCount ?? 0} events)`
      );
      return lines.join('\n');
    }

    case 'diff': {
      const m = data.metrics || {};
      lines.push(
        `Audio Diff: overall=${m.overallScore ?? '?'}/100 | pitchF1=${Number(m.pitchF1 ?? 0).toFixed(3)} | onsetF1=${Number(m.onsetF1 ?? 0).toFixed(3)} | spectralCos=${Number(m.spectralCosine ?? 0).toFixed(3)}`
      );
      if (
        m.brightnessDeltaDb !== undefined ||
        m.transientSharpnessDeltaDb !== undefined ||
        m.ringoverCount !== undefined
      ) {
        const fmtDb = (v) => {
          const n = Number(v ?? 0);
          return `${n >= 0 ? '+' : ''}${n.toFixed(2)} dB`;
        };
        lines.push(
          `Diagnostics: brightness=${fmtDb(m.brightnessDeltaDb)} | transient=${fmtDb(m.transientSharpnessDeltaDb)} | ringover=${m.ringoverCount ?? 0}`
        );
      }
      if (data.detectedOffsetMs !== undefined) {
        lines.push(
          `Alignment: offset=${Number(data.detectedOffsetMs).toFixed(1)} ms (corr=${Number(data.alignmentCorrelation ?? 0).toFixed(3)})`
        );
      }
      lines.push(
        `Missing pitches: ${(data.missingPitches || []).length} | Extra pitches: ${(data.extraPitches || []).length} | Technique hints: ${(data.techniqueHints || []).length}`
      );
      if (Array.isArray(data.nextActions) && data.nextActions.length) {
        lines.push('Next actions:');
        for (const a of data.nextActions) lines.push(`  - ${a}`);
      }
      return lines.join('\n');
    }

    case 'export': {
      lines.push(`Exported (${data.format}) -> ${data.outPath}${data.bytes != null ? ` (${data.bytes} bytes)` : ''}`);
      if (data.warnings?.items?.length) {
        lines.push(`Downgrade warnings (${data.warnings.items.length}):`);
        for (const w of data.warnings.items) {
          lines.push(`  - [${w.severity}] ${w.titleEn || w.code}: ${w.detailEn || ''}`);
        }
      }
      return lines.join('\n');
    }

    default:
      return JSON.stringify(data, null, 2);
  }
}

async function runCli(argv, opts = {}) {
  const stdout = opts.stdout || process.stdout;
  const stderr = opts.stderr || process.stderr;
  const deps = resolveDeps(opts.deps || {});

  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    stderr.write(`Error: ${err.message}\n`);
    return 1;
  }

  const { positionals, flags } = parsed;
  const cmd = positionals[0];

  if (flags.version && !cmd) {
    stdout.write(`genmu-cli ${CLI_VERSION}\n`);
    return 0;
  }

  if (!cmd || (flags.help && !SUBCOMMAND_HELP[cmd])) {
    stdout.write(MAIN_HELP);
    return 0;
  }

  if (flags.help && SUBCOMMAND_HELP[cmd]) {
    stdout.write(`${SUBCOMMAND_HELP[cmd]}\n`);
    return 0;
  }

  if (cmd === 'mcp') {
    const handle = startStdioServer({
      deps: opts.deps,
      input: opts.input || process.stdin,
      output: stdout,
      stderr,
      rootDir: flags.root !== undefined ? flags.root : opts.rootDir,
      allowAnyPath: flags['allow-any-path'] !== undefined ? Boolean(flags['allow-any-path']) : opts.allowAnyPath,
      redirectConsole: opts.redirectConsole !== undefined ? opts.redirectConsole : true,
      installSignals: opts.installSignals,
    });
    await handle.done;
    return 0;
  }

  const asJson = Boolean(flags.json);
  const emit = (payload) => {
    if (asJson) {
      stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else {
      stdout.write(`${formatHumanOutput(cmd, payload)}\n`);
    }
  };

  try {
    switch (cmd) {
      case 'overview': {
        const scoreArg = positionals[1];
        if (!scoreArg) throw new Error('overview requires <score>');
        const project = await deps.loadScoreFile(path.resolve(scoreArg));
        const res = await deps.getScoreOverview(project);
        emit(res);
        return 0;
      }

      case 'read': {
        const scoreArg = positionals[1];
        if (!scoreArg) throw new Error('read requires <score>');
        if (flags.layer !== undefined && !['all', 'score', 'performance'].includes(flags.layer)) {
          throw new Error(`--layer must be "all", "score", or "performance" (got "${flags.layer}")`);
        }
        const project = await deps.loadScoreFile(path.resolve(scoreArg));
        const res = await deps.readBars(project, {
          fromBar: parseIntOpt(flags.from, 'from') ?? 1,
          toBar: parseIntOpt(flags.to, 'to'),
          trackIndex: parseIntOpt(flags.track, 'track'),
          ...(flags.layer !== undefined ? { layer: flags.layer } : {}),
          ...(flags.sustain ? { sustain: true } : {}),
        });
        emit(res);
        return 0;
      }

      case 'patch': {
        const scoreArg = positionals[1];
        if (!scoreArg) throw new Error('patch requires <score>');
        if (!flags.ops) throw new Error('patch requires --ops <file-or-json>');
        if (flags['in-place'] && flags.out) {
          throw new Error('Cannot combine --in-place and --out');
        }
        const resolvedScore = path.resolve(scoreArg);
        const rawOps = parseJsonOrFile(flags.ops, 'ops');
        const ops = Array.isArray(rawOps) ? rawOps : Array.isArray(rawOps?.ops) ? rawOps.ops : null;
        if (!ops || ops.length === 0) {
          throw new Error('--ops must be a non-empty JSON array of patch operations');
        }
        const project = await deps.loadScoreFile(resolvedScore);
        const res = await deps.patchBars(project, ops, {
          trackIndex: parseIntOpt(flags.track, 'track'),
        });
        if (!res || !res.ok) {
          const msg = Array.isArray(res?.errors) ? res.errors.join('; ') : 'Patch failed validation';
          throw new Error(msg);
        }
        const outPath = flags['in-place'] ? resolvedScore : flags.out ? path.resolve(flags.out) : null;
        if (outPath) {
          await deps.saveScoreFile(res.project || project, outPath);
        }
        emit({
          ok: true,
          applied: res.applied ?? ops.length,
          saved: Boolean(outPath),
          outPath,
          meterIssues: res.meterIssues || [],
          warnings: res.warnings || [],
        });
        return 0;
      }

      case 'validate': {
        const scoreArg = positionals[1];
        if (!scoreArg) throw new Error('validate requires <score>');
        const project = await deps.loadScoreFile(path.resolve(scoreArg));
        const res = await deps.validateFingering(project, {
          fromBar: parseIntOpt(flags.from, 'from') ?? 1,
          toBar: parseIntOpt(flags.to, 'to'),
          trackIndex: parseIntOpt(flags.track, 'track'),
        });
        emit(res);
        return res && res.ok === false ? 2 : 0;
      }

      case 'infer-tuning': {
        const inputArg = positionals[1];
        if (!inputArg) throw new Error('infer-tuning requires <score-or-wav>');
        const resolved = path.resolve(inputArg);
        let input;
        if (/\.wav$/i.test(resolved)) {
          const analyzed = await deps.analyzeReferenceAudio(resolved, {});
          input = analyzed?.pitchEvents || [];
          if (!input.length) throw new Error(`No pitch events extracted from WAV: ${resolved}`);
        } else {
          input = await deps.loadScoreFile(resolved);
        }
        const res = await deps.inferTuningAndCapo(input, {
          allowSpiderCapo: !flags['no-spider'],
          topK: parseIntOpt(flags.top, 'top') ?? 5,
        });
        emit(res);
        return 0;
      }

      case 'optimize': {
        if (!flags.beats) throw new Error('optimize requires --beats <file-or-json>');
        const rawBeats = parseJsonOrFile(flags.beats, 'beats');
        const beats = Array.isArray(rawBeats) ? rawBeats : Array.isArray(rawBeats?.beats) ? rawBeats.beats : null;
        if (!beats) throw new Error('--beats must be a JSON array of pitch-only beats');

        const solverOpts = {};
        if (flags.tuning !== undefined) solverOpts.tuning = resolveTuningInput(flags.tuning);
        const capos = normalizeCaposInput(flags.capos, flags.capo);
        if (capos) solverOpts.capos = capos;
        if (flags['capo-changes'] !== undefined) {
          solverOpts.capoChanges = parseJsonOrFile(flags['capo-changes'], 'capo-changes');
        }
        if (flags['max-span'] !== undefined) solverOpts.maxSpan = parseIntOpt(flags['max-span'], 'max-span');
        if (flags['no-prefer-open']) solverOpts.preferOpenStrings = false;

        const res = await deps.optimizeFingering(beats, solverOpts);
        emit(Array.isArray(res) ? { beats: res } : res);
        return 0;
      }

      case 'analyze-audio': {
        const wavArg = positionals[1];
        if (!wavArg) throw new Error('analyze-audio requires <wav>');
        const resolvedWav = path.resolve(wavArg);
        const res = await deps.analyzeReferenceAudio(resolvedWav, {
          bpmHint: parseNumOpt(flags.bpm, 'bpm'),
          minMidi: parseIntOpt(flags['min-midi'], 'min-midi'),
          maxMidi: parseIntOpt(flags['max-midi'], 'max-midi'),
          hopMs: parseNumOpt(flags['hop-ms'], 'hop-ms'),
        });
        emit({ wavPath: resolvedWav, ...res });
        return 0;
      }

      case 'render': {
        const scoreArg = positionals[1];
        if (!scoreArg) throw new Error('render requires <score>');
        if (!flags.out) throw new Error('render requires --out <wav>');
        const resolvedScore = path.resolve(scoreArg);
        const resolvedOut = path.resolve(flags.out);
        fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
        const project = await deps.loadScoreFile(resolvedScore);
        const fromBar = parseIntOpt(flags.from, 'from') ?? 1;
        const toBar = parseIntOpt(flags.to, 'to');
        const trackIndex = parseIntOpt(flags.track, 'track');
        const padTailSec = parseNumOpt(flags['pad-tail'], 'pad-tail');

        const renderer = await deps.createRenderer();
        try {
          const r = await renderer.renderSegment(project, {
            fromBar,
            toBar,
            trackIndex,
            outWavPath: resolvedOut,
            padTailSec,
          });
          emit({
            ok: true,
            fromBar,
            toBar: toBar ?? null,
            wavPath: r?.wavPath || resolvedOut,
            sampleRate: r?.sampleRate ?? 48000,
            durationSec: r?.durationSec ?? null,
            startSec: r?.startSec ?? null,
            endSec: r?.endSec ?? null,
            eventCount: r?.eventCount ?? null,
          });
          return 0;
        } finally {
          if (renderer && typeof renderer.close === 'function') {
            await renderer.close();
          }
        }
      }

      case 'diff': {
        const refArg = positionals[1];
        const targetArg = positionals[2];
        if (!refArg || !targetArg) {
          throw new Error('diff requires <ref.wav> <score-or-synth.wav>');
        }
        const resolvedRef = path.resolve(refArg);
        const resolvedTarget = path.resolve(targetArg);
        const fromBar = parseIntOpt(flags.from, 'from') ?? 1;
        const toBar = parseIntOpt(flags.to, 'to');
        const trackIndex = parseIntOpt(flags.track, 'track');
        const autoAlign = !flags['no-align'];
        const maxLagMs = parseNumOpt(flags['max-lag-ms'], 'max-lag-ms');
        const bpm = parseNumOpt(flags.bpm, 'bpm');

        let synthInput;
        let project;
        let synthSource = resolvedTarget;

        if (/\.wav$/i.test(resolvedTarget)) {
          synthInput = resolvedTarget;
        } else {
          project = await deps.loadScoreFile(resolvedTarget);
          synthSource = `auto_rendered_wood228:${resolvedTarget}`;
          const renderer = await deps.createRenderer();
          try {
            const r = await renderer.renderSegment(project, {
              fromBar,
              toBar,
              trackIndex,
            });
            if (r && r.mono) {
              synthInput = { mono: r.mono, sampleRate: r.sampleRate || 48000 };
            } else if (r && r.wavPath) {
              synthInput = r.wavPath;
            } else {
              throw new Error('Renderer returned neither PCM buffer nor wavPath');
            }
          } finally {
            if (renderer && typeof renderer.close === 'function') {
              await renderer.close();
            }
          }
        }

        const res = await deps.diffAudio(resolvedRef, synthInput, {
          project,
          fromBar,
          toBar,
          autoAlign,
          maxLagMs,
          bpm,
        });
        emit({
          refWavPath: resolvedRef,
          synthSource,
          ...res,
        });
        return 0;
      }

      case 'export': {
        const scoreArg = positionals[1];
        if (!scoreArg) throw new Error('export requires <score>');
        if (!flags.out) throw new Error('export requires --out <path>');
        const resolvedOut = path.resolve(flags.out);
        let format = flags.format;
        if (!format) {
          format = /\.gp$/i.test(resolvedOut) ? 'gp' : /\.(musicxml|xml)$/i.test(resolvedOut) ? 'musicxml' : 'genmu.json';
        }
        if (format !== 'musicxml' && format !== 'genmu.json' && format !== 'gp') {
          throw new Error('--format must be "gp", "musicxml", or "genmu.json"');
        }
        const project = await deps.loadScoreFile(path.resolve(scoreArg));
        fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

        let bytes = null;
        let warnings = undefined;
        if (format === 'genmu.json') {
          await deps.saveScoreFile(project, resolvedOut);
          if (fs.existsSync(resolvedOut)) bytes = fs.statSync(resolvedOut).size;
        } else if (format === 'gp') {
          const core = await deps.loadGenmuCore();
          if (!core || typeof core.exportGP !== 'function') {
            throw new Error('Genmu core does not expose exportGP(project)');
          }
          const res = core.exportGP(project);
          const buf = Buffer.from(res.bytes);
          atomicWriteBytes(resolvedOut, buf);
          bytes = buf.length;
          warnings = res.warnings;
        } else {
          const core = await deps.loadGenmuCore();
          if (!core || typeof core.exportMusicXML !== 'function') {
            throw new Error('Genmu core does not expose exportMusicXML(project)');
          }
          const xml = core.exportMusicXML(project);
          atomicWriteUtf8(resolvedOut, xml);
          bytes = Buffer.byteLength(xml, 'utf8');
        }
        emit({ ok: true, outPath: resolvedOut, format, bytes, ...(warnings ? { warnings } : {}) });
        return 0;
      }

      default:
        throw new Error(`Unknown command: "${cmd}". Run "genmu-cli --help" for usage.`);
    }
  } catch (err) {
    if (asJson) {
      stderr.write(`${JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2)}\n`);
    } else {
      stderr.write(`Error: ${err?.message || err}\n`);
    }
    return 1;
  }
}

module.exports = {
  CLI_VERSION,
  MAIN_HELP,
  parseArgs,
  runCli,
};

if (require.main === module) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (code) process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`Fatal: ${err?.stack || err}\n`);
      process.exitCode = 1;
    });
}
