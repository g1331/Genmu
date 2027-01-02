#!/usr/bin/env node
'use strict';

/**
 * Comprehensive verification suite for Genmu MCP Server & Headless CLI:
 *   1. JSON-RPC 2.0 protocol lifecycle, dual framing (\n + UTF-8 Content-Length + chunking),
 *      all 11 tool schemas, happy paths, session isolation, transactional rollback,
 *      warm wood228 renderer reuse & cleanup, genmu_diff_audio auto-render orchestration,
 *      and error recovery (via dependency-injected mock deps).
 *   2. Real child-process stdio MCP handshake for packages/mcp/server.cjs.
 *   3. Headless CLI tests (tools/genmu-cli.cjs): real child process (--help, bad cmd, mcp)
 *      + all 10 remaining subcommands via runCli() with mock deps.
 *   4. Automatic live real-engine integration tests when packages/ai/* are present!
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(ROOT, 'packages', 'mcp', 'server.cjs');
const CLI_PATH = path.join(ROOT, 'tools', 'genmu-cli.cjs');

const {
  SERVER_INFO,
  TOOL_DEFINITIONS,
  MAX_FRAME_BYTES,
  MAX_BATCH_SIZE,
  MAX_SESSIONS,
  resolveTuningInput,
  createFrameParser,
  createMcpServer,
  startStdioServer,
} = require(SERVER_PATH);
const { runCli } = require(CLI_PATH);

const EXPECTED_TOOLS = [
  'genmu_open_score',
  'genmu_get_overview',
  'genmu_read_bars',
  'genmu_patch_bars',
  'genmu_validate_fingering',
  'genmu_infer_tuning_capo',
  'genmu_optimize_fingering',
  'genmu_analyze_reference_audio',
  'genmu_render_segment',
  'genmu_diff_audio',
  'genmu_export_score',
];

function createMockEnv(tmpDir) {
  const stats = {
    createRendererCalls: 0,
    renderSegmentCalls: [],
    rendererCloseCalls: 0,
    diffAudioCalls: [],
    savedFiles: [],
    analyzeCalls: [],
    inferCalls: [],
    optimizeCalls: [],
  };

  function makeProject(opts = {}) {
    return {
      format: 'genmu2',
      title: opts.title || 'Untitled Mock',
      bpm: opts.bpm || 100,
      tuning: opts.tuning || [64, 59, 55, 50, 45, 40],
      capo: opts.capo || 0,
      capos: opts.capos || undefined,
      activeTrack: 0,
      tracks: [
        {
          id: 'tr_1',
          name: 'Acoustic Guitar',
          kind: 'guitar',
          tuning: opts.tuning || [64, 59, 55, 50, 45, 40],
          capo: opts.capo || 0,
          bars: Array.from({ length: opts.bars || 4 }, (_, i) => ({
            n: (opts.timeSig && opts.timeSig[0]) || 4,
            d: (opts.timeSig && opts.timeSig[1]) || 4,
            len: 3840,
            cols: i === 0 ? { 0: { mode: 'pick', v: 80, f: [0, null, null, null, null, 0] } } : {},
            name: i === 0 ? 'Intro' : '',
            hits: [],
          })),
        },
      ],
    };
  }

  const deps = {
    loadGenmuCore() {
      return {
        exportMusicXML(project) {
          const safeTitle = String(project.title || 'Untitled').replace(/[<>&]/g, '');
          return `<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>${safeTitle}</work-title></work></score-partwise>\n`;
        },
      };
    },
    loadScoreFile(filePath) {
      if (!fs.existsSync(filePath)) {
        throw new Error(`Score file not found: ${filePath}`);
      }
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    },
    saveScoreFile(project, filePath) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(project, null, 2), 'utf8');
      stats.savedFiles.push(filePath);
    },
    createBlankScore(opts = {}) {
      return makeProject(opts);
    },
    getScoreOverview(project) {
      const tr = project.tracks[0];
      return {
        title: project.title,
        format: project.format,
        bpm: project.bpm,
        trackCount: project.tracks.length,
        activeTrack: project.activeTrack || 0,
        tracks: project.tracks.map((t, index) => ({
          index,
          id: t.id,
          name: t.name,
          kind: t.kind,
          tuning: t.tuning,
          tuningName: t.tuning.join(',') === '62,57,55,50,45,38' ? 'DADGAD' : 'Standard',
          capo: t.capo || 0,
          capos: project.capos || [t.capo || 0, t.capo || 0, t.capo || 0, t.capo || 0, t.capo || 0, t.capo || 0],
          capoLabel: t.capo ? `Capo ${t.capo}` : 'No Capo',
          volume: 85,
          pan: 0,
          mute: false,
          solo: false,
        })),
        barCount: tr.bars.length,
        sections: tr.bars
          .map((b, i) => (b.name ? { bar: i + 1, name: b.name } : null))
          .filter(Boolean),
        meterIssues: [],
        barsSummary: tr.bars.map((b, i) => ({
          bar: i + 1,
          timeSig: [b.n, b.d],
          tempo: project.bpm,
          section: b.name || '',
          capo: null,
          noteCount: Object.keys(b.cols || {}).length,
          hitCount: (b.hits || []).length,
          chordName: '',
          techniques: [],
        })),
      };
    },
    readBars(project, { fromBar = 1, toBar, trackIndex = 0 } = {}) {
      const tr = project.tracks[trackIndex] || project.tracks[0];
      const start = Math.max(1, fromBar);
      const end = Math.min(tr.bars.length, toBar || tr.bars.length);
      const bars = [];
      for (let i = start; i <= end; i++) {
        const b = tr.bars[i - 1];
        const beats = Object.entries(b.cols || {}).map(([tickStr, col]) => ({
          tick: Number(tickStr),
          beat: Number(tickStr) / 960 + 1,
          len: 480,
          rest: false,
          mode: col.mode || 'pick',
          velocity: col.v || 80,
          notes: (col.f || [])
            .map((f, s) =>
              f === null || f === undefined
                ? null
                : { s, f, midi: (tr.tuning[s] || 40) + f, note: `M${(tr.tuning[s] || 40) + f}`, fx: {} }
            )
            .filter(Boolean),
          hits: b.hits || [],
          annotation: '',
        }));
        bars.push({
          bar: i,
          timeSig: [b.n, b.d],
          len: b.len,
          tempo: project.bpm,
          section: b.name || '',
          capo: null,
          repeatStart: false,
          repeatEnd: 0,
          ending: '',
          meterOk: true,
          beats,
        });
      }
      return {
        trackIndex,
        trackName: tr.name,
        kind: tr.kind,
        tuning: tr.tuning,
        capo: tr.capo || 0,
        capos: [0, 0, 0, 0, 0, 0],
        fromBar: start,
        toBar: end,
        bars,
      };
    },
    patchBars(project, ops, { trackIndex = 0 } = {}) {
      const next = JSON.parse(JSON.stringify(project));
      const tr = next.tracks[trackIndex] || next.tracks[0];
      const errors = [];
      for (const op of ops) {
        if (op.op === 'set_note') {
          if (op.bar < 1 || op.bar > tr.bars.length || op.fret < 0 || op.fret > 24) {
            errors.push(`Invalid set_note bar=${op.bar} fret=${op.fret}`);
            continue;
          }
          const tick = op.tick !== undefined ? op.tick : Math.round(((op.beat || 1) - 1) * 960);
          const b = tr.bars[op.bar - 1];
          if (!b.cols[tick]) b.cols[tick] = { mode: op.mode || 'pick', v: op.velocity || 80, f: Array(6).fill(null) };
          b.cols[tick].f[op.string] = op.fret;
        } else if (op.op === 'set_bar_meta') {
          const b = tr.bars[op.bar - 1];
          if (!b) {
            errors.push(`Bar out of range: ${op.bar}`);
            continue;
          }
          if (op.section !== undefined) b.name = op.section;
        } else {
          errors.push(`Unsupported mock op: ${op.op}`);
        }
      }
      if (errors.length) {
        return { ok: false, errors };
      }
      return {
        ok: true,
        applied: ops.length,
        project: next,
        meterIssues: [],
        warnings: [],
      };
    },
    validateFingering(project, { fromBar = 1, toBar } = {}) {
      const tr = project.tracks[0];
      const issues = [];
      const end = Math.min(tr.bars.length, toBar || tr.bars.length);
      for (let i = fromBar; i <= end; i++) {
        for (const [tickStr, col] of Object.entries(tr.bars[i - 1].cols || {})) {
          const fretted = (col.f || []).filter((f) => typeof f === 'number' && f > 0);
          if (fretted.length >= 2) {
            const span = Math.max(...fretted) - Math.min(...fretted);
            if (span >= 6) {
              issues.push({
                severity: 'error',
                code: 'IMPOSSIBLE_SPAN',
                bar: i,
                tick: Number(tickStr),
                message: `Span ${span} exceeds physical limit`,
                suggestion: 'Move high note to adjacent string',
              });
            }
          }
        }
      }
      const errorCount = issues.filter((x) => x.severity === 'error').length;
      return {
        ok: errorCount === 0,
        errorCount,
        warningCount: 0,
        score: errorCount === 0 ? 100 : 40,
        issues,
      };
    },
    inferTuningAndCapo(input, opts = {}) {
      stats.inferCalls.push({ isArray: Array.isArray(input), opts });
      return {
        candidates: [
          {
            tuningName: 'DADGAD',
            tuning: [62, 57, 55, 50, 45, 38],
            capo: 0,
            capos: [0, 0, 0, 0, 0, 0],
            capoLabel: 'No Capo',
            score: 96.4,
            bassCoverage: 1,
            openStringRatio: 0.67,
            avgFret: 1.5,
            unplayableCount: 0,
          },
        ],
      };
    },
    optimizeFingering(beats, opts = {}) {
      stats.optimizeCalls.push({ beats, opts });
      return {
        totalCost: 1.25,
        beats: beats.map((b) => ({
          tick: b.tick || 0,
          notes: (b.notes || []).map((n) => ({
            midi: n.midi,
            s: n.midi < 48 ? 5 : 0,
            f: 0,
            altPositions: [{ s: 4, f: 5 }],
          })),
        })),
      };
    },
    readWav() {
      return {
        sampleRate: 48000,
        channels: 2,
        frames: 4800,
        mono: new Float32Array(4800),
        stereo: [new Float32Array(4800), new Float32Array(4800)],
        durationSec: 0.1,
      };
    },
    writeWav(filePath) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, Buffer.from('RIFFMOCKWAVE'));
    },
    async createRenderer() {
      stats.createRendererCalls++;
      return {
        async renderSegment(project, opts = {}) {
          stats.renderSegmentCalls.push({ title: project.title, opts });
          if (opts.outWavPath) {
            fs.mkdirSync(path.dirname(opts.outWavPath), { recursive: true });
            fs.writeFileSync(opts.outWavPath, Buffer.from('RIFFMOCKWOOD228'));
          }
          return {
            wavPath: opts.outWavPath || null,
            sampleRate: 48000,
            durationSec: 2.4,
            startSec: 0,
            endSec: 2.4,
            mono: new Float32Array(48000),
            stereo: [new Float32Array(48000), new Float32Array(48000)],
            eventCount: 14,
          };
        },
        async close() {
          stats.rendererCloseCalls++;
        },
      };
    },
    async analyzeReferenceAudio(wavPath, opts = {}) {
      stats.analyzeCalls.push({ wavPath, opts });
      return {
        durationSec: 4.8,
        sampleRate: 48000,
        estimatedBpm: opts.bpmHint || 104,
        beatsSec: [0, 0.577, 1.154, 1.731],
        onsets: [{ timeSec: 0.01, strength: 0.92 }],
        pitchEvents: [
          { timeSec: 0.01, durationSec: 0.5, midi: 38, note: 'D2', strength: 0.95, harmonicScore: 0.12 },
          { timeSec: 0.01, durationSec: 0.5, midi: 62, note: 'D4', strength: 0.88, harmonicScore: 0.21 },
        ],
        percussionCandidates: [{ timeSec: 0.58, kind: 'pm', energyDb: -18.2, peakHz: 84 }],
        summary: '2 pitch events, 1 PM hit',
      };
    },
    async diffAudio(refInput, synthInput, opts = {}) {
      stats.diffAudioCalls.push({ refInput, synthInput, opts });
      const autoRendered = Boolean(synthInput && typeof synthInput === 'object' && synthInput.mono instanceof Float32Array);
      return {
        detectedOffsetMs: 4.5,
        alignmentCorrelation: 0.97,
        metrics: {
          pitchF1: 0.91,
          pitchPrecision: 0.93,
          pitchRecall: 0.89,
          onsetF1: 0.94,
          spectralCosine: 0.92,
          loudnessDiffDb: -0.6,
          overallScore: 91.5,
        },
        missingPitches: [{ timeSec: 1.2, bar: 1, beat: 3, midi: 69, note: 'A4', refDb: -22, synthDb: -60, diffDb: 38 }],
        extraPitches: [],
        techniqueHints: [{ timeSec: 0.58, bar: 1, beat: 2, kind: 'missing_pm', confidence: 0.86, detail: 'Add PM palm kick' }],
        perBar: [{ bar: opts.fromBar || 1, startSec: 0, endSec: 2.4, pitchF1: 0.91, spectralCosine: 0.92, missingCount: 1, extraCount: 0, hintCount: 1 }],
        nextActions: ['Bar 1 beat 3: add missing A4 (MIDI 69)', 'Bar 1 beat 2: add PM palm kick'],
        _mockSawInMemoryPcm: autoRendered,
      };
    },
  };

  // Seed a mock score file on disk
  const seedScorePath = path.join(tmpDir, 'seed.genmu.json');
  fs.writeFileSync(seedScorePath, JSON.stringify(makeProject({ title: '暮色里的风', bpm: 92, bars: 4 }), null, 2), 'utf8');
  const refWavPath = path.join(tmpDir, 'ref.wav');
  fs.writeFileSync(refWavPath, Buffer.from('RIFFREFMOCK'));
  const synthWavPath = path.join(tmpDir, 'synth.wav');
  fs.writeFileSync(synthWavPath, Buffer.from('RIFFSYNTHMOCK'));

  return { deps, stats, seedScorePath, refWavPath, synthWavPath };
}

function encodeContentLength(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.from(`Content-Length: ${body.length}\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n`, 'ascii');
  return Buffer.concat([header, body]);
}

function createLineReader(stream) {
  let buf = '';
  const queue = [];
  const waiters = [];

  stream.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      const parsed = JSON.parse(line);
      if (waiters.length) {
        waiters.shift().resolve(parsed);
      } else {
        queue.push(parsed);
      }
    }
  });

  return {
    next(timeoutMs = 5000) {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const i = waiters.findIndex((w) => w.resolve === resolve);
          if (i !== -1) waiters.splice(i, 1);
          reject(new Error(`Timed out after ${timeoutMs}ms waiting for JSON-RPC response`));
        }, timeoutMs);
        waiters.push({
          resolve: (val) => {
            clearTimeout(timer);
            resolve(val);
          },
        });
      });
    },
    pendingCount: () => queue.length,
  };
}

async function testFrameParser() {
  const messages = [];
  const errors = [];
  const parser = createFrameParser(
    (m) => messages.push(m),
    (e) => errors.push(e)
  );

  // Mix newline-delimited, UTF-8 multi-byte Content-Length, and tiny split chunks (3 bytes each)
  const msg1 = { jsonrpc: '2.0', id: 1, method: 'ping' };
  const msg2 = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'genmu_open_score', arguments: { title: '暮色里的风 弦木' } } };
  const msg3 = { jsonrpc: '2.0', id: 3, method: 'tools/list' };

  const combined = Buffer.concat([
    Buffer.from(`${JSON.stringify(msg1)}\n\n`, 'utf8'),
    encodeContentLength(msg2),
    Buffer.from('\r\n{invalid json}\n', 'utf8'),
    Buffer.from(JSON.stringify(msg3), 'utf8'), // no trailing newline -> flushed at end()
  ]);

  for (let i = 0; i < combined.length; i += 3) {
    parser.push(combined.subarray(i, i + 3));
  }
  parser.end();

  assert.equal(messages.length, 3, 'Expected 3 parsed messages across mixed framing & 3-byte chunks');
  assert.deepEqual(messages[0], msg1);
  assert.deepEqual(messages[1], msg2);
  assert.deepEqual(messages[2], msg3);
  assert.equal(errors.length, 1, 'Expected 1 parse error for malformed JSON line');
  console.log('PASS [1/4] Dual-mode frame parser (newline + UTF-8 Content-Length + 3-byte chunking)');
}

async function testMcpProtocolAndAll11Tools(tmpDir) {
  const { deps, stats, seedScorePath, refWavPath, synthWavPath } = createMockEnv(tmpDir);

  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();
  const errChunks = [];
  const errStream = new PassThrough();
  errStream.on('data', (c) => errChunks.push(c.toString('utf8')));

  const handle = startStdioServer({
    deps,
    rootDir: tmpDir,
    input: clientToServer,
    output: serverToClient,
    stderr: errStream,
    installSignals: false,
  });
  const reader = createLineReader(serverToClient);

  let reqId = 1;
  async function rpc(method, params, { contentLength = false } = {}) {
    const id = reqId++;
    const payload = { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) };
    if (contentLength) {
      clientToServer.write(encodeContentLength(payload));
    } else {
      clientToServer.write(`${JSON.stringify(payload)}\n`);
    }
    const res = await reader.next();
    assert.equal(res.jsonrpc, '2.0');
    assert.equal(res.id, id);
    return res;
  }

  async function callTool(name, args, opts) {
    const res = await rpc('tools/call', { name, arguments: args }, opts);
    assert.ok(res.result, `tools/call ${name} returned JSON-RPC error: ${JSON.stringify(res.error)}`);
    assert.ok(Array.isArray(res.result.content) && res.result.content[0].type === 'text');
    const parsed = JSON.parse(res.result.content[0].text);
    return { isError: Boolean(res.result.isError), data: parsed };
  }

  // 1. Handshake: initialize -> notifications/initialized -> ping
  const initRes = await rpc('initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '1.0' } });
  assert.deepEqual(initRes.result.serverInfo, SERVER_INFO);
  assert.equal(initRes.result.protocolVersion, '2025-03-26');
  assert.deepEqual(initRes.result.capabilities, { tools: {} });

  // Notification MUST NOT produce a response
  clientToServer.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  const pingRes = await rpc('ping', undefined, { contentLength: true });
  assert.deepEqual(pingRes.result, {});

  // 2. tools/list: exact 11 tools + valid JSON Schemas
  const listRes = await rpc('tools/list');
  assert.equal(listRes.result.tools.length, 11, 'Expected exactly 11 MCP tools');
  assert.deepEqual(
    listRes.result.tools.map((t) => t.name),
    EXPECTED_TOOLS
  );
  for (const tool of listRes.result.tools) {
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length > 10);
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(typeof tool.inputSchema.properties, 'object');
  }

  // 3. Protocol error checks (unknown method, unknown tool, parse error)
  const badMethod = await rpc('unknown/method');
  assert.equal(badMethod.error.code, -32601);
  const badTool = await rpc('tools/call', { name: 'genmu_nonexistent', arguments: {} });
  assert.equal(badTool.error.code, -32602);
  clientToServer.write('not valid json\n');
  const parseErr = await reader.next();
  assert.equal(parseErr.error.code, -32700);

  // 4. Error when no active session yet
  const noSession = await callTool('genmu_get_overview', {});
  assert.equal(noSession.isError, true);
  assert.match(noSession.data.error, /No active score/);

  // 5. Tool 1: genmu_open_score (createBlank + DADGAD string tuning -> default session; filePath -> named session 's2')
  const openBlank = await callTool('genmu_open_score', {
    createBlank: true,
    title: 'AI Draft',
    bpm: 108,
    tuning: 'DADGAD',
    capo: 2,
    bars: 4,
    timeSig: [4, 4],
  });
  assert.equal(openBlank.isError, false);
  assert.equal(openBlank.data.sessionId, 'default');
  assert.equal(openBlank.data.dirty, true);
  assert.deepEqual(openBlank.data.overview.tracks[0].tuning, [62, 57, 55, 50, 45, 38]);

  const openFile = await callTool('genmu_open_score', { filePath: seedScorePath, sessionId: 's2' });
  assert.equal(openFile.isError, false);
  assert.equal(openFile.data.sessionId, 's2');
  assert.equal(openFile.data.overview.title, '暮色里的风');

  // 6. Tool 2: genmu_get_overview (verify one-shot filePath does NOT clobber dirty default session!)
  const oneShotOverview = await callTool('genmu_get_overview', { filePath: seedScorePath });
  assert.equal(oneShotOverview.isError, false);
  assert.equal(oneShotOverview.data.overview.title, '暮色里的风');
  const defaultStillIntact = await callTool('genmu_get_overview', {});
  assert.equal(defaultStillIntact.data.overview.title, 'AI Draft');

  // 7. Tool 3: genmu_read_bars
  const readRes = await callTool('genmu_read_bars', { sessionId: 's2', fromBar: 1, toBar: 2, trackIndex: 0 });
  assert.equal(readRes.isError, false);
  assert.equal(readRes.data.bars.length, 2);
  assert.equal(readRes.data.bars[0].bar, 1);

  // 8. Tool 4: genmu_patch_bars (happy path, invalid rollback, save=true)
  const patchFail = await callTool('genmu_patch_bars', {
    sessionId: 's2',
    ops: [{ op: 'set_note', bar: 1, beat: 1, string: 0, fret: 99 }],
  });
  assert.equal(patchFail.isError, true);
  assert.ok(Array.isArray(patchFail.data.errors) && patchFail.data.errors.length === 1);

  const patchSaveNoPath = await callTool('genmu_patch_bars', {
    sessionId: 'default',
    ops: [{ op: 'set_note', bar: 1, beat: 2, string: 0, fret: 5 }],
    save: true,
  });
  assert.equal(patchSaveNoPath.isError, true);

  const patchOk = await callTool('genmu_patch_bars', {
    sessionId: 's2',
    ops: [
      { op: 'set_note', bar: 1, beat: 2, string: 0, fret: 12 },
      { op: 'set_bar_meta', bar: 2, section: 'Verse A' },
    ],
    save: true,
  });
  assert.equal(patchOk.isError, false);
  assert.equal(patchOk.data.applied, 2);
  assert.equal(patchOk.data.saved, true);
  assert.equal(patchOk.data.dirty, false);
  assert.equal(stats.savedFiles.length, 1);

  // 9. Tool 5: genmu_validate_fingering (clean vs impossible span)
  const valOk = await callTool('genmu_validate_fingering', { sessionId: 's2', fromBar: 1, toBar: 2 });
  assert.equal(valOk.isError, false);
  assert.equal(valOk.data.ok, true);

  await callTool('genmu_patch_bars', {
    sessionId: 'default',
    ops: [
      { op: 'set_note', bar: 2, beat: 1, string: 5, fret: 1 },
      { op: 'set_note', bar: 2, beat: 1, string: 0, fret: 10 },
    ],
  });
  const valBad = await callTool('genmu_validate_fingering', { sessionId: 'default', fromBar: 2, toBar: 2 });
  assert.equal(valBad.isError, false);
  assert.equal(valBad.data.ok, false);
  assert.equal(valBad.data.issues[0].code, 'IMPOSSIBLE_SPAN');

  // 10. Tool 6: genmu_infer_tuning_capo (session, pitchEvents, and .wav auto-analysis)
  const inferSession = await callTool('genmu_infer_tuning_capo', { sessionId: 's2', topK: 3 });
  assert.equal(inferSession.isError, false);
  assert.equal(inferSession.data.candidates[0].tuningName, 'DADGAD');

  const inferEvents = await callTool('genmu_infer_tuning_capo', {
    pitchEvents: [{ midi: 38 }, { midi: 62 }],
    allowSpiderCapo: false,
    topK: 2,
  });
  assert.equal(inferEvents.isError, false);
  assert.equal(inferEvents.data.source, 'pitchEvents');

  const inferWav = await callTool('genmu_infer_tuning_capo', { filePath: refWavPath });
  assert.equal(inferWav.isError, false);
  assert.match(inferWav.data.source, /^wav:/);

  // 11. Tool 7: genmu_optimize_fingering
  const optRes = await callTool('genmu_optimize_fingering', {
    beats: [{ tick: 0, notes: [{ midi: 38 }, { midi: 62 }] }],
    tuning: 'DADGAD',
    capos: [0, 0, 0, 0, 0, 0],
    maxSpan: 5,
    preferOpenStrings: true,
  });
  assert.equal(optRes.isError, false);
  assert.equal(optRes.data.beats.length, 1);
  assert.deepEqual(stats.optimizeCalls[0].opts.tuning, [62, 57, 55, 50, 45, 38]);

  // 12. Tool 8: genmu_analyze_reference_audio
  const analyzeRes = await callTool('genmu_analyze_reference_audio', {
    wavPath: refWavPath,
    bpmHint: 112,
    minMidi: 36,
    maxMidi: 96,
    hopMs: 20,
  });
  assert.equal(analyzeRes.isError, false);
  assert.equal(analyzeRes.data.estimatedBpm, 112);
  assert.equal(analyzeRes.data.pitchEvents.length, 2);

  // 13. Tool 9: genmu_render_segment (verify PCM stripped & warm renderer created ONCE)
  const renderOut = path.join(tmpDir, 'seg.wav');
  const render1 = await callTool('genmu_render_segment', {
    sessionId: 's2',
    fromBar: 1,
    toBar: 2,
    outWavPath: renderOut,
    padTailSec: 0.4,
  });
  assert.equal(render1.isError, false);
  assert.equal(render1.data.wavPath, renderOut);
  assert.equal(render1.data.mono, undefined, 'Raw Float32Array mono MUST NOT leak into JSON response');
  assert.equal(render1.data.stereo, undefined, 'Raw Float32Array stereo MUST NOT leak into JSON response');
  assert.ok(fs.existsSync(renderOut));
  assert.equal(stats.createRendererCalls, 1);

  // 14. Tool 10: genmu_diff_audio (auto-render via warm wood228 in ONE tool call + direct wav-vs-wav)
  const diffAuto = await callTool('genmu_diff_audio', {
    refWavPath,
    sessionId: 's2',
    fromBar: 1,
    toBar: 2,
    autoAlign: true,
    maxLagMs: 400,
  });
  assert.equal(diffAuto.isError, false);
  assert.equal(diffAuto.data.synthSource, 'auto_rendered_wood228');
  assert.equal(diffAuto.data._mockSawInMemoryPcm, true, 'Auto-render should pass in-memory PCM directly to diffAudio');
  assert.equal(diffAuto.data.metrics.overallScore, 91.5);
  assert.equal(diffAuto.data.render.eventCount, 14);
  assert.equal(stats.createRendererCalls, 1, 'Warm renderer MUST be reused across render_segment and diff_audio');
  assert.equal(stats.renderSegmentCalls.length, 2);

  const diffWav = await callTool('genmu_diff_audio', {
    refWavPath,
    synthWavPath,
    autoAlign: false,
  });
  assert.equal(diffWav.isError, false);
  assert.equal(diffWav.data.synthSource, synthWavPath);
  assert.equal(diffWav.data._mockSawInMemoryPcm, false);
  assert.equal(stats.renderSegmentCalls.length, 2, 'Direct synthWavPath diff MUST NOT invoke renderer');

  // 15. Tool 11: genmu_export_score (genmu.json + musicxml)
  const outJson = path.join(tmpDir, 'exported.genmu.json');
  const outXml = path.join(tmpDir, 'exported.musicxml');
  const expJson = await callTool('genmu_export_score', { sessionId: 's2', outPath: outJson, format: 'genmu.json' });
  assert.equal(expJson.isError, false);
  assert.ok(fs.existsSync(outJson));

  const expXml = await callTool('genmu_export_score', { sessionId: 's2', outPath: outXml, format: 'musicxml' });
  assert.equal(expXml.isError, false);
  assert.ok(fs.existsSync(outXml));
  assert.match(fs.readFileSync(outXml, 'utf8'), /<score-partwise version="4\.0">/);

  // Pipelined async request followed immediately by stdin EOF must still flush its response before renderer close!
  const finalReqId = reqId++;
  clientToServer.write(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: finalReqId,
      method: 'tools/call',
      params: { name: 'genmu_render_segment', arguments: { sessionId: 's2', fromBar: 1, toBar: 1 } },
    })}\n`
  );
  clientToServer.end();
  const finalRes = await reader.next();
  assert.equal(finalRes.id, finalReqId);
  assert.equal(Boolean(finalRes.result.isError), false);
  await handle.done;
  assert.equal(stats.rendererCloseCalls, 1, 'Warm renderer MUST be closed cleanly on stdin EOF');

  console.log('PASS [2/4] MCP protocol, all 11 tools, session state, warm renderer reuse & EOF cleanup');
}

function runChildProcess(scriptPath, args, { stdinData, timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: ROOT,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Child timed out: ${scriptPath} ${args.join(' ')}`));
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });

    if (stdinData !== undefined) {
      child.stdin.write(stdinData);
    }
    child.stdin.end();
  });
}

async function testRealChildProcessStdioAndCli(tmpDir) {
  // 1. Real child process MCP stdio handshake (mixed newline + Content-Length)
  const payload = Buffer.concat([
    Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })}\n`, 'utf8'),
    Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`, 'utf8'),
    encodeContentLength({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' })}\n`, 'utf8'),
    Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'genmu_open_score', arguments: {} } })}\n`, 'utf8'),
  ]);

  const srvProc = await runChildProcess(SERVER_PATH, [], { stdinData: payload });
  assert.equal(srvProc.code, 0, `MCP child exited with ${srvProc.code}; stderr=${srvProc.stderr}`);
  const lines = srvProc.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.equal(lines.length, 4, `Expected 4 JSON-RPC responses on stdout, got ${lines.length}`);
  assert.equal(lines[0].result.serverInfo.name, 'genmu-mcp');
  assert.equal(lines[0].result.serverInfo.version, require('../package.json').version);
  assert.deepEqual(lines[1].result, {});
  assert.equal(lines[2].result.tools.length, 11);
  assert.equal(lines[3].result.isError, true, 'Missing filePath/createBlank should return graceful tool error without crashing');

  // 2. Real child process CLI --help, subcommand --help, bad command exit code, and `genmu-cli mcp`
  const helpProc = await runChildProcess(CLI_PATH, ['--help']);
  assert.equal(helpProc.code, 0);
  for (const sub of ['overview', 'read', 'patch', 'validate', 'infer-tuning', 'optimize', 'analyze-audio', 'render', 'diff', 'export', 'mcp']) {
    assert.ok(helpProc.stdout.includes(sub), `CLI --help missing subcommand "${sub}"`);
  }

  const subHelpProc = await runChildProcess(CLI_PATH, ['diff', '--help']);
  assert.equal(subHelpProc.code, 0);
  assert.match(subHelpProc.stdout, /genmu-cli diff/);

  const badCmdProc = await runChildProcess(CLI_PATH, ['not-a-command']);
  assert.notEqual(badCmdProc.code, 0, 'Unknown CLI command must exit non-zero');

  const cliMcpProc = await runChildProcess(CLI_PATH, ['mcp'], {
    stdinData: Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' })}\n`, 'utf8'),
  });
  assert.equal(cliMcpProc.code, 0, `genmu-cli mcp failed: ${cliMcpProc.stderr}`);
  const cliMcpRes = JSON.parse(cliMcpProc.stdout.trim());
  assert.equal(cliMcpRes.id, 10);
  assert.deepEqual(cliMcpRes.result, {});

  // 3. In-process CLI subcommands with mock deps (all 10 non-mcp subcommands + --json + error paths)
  const { deps, stats, seedScorePath, refWavPath, synthWavPath } = createMockEnv(tmpDir);

  async function execCli(args) {
    let out = '';
    let err = '';
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    stdout.on('data', (c) => (out += c.toString('utf8')));
    stderr.on('data', (c) => (err += c.toString('utf8')));
    const code = await runCli(args, { deps, stdout, stderr });
    return { code, stdout: out, stderr: err };
  }

  // overview (human + --json)
  const rOverview = await execCli(['overview', seedScorePath, '--json']);
  assert.equal(rOverview.code, 0);
  assert.equal(JSON.parse(rOverview.stdout).title, '暮色里的风');
  const rOverviewHuman = await execCli(['overview', seedScorePath]);
  assert.equal(rOverviewHuman.code, 0);
  assert.match(rOverviewHuman.stdout, /Title:/);

  // read
  const rRead = await execCli(['read', seedScorePath, '--from', '1', '--to', '2', '--track', '0', '--json']);
  assert.equal(rRead.code, 0);
  assert.equal(JSON.parse(rRead.stdout).bars.length, 2);

  // patch (inline JSON dry-run + file --out)
  const rPatchDry = await execCli([
    'patch',
    seedScorePath,
    '--ops',
    '[{"op":"set_note","bar":1,"beat":2,"string":0,"fret":7}]',
    '--json',
  ]);
  assert.equal(rPatchDry.code, 0);
  assert.equal(JSON.parse(rPatchDry.stdout).saved, false);

  const opsFile = path.join(tmpDir, 'ops.json');
  fs.writeFileSync(opsFile, JSON.stringify([{ op: 'set_note', bar: 1, beat: 2, string: 0, fret: 7 }]), 'utf8');
  const patchedOut = path.join(tmpDir, 'patched.genmu.json');
  const rPatchOut = await execCli(['patch', seedScorePath, '--ops', opsFile, '--out', patchedOut, '--json']);
  assert.equal(rPatchOut.code, 0);
  assert.equal(JSON.parse(rPatchOut.stdout).saved, true);
  assert.ok(fs.existsSync(patchedOut));

  // patch --in-place + mutual exclusion check
  const rPatchInPlace = await execCli(['patch', patchedOut, '--ops', opsFile, '--in-place']);
  assert.equal(rPatchInPlace.code, 0);
  assert.match(rPatchInPlace.stdout, /Patched 1 op/);
  const rPatchConflict = await execCli(['patch', patchedOut, '--ops', opsFile, '--in-place', '--out', patchedOut]);
  assert.equal(rPatchConflict.code, 1);

  // validate (pass -> exit 0, impossible span -> exit 2)
  const rVal = await execCli(['validate', seedScorePath, '--from', '1', '--to', '4', '--json']);
  assert.equal(rVal.code, 0);
  assert.equal(JSON.parse(rVal.stdout).ok, true);

  const badSpanPath = path.join(tmpDir, 'bad-span.genmu.json');
  await execCli([
    'patch',
    seedScorePath,
    '--ops',
    '[{"op":"set_note","bar":2,"beat":1,"string":5,"fret":1},{"op":"set_note","bar":2,"beat":1,"string":0,"fret":10}]',
    '--out',
    badSpanPath,
  ]);
  const rValFail = await execCli(['validate', badSpanPath]);
  assert.equal(rValFail.code, 2, 'validate should exit 2 when playability errors exist');
  assert.match(rValFail.stdout, /IMPOSSIBLE_SPAN/);

  // Human-readable output checks on read, infer-tuning, optimize, analyze-audio, render, diff, export
  assert.equal((await execCli(['read', seedScorePath, '--from', '1', '--to', '1'])).code, 0);
  assert.equal((await execCli(['infer-tuning', seedScorePath])).code, 0);
  assert.equal((await execCli(['optimize', '--beats', '[{"tick":0,"notes":[{"midi":38}]}]', '--tuning', 'DADGAD'])).code, 0);
  assert.equal((await execCli(['analyze-audio', refWavPath])).code, 0);
  assert.equal((await execCli(['diff', refWavPath, synthWavPath])).code, 0);

  // infer-tuning (score & wav)
  const rInferScore = await execCli(['infer-tuning', seedScorePath, '--no-spider', '--top', '3', '--json']);
  assert.equal(rInferScore.code, 0);
  assert.equal(JSON.parse(rInferScore.stdout).candidates[0].tuningName, 'DADGAD');

  const rInferWav = await execCli(['infer-tuning', refWavPath, '--json']);
  assert.equal(rInferWav.code, 0);

  // optimize
  const rOpt = await execCli([
    'optimize',
    '--beats',
    '[{"tick":0,"notes":[{"midi":38},{"midi":62}]}]',
    '--tuning',
    'DADGAD',
    '--capo',
    '2',
    '--json',
  ]);
  assert.equal(rOpt.code, 0);
  assert.equal(JSON.parse(rOpt.stdout).beats.length, 1);

  // analyze-audio
  const rAnalyze = await execCli(['analyze-audio', refWavPath, '--bpm', '118', '--json']);
  assert.equal(rAnalyze.code, 0);
  assert.equal(JSON.parse(rAnalyze.stdout).estimatedBpm, 118);

  // render
  const cliRenderOut = path.join(tmpDir, 'cli-render.wav');
  const rRender = await execCli(['render', seedScorePath, '--out', cliRenderOut, '--from', '1', '--to', '2', '--json']);
  assert.equal(rRender.code, 0);
  assert.ok(fs.existsSync(cliRenderOut));
  assert.equal(stats.rendererCloseCalls, 1, 'CLI render MUST close renderer before returning');

  // diff (ref.wav vs score auto-render + ref.wav vs synth.wav)
  const rDiffScore = await execCli(['diff', refWavPath, seedScorePath, '--from', '1', '--to', '2', '--json']);
  assert.equal(rDiffScore.code, 0);
  assert.equal(JSON.parse(rDiffScore.stdout)._mockSawInMemoryPcm, true);
  assert.equal(stats.rendererCloseCalls, 2, 'CLI diff auto-render MUST close renderer before returning');

  const rDiffWav = await execCli(['diff', refWavPath, synthWavPath, '--json']);
  assert.equal(rDiffWav.code, 0);
  assert.equal(JSON.parse(rDiffWav.stdout)._mockSawInMemoryPcm, false);

  // export (musicxml + genmu.json)
  const cliXmlOut = path.join(tmpDir, 'cli-out.musicxml');
  const rExport = await execCli(['export', seedScorePath, '--out', cliXmlOut, '--format', 'musicxml', '--json']);
  assert.equal(rExport.code, 0);
  assert.ok(fs.existsSync(cliXmlOut));

  // Missing required args must exit non-zero
  const rMissing = await execCli(['patch', seedScorePath]);
  assert.equal(rMissing.code, 1);
  assert.match(rMissing.stderr, /--ops/);

  console.log('PASS [3/4] Real child-process MCP stdio & full headless CLI suite');
}

async function testLiveRealEngineIfPresent(tmpDir) {
  const aiFiles = [
    'packages/ai/runtime.js',
    'packages/ai/score-patch.js',
    'packages/ai/fretboard-solver.js',
    'packages/ai/render-offline.js',
    'packages/ai/audio-diff.js',
  ];
  const missing = aiFiles.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  if (missing.length > 0) {
    console.log(`SKIP [4/4] Live real-engine integration (packages/ai/* not yet merged: ${missing.length} missing)`);
    return;
  }

  // Real unmocked MCP server end-to-end test!
  const srv = createMcpServer({
    rootDir: tmpDir,
    logger: () => {},
  });
  try {
    const open = await srv.callTool('genmu_open_score', {
      createBlank: true,
      title: 'Live Integration Test',
      bpm: 100,
      tuning: 'DADGAD',
      bars: 2,
      timeSig: [4, 4],
    });
    assert.equal(Boolean(open.isError), false, open.content[0].text);

    const patch = await srv.callTool('genmu_patch_bars', {
      ops: [
        { op: 'set_note', bar: 1, beat: 1, string: 5, fret: 0, len: 960 },
        { op: 'set_note', bar: 1, beat: 1, string: 0, fret: 0, len: 960 },
        { op: 'set_note', bar: 1, beat: 2, string: 0, fret: 12, len: 960 },
        { op: 'set_technique', bar: 1, beat: 2, string: 0, technique: 'nh', enabled: true },
        { op: 'set_hit', bar: 1, beat: 3, kind: 'pm', velocity: 85 },
      ],
    });
    assert.equal(Boolean(patch.isError), false, patch.content[0].text);

    const read = await srv.callTool('genmu_read_bars', { fromBar: 1, toBar: 2 });
    assert.equal(Boolean(read.isError), false, read.content[0].text);

    const val = await srv.callTool('genmu_validate_fingering', { fromBar: 1, toBar: 2 });
    assert.equal(Boolean(val.isError), false, val.content[0].text);

    const infer = await srv.callTool('genmu_infer_tuning_capo', { topK: 5 });
    assert.equal(Boolean(infer.isError), false, infer.content[0].text);

    const opt = await srv.callTool('genmu_optimize_fingering', {
      beats: [{ tick: 0, notes: [{ midi: 38 }, { midi: 62 }] }],
      tuning: 'DADGAD',
    });
    assert.equal(Boolean(opt.isError), false, opt.content[0].text);

    const liveJson = path.join(tmpDir, 'live.genmu.json');
    const liveXml = path.join(tmpDir, 'live.musicxml');
    const liveGp = path.join(tmpDir, 'live.gp');
    const expJ = await srv.callTool('genmu_export_score', { outPath: liveJson, format: 'genmu.json' });
    assert.equal(Boolean(expJ.isError), false, expJ.content[0].text);
    const expX = await srv.callTool('genmu_export_score', { outPath: liveXml, format: 'musicxml' });
    assert.equal(Boolean(expX.isError), false, expX.content[0].text);
    assert.match(fs.readFileSync(liveXml, 'utf8'), /<score-partwise/);
    const expG = await srv.callTool('genmu_export_score', { outPath: liveGp, format: 'gp' });
    assert.equal(Boolean(expG.isError), false, expG.content[0].text);
    const gpBuf = fs.readFileSync(liveGp);
    assert.equal(gpBuf[0], 0x50, 'Exported .gp must be a valid PK-ZIP archive');
    assert.equal(gpBuf[1], 0x4b, 'Exported .gp must be a valid PK-ZIP archive');
    const expGData = JSON.parse(expG.content[0].text);
    assert.ok(expGData.warnings && Array.isArray(expGData.warnings.items), 'GP export must report downgrade warnings');

    // Real CLI child process reading exported real score & exporting .gp
    const cliLive = await runChildProcess(CLI_PATH, ['overview', liveJson, '--json']);
    assert.equal(cliLive.code, 0, cliLive.stderr);
    assert.equal(JSON.parse(cliLive.stdout).title, 'Live Integration Test');
    const cliGpOut = path.join(tmpDir, 'cli-live.gp');
    const cliGp = await runChildProcess(CLI_PATH, ['export', liveJson, '--out', cliGpOut, '--json']);
    assert.equal(cliGp.code, 0, cliGp.stderr);
    assert.equal(JSON.parse(cliGp.stdout).format, 'gp');
    assert.ok(fs.statSync(cliGpOut).size > 500);

    // Issue #46 regression: plain-text `genmu-cli read` must show concise note techniques without leaking tapH
    const techScorePath = path.join(tmpDir, 'cli-tech-read.genmu.json');
    const { createBlankScore, saveScoreFile } = require('../packages/ai/runtime.js');
    const { patchBars } = require('../packages/ai/score-patch.js');
    let techProj = createBlankScore({ title: 'CLI Tech Read', bpm: 100, bars: 2 });
    const techRes = patchBars(techProj, [
      { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 5, f: 8 }, { s: 0, f: 12 }] },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'rht' },
      {
        op: 'set_beat',
        bar: 1,
        tick: 960,
        len: 960,
        notes: [
          { s: 5, f: 8 },
          { s: 0, f: 19, fx: { harmonicType: 1, pitch: 83, tapH: true } },
        ],
      },
      {
        op: 'set_beat',
        bar: 1,
        tick: 1920,
        len: 960,
        notes: [
          { s: 5, f: 8 },
          { s: 0, f: 5, fx: { harmonicType: 2, pitch: 81, tapH: true, touch: 17 } },
        ],
      },
      {
        op: 'set_beat',
        bar: 1,
        tick: 2880,
        len: 960,
        notes: [
          { s: 3, f: 0, fx: { dead: true } },
          { s: 1, f: 5, fx: { vib: true, mute: true } },
        ],
      },
      { op: 'set_note', bar: 2, tick: 0, string: 0, fret: 2, len: 960 },
      { op: 'set_note', bar: 2, tick: 960, string: 0, fret: 4, len: 960 },
      { op: 'set_technique', bar: 2, tick: 0, string: 0, technique: 'hp' },
      { op: 'set_note', bar: 2, tick: 1920, string: 0, fret: 5, len: 960 },
      { op: 'set_note', bar: 2, tick: 2880, string: 0, fret: 7, len: 960 },
      { op: 'set_technique', bar: 2, tick: 1920, string: 0, technique: 'slide' },
    ]);
    assert.equal(techRes.ok, true, JSON.stringify(techRes.errors));
    saveScoreFile(techRes.project, techScorePath);

    const cliReadText = await runChildProcess(CLI_PATH, ['read', techScorePath, '--from', '1', '--to', '2']);
    assert.equal(cliReadText.code, 0, cliReadText.stderr);
    assert.match(cliReadText.stdout, /tick=0 len=960 .*s1f12\([^)]+\)\[rightTap\].*s6f8\([^)]+\)\[rightTap\]/);
    assert.match(cliReadText.stdout, /tick=960 len=960 s1f19\([^)]+\)\[tapH\] s6f8\([^)]+\)(?!\[)/);
    assert.match(cliReadText.stdout, /tick=1920 len=960 s1f5\([^)]+\)\[tapH,ah@17\] s6f8\([^)]+\)(?!\[)/);
    assert.match(cliReadText.stdout, /tick=2880 len=960 s2f5\([^)]+\)\[vib,pm\] s4f0\([^)]+\)\[dead\]/);
    assert.match(cliReadText.stdout, /s1f4\([^)]+\)\[hammer\]/);
    assert.match(cliReadText.stdout, /s1f5\([^)]+\)\[slide\]/);

    // Issue #65 live MCP & CLI tests: setAcoustics, layer score/performance, sustain, resetPerformance
    const p65 = await srv.callTool('genmu_patch_bars', {
      ops: [
        { op: 'setAcoustics', acoustics: { bodyPreset: 'dreadnought', bodyWarmth: 72 } },
        { op: 'set_note', bar: 1, beat: 1, string: 0, fret: 5, len: 480, fx: { zone: 'tasto', nail: 15, pluckPos: 85, releaseMs: 120, hold: 'damp' } },
      ],
    });
    assert.equal(Boolean(p65.isError), false, p65.content[0].text);
    const rScore65 = await srv.callTool('genmu_read_bars', { fromBar: 1, toBar: 1, layer: 'score' });
    assert.equal(Boolean(rScore65.isError), false, rScore65.content[0].text);
    const rScoreData = JSON.parse(rScore65.content[0].text);
    assert.equal(rScoreData.acoustics, undefined, 'MCP layer:score must omit acoustics');
    const nScore65 = rScoreData.bars[0].beats[0].notes.find((n) => n.s === 0);
    assert.equal(nScore65.fx.zone, 'tasto');
    assert.equal(nScore65.fx.nail, undefined);
    assert.equal(nScore65.fx.pluckPos, undefined);
    assert.equal(nScore65.fx.releaseMs, undefined);

    const rPerf65 = await srv.callTool('genmu_read_bars', { fromBar: 1, toBar: 1, layer: 'performance', sustain: true });
    assert.equal(Boolean(rPerf65.isError), false, rPerf65.content[0].text);
    const rPerfData = JSON.parse(rPerf65.content[0].text);
    assert.equal(rPerfData.acoustics.resolved.bodyPreset, 'dreadnought');
    const nPerf65 = rPerfData.bars[0].beats[0].notes.find((n) => n.s === 0);
    assert.equal(nPerf65.performance.pluckPos, 85);
    assert.equal(nPerf65.sustain.dampReason, 'damp');

    const rReset65 = await srv.callTool('genmu_patch_bars', {
      ops: [{ op: 'resetPerformance' }],
    });
    assert.equal(Boolean(rReset65.isError), false, rReset65.content[0].text);
    const rAfterReset = JSON.parse((await srv.callTool('genmu_read_bars', { fromBar: 1, toBar: 1, layer: 'performance' })).content[0].text);
    assert.equal(rAfterReset.acoustics.overrides, null);
    assert.equal(rAfterReset.bars[0].beats[0].notes.find((n) => n.s === 0).fx.zone, 'tasto');
    assert.equal(rAfterReset.bars[0].beats[0].notes.find((n) => n.s === 0).fx.pluckPos, undefined);

    // If built dist HTML & playwright-core exist, also test live wood228 render + self-diff!
    const distHtmlAscii = path.join(ROOT, 'dist', 'genmu-standalone.html');
    const distHtmlLegacy = path.join(ROOT, 'dist', '弦木-指弹版-2.28.html');
    const hasDistHtml = fs.existsSync(distHtmlAscii) || fs.existsSync(distHtmlLegacy);
    const hasPw = fs.existsSync(path.join(ROOT, 'node_modules', 'playwright-core'));
    if (hasDistHtml && hasPw) {
      const refOut = path.join(tmpDir, 'live-ref.wav');
      const ren = await srv.callTool('genmu_render_segment', { fromBar: 1, toBar: 2, outWavPath: refOut });
      assert.equal(Boolean(ren.isError), false, ren.content[0].text);
      const diff = await srv.callTool('genmu_diff_audio', { refWavPath: refOut, fromBar: 1, toBar: 2 });
      assert.equal(Boolean(diff.isError), false, diff.content[0].text);
      const diffData = JSON.parse(diff.content[0].text);
      assert.ok(diffData.metrics.overallScore >= 90, `Expected self-diff >= 90, got ${diffData.metrics.overallScore}`);
      console.log(`PASS [4/4] Live real-engine integration (including wood228 render + self-diff score=${diffData.metrics.overallScore})`);
    } else {
      console.log('PASS [4/4] Live real-engine integration (core + patch + solver + MusicXML + CLI; dist/playwright skipped)');
    }
  } finally {
    await srv.close();
  }
}

async function testMcpSecurityHardening(tmpDir) {
  const workspaceDir = path.join(tmpDir, 'mcp-workspace');
  const outsideDir = path.join(tmpDir, 'mcp-outside');
  fs.mkdirSync(workspaceDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const { deps, seedScorePath: wsSeed, refWavPath: wsRefWav } = createMockEnv(workspaceDir);
  const outsideScore = path.join(outsideDir, 'secret.genmu.json');
  const outsideWav = path.join(outsideDir, 'secret.wav');
  const realValidScore = {
    format: 'genmu2',
    title: 'Outside Valid Score',
    bpm: 100,
    base: 100,
    tone: 50,
    room: 30,
    human: 25,
    tuning: [64, 59, 55, 50, 45, 40],
    capo: 0,
    activeTrack: 0,
    tracks: [
      {
        id: 'tr_1',
        name: 'Acoustic Guitar',
        kind: 'guitar',
        tuning: [64, 59, 55, 50, 45, 40],
        capo: 0,
        volume: 85,
        pan: 0,
        mute: false,
        solo: false,
        bars: [
          {
            n: 4,
            d: 4,
            len: 3840,
            name: '',
            tempo: [],
            cols: { 0: { mode: 'pick', v: 80, f: [0, null, null, null, null, 0] } },
            hits: [],
          },
        ],
      },
    ],
  };
  fs.writeFileSync(outsideScore, JSON.stringify(realValidScore, null, 2), 'utf8');
  fs.writeFileSync(outsideWav, fs.readFileSync(wsRefWav));

  const srv = createMcpServer({
    deps,
    rootDir: workspaceDir,
    logger: () => {},
  });

  try {
    // 1. Workspace root confinement: reads & writes outside rootDir MUST fail
    const readOutside = await srv.callTool('genmu_open_score', { filePath: outsideScore });
    assert.equal(Boolean(readOutside.isError), true, 'Reading outside rootDir must fail');
    assert.match(readOutside.content[0].text, /outside workspace root/);

    const traversalRead = await srv.callTool('genmu_open_score', {
      filePath: path.join(workspaceDir, '..', 'mcp-outside', 'secret.genmu.json'),
    });
    assert.equal(Boolean(traversalRead.isError), true, 'Path traversal read must fail');

    const wavOutside = await srv.callTool('genmu_analyze_reference_audio', { wavPath: outsideWav });
    assert.equal(Boolean(wavOutside.isError), true, 'Analyzing WAV outside rootDir must fail');

    // Open valid workspace score
    const openOk = await srv.callTool('genmu_open_score', { filePath: wsSeed });
    assert.equal(Boolean(openOk.isError), false, openOk.content[0].text);

    // Export outside rootDir MUST fail without creating file
    const outsideExport = path.join(outsideDir, 'escaped.genmu.json');
    const expOut = await srv.callTool('genmu_export_score', { outPath: outsideExport, format: 'genmu.json' });
    assert.equal(Boolean(expOut.isError), true, 'Export outside rootDir must fail');
    assert.equal(fs.existsSync(outsideExport), false);

    // 2. Write extension whitelist enforcement inside rootDir
    const badExtOut = path.join(workspaceDir, 'evil.sh');
    const expBadExt = await srv.callTool('genmu_export_score', { outPath: badExtOut, format: 'genmu.json' });
    assert.equal(Boolean(expBadExt.isError), true, 'Writing .sh via genmu_export_score must fail');
    assert.equal(fs.existsSync(badExtOut), false);

    const badRenderExt = path.join(workspaceDir, 'evil.js');
    const renBadExt = await srv.callTool('genmu_render_segment', { outWavPath: badRenderExt, fromBar: 1, toBar: 1 });
    assert.equal(Boolean(renBadExt.isError), true, 'Writing .js via genmu_render_segment must fail');
    assert.equal(fs.existsSync(badRenderExt), false);

    const badPatchExt = await srv.callTool('genmu_open_score', {
      createBlank: true,
      filePath: path.join(workspaceDir, 'evil.bat'),
    });
    assert.equal(Boolean(badPatchExt.isError), true, 'Binding .bat path via createBlank must fail');

    // 3. Runtime inputSchema validation
    const hugeTail = await srv.callTool('genmu_render_segment', { fromBar: 1, toBar: 1, padTailSec: 999 });
    assert.equal(Boolean(hugeTail.isError), true, 'padTailSec > 10 must be rejected by runtime schema check');
    assert.match(hugeTail.content[0].text, /exceeds maximum 10/);

    const hugeBpm = await srv.callTool('genmu_open_score', { createBlank: true, bpm: 9999 });
    assert.equal(Boolean(hugeBpm.isError), true, 'bpm > 320 must be rejected');

    const unknownArg = await srv.callTool('genmu_get_overview', { unexpectedKey: 123 });
    assert.equal(Boolean(unknownArg.isError), true, 'Unknown property must be rejected');

    const badRange = await srv.callTool('genmu_read_bars', { fromBar: 4, toBar: 1 });
    assert.equal(Boolean(badRange.isError), true, 'toBar < fromBar must be rejected');

    const badOpEnum = await srv.callTool('genmu_patch_bars', { ops: [{ op: 'exec_shell' }] });
    assert.equal(Boolean(badOpEnum.isError), true, 'Invalid op enum must be rejected');

    const badFormat = await srv.callTool('genmu_export_score', {
      outPath: path.join(workspaceDir, 'a.genmu.json'),
      format: 'exe',
    });
    assert.equal(Boolean(badFormat.isError), true, 'Invalid export format enum must be rejected');

    // 4. BUILTIN_TUNINGS Object.hasOwn safety ("constructor" must not throw TypeError)
    assert.throws(() => resolveTuningInput('constructor'), /Unknown tuning/);
    assert.throws(() => resolveTuningInput('toString'), /Unknown tuning/);

    // 5. Batch limit <= 32
    assert.equal(MAX_BATCH_SIZE, 32);
    const bigBatch = Array.from({ length: 33 }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping' }));
    const batchRes = await srv.handleMessage(bigBatch);
    assert.equal(batchRes.error.code, -32600);

    // 6. Sessions LRU cap <= 32
    assert.equal(MAX_SESSIONS, 32);
    for (let i = 0; i < 40; i++) {
      const r = await srv.callTool('genmu_open_score', { createBlank: true, title: `S${i}`, sessionId: `sess_${i}` });
      assert.equal(Boolean(r.isError), false);
    }
    assert.equal(srv.sessions.size, 32, 'sessions Map must be capped at 32 entries');
    assert.equal(srv.sessions.has('sess_0'), false, 'Oldest session must be evicted by LRU');
    assert.equal(srv.sessions.has('sess_39'), true, 'Newest session must remain in LRU cache');

    // 7. Frame parser MAX_FRAME_BYTES enforcement & recovery
    assert.equal(MAX_FRAME_BYTES, 16 * 1024 * 1024);
    const parsedMsgs = [];
    const frameErrs = [];
    const fp = createFrameParser(
      (m) => parsedMsgs.push(m),
      (e) => frameErrs.push(e),
      { maxFrameBytes: 256 }
    );
    fp.push(Buffer.from(`${'x'.repeat(300)}\n`, 'utf8'));
    fp.push(Buffer.from(`Content-Length: 9999\r\n\r\n`, 'ascii'));
    fp.push(Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'ping' })}\n`, 'utf8'));
    fp.end();
    assert.equal(frameErrs.length, 2, 'Expected 2 oversized frame errors');
    assert.equal(frameErrs[0].rpcCode, -32600);
    assert.equal(frameErrs[1].rpcCode, -32600);
    assert.equal(parsedMsgs.length, 1, 'Parser must recover cleanly after oversized frames');
    assert.equal(parsedMsgs[0].id, 77);

    // 8. CLI `genmu-cli mcp --root` & `--allow-any-path` flag passthrough
    const restrictedReq = `${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'genmu_open_score', arguments: { filePath: outsideScore } },
    })}\n`;

    const cliRootProc = await runChildProcess(CLI_PATH, ['mcp', '--root', workspaceDir], {
      stdinData: Buffer.from(restrictedReq, 'utf8'),
    });
    assert.equal(cliRootProc.code, 0, cliRootProc.stderr);
    const rootResp = JSON.parse(cliRootProc.stdout.trim());
    assert.equal(rootResp.result.isError, true, 'genmu-cli mcp --root must block reads outside root');
    assert.match(rootResp.result.content[0].text, /outside workspace root/);

    const cliAnyProc = await runChildProcess(CLI_PATH, ['mcp', '--allow-any-path'], {
      stdinData: Buffer.from(restrictedReq, 'utf8'),
    });
    assert.equal(cliAnyProc.code, 0, cliAnyProc.stderr);
    const anyResp = JSON.parse(cliAnyProc.stdout.trim());
    assert.equal(
      Boolean(anyResp.result.isError),
      false,
      `genmu-cli mcp --allow-any-path must allow outside path: ${anyResp.result.content[0].text}`
    );
  } finally {
    await srv.close();
  }

  console.log('PASS [5/5] MCP security hardening (root sandbox, ext whitelist, schema checks, LRU/batch/frame limits, CLI --root)');
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu-ai-mcp-test-'));
  try {
    await testFrameParser();
    await testMcpProtocolAndAll11Tools(tmpDir);
    await testRealChildProcessStdioAndCli(tmpDir);
    await testLiveRealEngineIfPresent(tmpDir);
    await testMcpSecurityHardening(tmpDir);
    console.log('ALL AI-MCP TESTS PASSED.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('FAIL:', err?.stack || err);
  process.exitCode = 1;
});
