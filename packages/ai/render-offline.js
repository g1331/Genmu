'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT_DIR = path.resolve(__dirname, '../..');
const INSTRUMENT_JSON = path.join(ROOT_DIR, 'instrument.json');
const RENDER_SAMPLE_RATE = 48000;
const LEAD_IN_SEC = 0.04;
const MAX_WAV_BYTES = 100 * 1024 * 1024; // 100 MB safety cap for WAV reads
const MAX_RENDER_DURATION_SEC = 600;     // 10-minute segment cap
const MAX_PAD_TAIL_SEC = 10;             // 10-second decay tail cap
const DEFAULT_RENDER_TIMEOUT_MS = 120000;
const DEFAULT_BATCH_SEC = 0.4;           // Exact 150x128-frame quantum @ 48 kHz; keeps active Web Audio nodes O(1)
const SINGLE_PASS_MAX_DURATION_SEC = 4.5;
const SINGLE_PASS_MAX_EVENTS = 120;
const BATCH_LOOKAHEAD_SEC = 0.05;
const INLINE_WAV_TRANSFER_BYTES = 4 * 1024 * 1024;
const WAV_TRANSFER_CHUNK_BYTES = 3 * 1024 * 1024; // Multiple of 3 bytes for clean base64 chunk boundaries

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Resolve the default standalone Genmu HTML bundle path.
 * Prefers the ASCII `dist/genmu-standalone.html`, with fallback to legacy
 * `dist/弦木-指弹版-*.html` bundles for backwards compatibility.
 */
function resolveDefaultHtmlPath() {
  const distDir = path.join(ROOT_DIR, 'dist');
  const asciiPrimary = path.join(distDir, 'genmu-standalone.html');
  if (fs.existsSync(asciiPrimary)) return asciiPrimary;

  let version = '0.2.0';
  try {
    const spec = JSON.parse(fs.readFileSync(INSTRUMENT_JSON, 'utf8'));
    if (spec && typeof spec.version === 'string' && spec.version.trim()) {
      version = spec.version.trim();
    }
  } catch {
    // Fallback if instrument.json is unavailable
  }

  const legacyCandidates = [
    path.join(distDir, `弦木-指弹版-${version}.html`),
    path.join(distDir, '弦木-指弹版-2.28.html'),
  ];
  for (const cand of legacyCandidates) {
    if (fs.existsSync(cand)) return cand;
  }

  if (fs.existsSync(distDir)) {
    try {
      const legacyMatch = fs
        .readdirSync(distDir)
        .filter((f) => /^弦木-指弹版-.*\.html$/i.test(f))
        .sort()
        .pop();
      if (legacyMatch) return path.join(distDir, legacyMatch);
    } catch {
      // ignore readdir failure
    }
  }

  return asciiPrimary;
}

/**
 * Parse a RIFF/WAVE file or Buffer cleanly.
 * Handles arbitrary extra chunks (LIST, JUNK, fact, cue, bext, etc.) and supports
 * 8-bit PCM, 16-bit PCM, 24-bit PCM, 32-bit PCM, 32-bit IEEE Float, 64-bit IEEE Float,
 * and WAVE_FORMAT_EXTENSIBLE (0xFFFE), mono/stereo/multi-channel.
 *
 * @param {string|Buffer|Uint8Array|ArrayBuffer} filePathOrBuffer
 * @returns {{ sampleRate: number, channels: number, frames: number, mono: Float32Array, stereo: [Float32Array, Float32Array], durationSec: number }}
 */
function readWav(filePathOrBuffer) {
  let buf;
  if (typeof filePathOrBuffer === 'string') {
    const stat = fs.statSync(filePathOrBuffer);
    if (!stat.isFile()) {
      throw new Error(`WAV path is not a regular file: ${filePathOrBuffer}`);
    }
    if (stat.size > MAX_WAV_BYTES) {
      throw new Error(
        `WAV file exceeds ${MAX_WAV_BYTES / (1024 * 1024)} MB limit (${stat.size} bytes): ${filePathOrBuffer}`
      );
    }
    buf = fs.readFileSync(filePathOrBuffer);
  } else if (Buffer.isBuffer(filePathOrBuffer)) {
    buf = filePathOrBuffer;
  } else if (filePathOrBuffer instanceof Uint8Array) {
    buf = Buffer.from(filePathOrBuffer.buffer, filePathOrBuffer.byteOffset, filePathOrBuffer.byteLength);
  } else if (filePathOrBuffer instanceof ArrayBuffer) {
    buf = Buffer.from(filePathOrBuffer);
  } else {
    throw new TypeError('readWav expects a file path, Buffer, Uint8Array, or ArrayBuffer');
  }

  if (buf.length > MAX_WAV_BYTES) {
    throw new Error(`WAV data exceeds ${MAX_WAV_BYTES / (1024 * 1024)} MB limit (${buf.length} bytes)`);
  }
  if (buf.length < 12) {
    throw new Error('Invalid WAV data: buffer too short');
  }
  const riff = buf.toString('ascii', 0, 4);
  const wave = buf.toString('ascii', 8, 12);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error(`Invalid WAV header: expected RIFF/WAVE, got ${riff}/${wave}`);
  }

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let blockAlign = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = Math.min(buf.length, bodyStart + chunkSize);

    if (chunkId === 'fmt ') {
      if (bodyEnd - bodyStart < 16) {
        throw new Error('Invalid WAV fmt chunk: truncated');
      }
      audioFormat = buf.readUInt16LE(bodyStart);
      channels = buf.readUInt16LE(bodyStart + 2);
      sampleRate = buf.readUInt32LE(bodyStart + 4);
      blockAlign = buf.readUInt16LE(bodyStart + 12);
      bitsPerSample = buf.readUInt16LE(bodyStart + 14);

      if (audioFormat === 0xfffe && bodyEnd - bodyStart >= 40) {
        // WAVE_FORMAT_EXTENSIBLE: subFormat GUID starts at bodyStart + 24
        audioFormat = buf.readUInt16LE(bodyStart + 24);
      }
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = bodyEnd - bodyStart;
      break;
    }

    // Chunks are word-aligned (padded to even byte boundary)
    offset = bodyStart + chunkSize + (chunkSize & 1);
  }

  if (!channels || !sampleRate || !bitsPerSample) {
    throw new Error('Invalid WAV: missing fmt chunk');
  }
  if (dataOffset < 0) {
    throw new Error('Invalid WAV: missing data chunk');
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Unsupported WAV audioFormat=${audioFormat} (supported: 1=PCM, 3=IEEE Float)`);
  }

  const bytesPerSample = bitsPerSample >> 3;
  if (audioFormat === 1 && ![8, 16, 24, 32].includes(bitsPerSample)) {
    throw new Error(`Unsupported PCM bit depth: ${bitsPerSample}`);
  }
  if (audioFormat === 3 && ![32, 64].includes(bitsPerSample)) {
    throw new Error(`Unsupported IEEE Float bit depth: ${bitsPerSample}`);
  }

  const stride = blockAlign >= channels * bytesPerSample ? blockAlign : channels * bytesPerSample;
  const frames = stride > 0 ? Math.floor(dataSize / stride) : 0;

  const mono = new Float32Array(frames);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);

  const readSample = (pos) => {
    if (audioFormat === 1) {
      if (bitsPerSample === 16) return buf.readInt16LE(pos) / 32768;
      if (bitsPerSample === 24) {
        let v = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16);
        if (v & 0x800000) v |= ~0xffffff;
        return v / 8388608;
      }
      if (bitsPerSample === 32) return buf.readInt32LE(pos) / 2147483648;
      // 8-bit unsigned PCM
      return (buf[pos] - 128) / 128;
    }
    if (bitsPerSample === 32) return buf.readFloatLE(pos);
    return buf.readDoubleLE(pos);
  };

  if (channels === 1) {
    for (let i = 0; i < frames; i++) {
      const s = readSample(dataOffset + i * stride);
      mono[i] = s;
      left[i] = s;
      right[i] = s;
    }
  } else if (channels === 2) {
    for (let i = 0; i < frames; i++) {
      const base = dataOffset + i * stride;
      const l = readSample(base);
      const r = readSample(base + bytesPerSample);
      left[i] = l;
      right[i] = r;
      mono[i] = 0.5 * (l + r);
    }
  } else {
    const invCh = 1 / channels;
    for (let i = 0; i < frames; i++) {
      const base = dataOffset + i * stride;
      let sum = 0;
      for (let ch = 0; ch < channels; ch++) {
        const v = readSample(base + ch * bytesPerSample);
        if (ch === 0) left[i] = v;
        if (ch === 1) right[i] = v;
        sum += v;
      }
      mono[i] = sum * invCh;
    }
  }

  return {
    sampleRate,
    channels,
    frames,
    mono,
    stereo: [left, right],
    durationSec: frames / sampleRate,
  };
}

/**
 * Encode mono or stereo Float32 PCM into a clean 16-bit PCM RIFF/WAVE Buffer.
 *
 * @param {Float32Array|ArrayLike<number>|[Float32Array, Float32Array]|{ mono?: Float32Array, stereo?: [Float32Array, Float32Array] }} pcm
 * @param {number} [sampleRate=48000]
 * @returns {Buffer}
 */
function encodeWav16(pcm, sampleRate = RENDER_SAMPLE_RATE) {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`Invalid sampleRate: ${sampleRate}`);
  }
  const sr = Math.round(sampleRate);
  let channels = 1;
  let ch0;
  let ch1 = null;

  if (Array.isArray(pcm) && pcm.length === 2 && (ArrayBuffer.isView(pcm[0]) || Array.isArray(pcm[0]))) {
    channels = 2;
    ch0 = pcm[0];
    ch1 = pcm[1];
  } else if (pcm && typeof pcm === 'object' && !ArrayBuffer.isView(pcm) && !Array.isArray(pcm)) {
    if (Array.isArray(pcm.stereo) && pcm.stereo.length === 2) {
      channels = 2;
      ch0 = pcm.stereo[0];
      ch1 = pcm.stereo[1];
    } else if (pcm.mono) {
      channels = 1;
      ch0 = pcm.mono;
    } else {
      throw new TypeError('writeWav: unsupported pcm object (expected Float32Array or [left, right])');
    }
  } else if (ArrayBuffer.isView(pcm) || Array.isArray(pcm)) {
    channels = 1;
    ch0 = pcm;
  } else {
    throw new TypeError('writeWav expects Float32Array mono or [left, right] stereo');
  }

  const frames = ch1 ? Math.min(ch0.length, ch1.length) : ch0.length;
  const blockAlign = channels * 2;
  const dataSize = frames * blockAlign;
  const out = Buffer.allocUnsafe(44 + dataSize);

  out.write('RIFF', 0, 4, 'ascii');
  out.writeUInt32LE(36 + dataSize, 4);
  out.write('WAVE', 8, 4, 'ascii');
  out.write('fmt ', 12, 4, 'ascii');
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(sr, 24);
  out.writeUInt32LE(sr * blockAlign, 28);
  out.writeUInt16LE(blockAlign, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36, 4, 'ascii');
  out.writeUInt32LE(dataSize, 40);

  let pos = 44;
  if (channels === 1) {
    for (let i = 0; i < frames; i++) {
      const raw = ch0[i];
      const v = Number.isFinite(raw) ? clamp(raw, -1, 1) : 0;
      const s = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
      out.writeInt16LE(clamp(s, -32768, 32767), pos);
      pos += 2;
    }
  } else {
    for (let i = 0; i < frames; i++) {
      const r0 = ch0[i];
      const r1 = ch1[i];
      const v0 = Number.isFinite(r0) ? clamp(r0, -1, 1) : 0;
      const v1 = Number.isFinite(r1) ? clamp(r1, -1, 1) : 0;
      const s0 = v0 < 0 ? Math.round(v0 * 32768) : Math.round(v0 * 32767);
      const s1 = v1 < 0 ? Math.round(v1 * 32768) : Math.round(v1 * 32767);
      out.writeInt16LE(clamp(s0, -32768, 32767), pos);
      out.writeInt16LE(clamp(s1, -32768, 32767), pos + 2);
      pos += 4;
    }
  }

  return out;
}

/**
 * Write a clean 16-bit PCM WAV file. Ensures parent directories exist.
 *
 * @param {string} filePath
 * @param {Float32Array|[Float32Array, Float32Array]} pcm
 * @param {number} [sampleRate=48000]
 * @returns {string} resolved output path
 */
function writeWav(filePath, pcm, sampleRate = RENDER_SAMPLE_RATE) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('writeWav requires a non-empty filePath');
  }
  const absPath = path.resolve(filePath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const buf = encodeWav16(pcm, sampleRate);
  fs.writeFileSync(absPath, buf);
  return absPath;
}

/**
 * Clean cubic / anti-aliased resampler returning Float32Array.
 * Uses windowed-sinc (Lanczos-3) lowpass decimation when downsampling to prevent
 * high-frequency aliasing into lower pitch bins, and Catmull-Rom cubic interpolation
 * when upsampling.
 *
 * @param {Float32Array|ArrayLike<number>} samples
 * @param {number} fromRate
 * @param {number} toRate
 * @returns {Float32Array}
 */
function resampleLinear(samples, fromRate, toRate) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || fromRate <= 0 || toRate <= 0) {
    throw new RangeError(`Invalid sample rates: fromRate=${fromRate}, toRate=${toRate}`);
  }
  const srcLen = samples.length;
  if (Math.abs(fromRate - toRate) < 1e-6) {
    return Float32Array.from(samples);
  }

  const ratio = fromRate / toRate;
  const dstLen = Math.max(1, Math.round(srcLen / ratio));
  const out = new Float32Array(dstLen);

  if (ratio > 1.05) {
    // Anti-aliased Lanczos-3 windowed-sinc decimation
    const a = 3;
    const support = a * ratio;
    const invRatio = 1 / ratio;
    const pi = Math.PI;
    for (let i = 0; i < dstLen; i++) {
      const center = i * ratio;
      const start = Math.max(0, Math.ceil(center - support));
      const end = Math.min(srcLen - 1, Math.floor(center + support));
      let acc = 0;
      let wSum = 0;
      for (let j = start; j <= end; j++) {
        const x = (j - center) * invRatio;
        let w;
        if (Math.abs(x) < 1e-7) {
          w = 1;
        } else {
          const px = pi * x;
          const pxa = px / a;
          w = (Math.sin(px) / px) * (Math.sin(pxa) / pxa);
        }
        acc += samples[j] * w;
        wSum += w;
      }
      out[i] = wSum > 1e-9 ? acc / wSum : samples[Math.min(srcLen - 1, Math.round(center))];
    }
    return out;
  }

  // Smooth Catmull-Rom cubic interpolation for upsampling or near-1x rate changes
  const last = srcLen - 1;
  for (let i = 0; i < dstLen; i++) {
    const pos = i * ratio;
    const i1 = Math.min(last, Math.floor(pos));
    const t = pos - i1;
    if (t === 0 || i1 >= last) {
      out[i] = samples[i1];
      continue;
    }
    const i0 = i1 > 0 ? i1 - 1 : 0;
    const i2 = i1 + 1 <= last ? i1 + 1 : last;
    const i3 = i1 + 2 <= last ? i1 + 2 : last;
    const y0 = samples[i0];
    const y1 = samples[i1];
    const y2 = samples[i2];
    const y3 = samples[i3];
    const a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
    const a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    const a2 = -0.5 * y0 + 0.5 * y2;
    const a3 = y1;
    out[i] = ((a0 * t + a1) * t + a2) * t + a3;
  }
  return out;
}

/**
 * Create a persistent headless browser renderer backed by Genmu's real wood228
 * OfflineAudioContext synthesis pipeline.
 *
 * Keeps a single warm offline page open across renderSegment() calls so repeated
 * analysis-by-synthesis iterations stay fast (< 400 ms for 2-4 bars).
 *
 * @param {{ htmlPath?: string, browserChannel?: string|null }} [opts]
 */
function createRenderer({ htmlPath, browserChannel } = {}) {
  const resolvedHtmlPath = htmlPath ? path.resolve(htmlPath) : resolveDefaultHtmlPath();
  let browser = null;
  let page = null;
  let initPromise = null;
  let closed = false;

  async function launchBrowser() {
    let playwright;
    try {
      playwright = require('playwright-core');
    } catch (err) {
      throw new Error(`playwright-core is required for offline rendering: ${err.message}`);
    }
    const { chromium } = playwright;
    const preferred =
      browserChannel === undefined
        ? (process.env.GENMU_BROWSER || 'chrome')
        : browserChannel;

    if (preferred && preferred !== 'chromium') {
      try {
        return await chromium.launch({ channel: preferred, headless: true });
      } catch (firstErr) {
        // Fallback gracefully to bundled Chromium if requested channel (e.g. 'chrome') is unavailable
        try {
          return await chromium.launch({ headless: true });
        } catch (fallbackErr) {
          throw new Error(
            `Failed to launch Chromium (channel='${preferred}': ${firstErr.message}; bundled fallback: ${fallbackErr.message})`
          );
        }
      }
    }
    return chromium.launch({ headless: true });
  }

  async function ensureReady() {
    if (closed) {
      throw new Error('Renderer has been closed');
    }
    if (page && !page.isClosed()) return page;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      if (!fs.existsSync(resolvedHtmlPath)) {
        throw new Error(
          `Genmu standalone HTML not found at ${resolvedHtmlPath}. Run "npm run build" first.`
        );
      }
      browser = await launchBrowser();
      page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } });
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      await page.goto(pathToFileURL(resolvedHtmlPath).href, { waitUntil: 'load', timeout: 120000 });
      const ready = await page.evaluate(() => (
        typeof validate === 'function' &&
        typeof timing === 'function' &&
        typeof arrangeAll === 'function' &&
        typeof bus === 'function' &&
        typeof eventAudio === 'function' &&
        typeof voice === 'function' &&
        typeof wav === 'function'
      ));
      if (!ready) {
        throw new Error(
          `Genmu audio globals missing after loading ${resolvedHtmlPath}` +
          (pageErrors.length ? ` (pageerror: ${pageErrors.join('; ')})` : '')
        );
      }
      return page;
    })();

    try {
      return await initPromise;
    } catch (err) {
      initPromise = null;
      await close();
      closed = false;
      throw err;
    }
  }

  async function resetBrowser() {
    const p = page;
    const b = browser;
    page = null;
    browser = null;
    initPromise = null;
    try { if (p && !p.isClosed()) await p.close(); } catch { /* ignore */ }
    try { if (b) await b.close(); } catch { /* ignore */ }
  }

  async function renderSegment(project, {
    fromBar = 1,
    toBar,
    trackIndex,
    outWavPath,
    padTailSec = 0.55,
    timeoutMs = DEFAULT_RENDER_TIMEOUT_MS,
    batchSec,
  } = {}) {
    if (!project || typeof project !== 'object') {
      throw new TypeError('renderSegment requires a Genmu project object');
    }
    if (padTailSec != null) {
      if (!Number.isFinite(padTailSec) || padTailSec < 0 || padTailSec > MAX_PAD_TAIL_SEC) {
        throw new RangeError(
          `padTailSec must be between 0 and ${MAX_PAD_TAIL_SEC} seconds (got ${padTailSec})`
        );
      }
    }
    let effectiveBatchSec = DEFAULT_BATCH_SEC;
    let explicitBatchSec = false;
    if (batchSec !== undefined && batchSec !== null) {
      explicitBatchSec = true;
      if (batchSec === 0 || batchSec === Infinity) {
        effectiveBatchSec = 0;
      } else if (!Number.isFinite(batchSec) || batchSec < 0) {
        throw new RangeError(`batchSec must be a non-negative number or Infinity (got ${batchSec})`);
      } else {
        effectiveBatchSec = Math.max(0.25, batchSec);
      }
    }
    const activePage = await ensureReady();

    const payload = {
      rawProject: project,
      fromBar: Number.isFinite(fromBar) ? Math.floor(fromBar) : 1,
      toBar: Number.isFinite(toBar) ? Math.floor(toBar) : null,
      trackIndex: trackIndex != null && Number.isFinite(trackIndex) ? Math.floor(trackIndex) : null,
      padTailSec: padTailSec != null ? Math.max(0.05, padTailSec) : 0.55,
      leadInSec: LEAD_IN_SEC,
      sampleRate: RENDER_SAMPLE_RATE,
      maxRenderDurationSec: MAX_RENDER_DURATION_SEC,
      batchSec: effectiveBatchSec,
      explicitBatchSec,
      singlePassMaxDurationSec: SINGLE_PASS_MAX_DURATION_SEC,
      singlePassMaxEvents: SINGLE_PASS_MAX_EVENTS,
      lookaheadSec: BATCH_LOOKAHEAD_SEC,
      inlineTransferBytes: INLINE_WAV_TRANSFER_BYTES,
    };

    const effectiveTimeout =
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_RENDER_TIMEOUT_MS;
    let timer = null;
    let timedOut = false;

    const workPromise = (async () => {
      const result = await activePage.evaluate(async (opts) => {
        const p = validate(clone(opts.rawProject));
        if (opts.trackIndex != null) {
          if (opts.trackIndex < 0 || opts.trackIndex >= p.tracks.length) {
            throw new Error(`trackIndex ${opts.trackIndex} out of range (0..${p.tracks.length - 1})`);
          }
          selectTrack(p, opts.trackIndex);
          for (let i = 0; i < p.tracks.length; i++) {
            p.tracks[i].solo = (i === opts.trackIndex);
            if (i === opts.trackIndex) p.tracks[i].mute = false;
          }
        }

        const barCount = p.bars.length;
        const fromIdx = clamp(opts.fromBar - 1, 0, Math.max(0, barCount - 1));
        const toIdx = clamp((opts.toBar == null ? barCount : opts.toBar) - 1, fromIdx, Math.max(0, barCount - 1));

        // Truncate bars strictly after toIdx before scheduling so future-bar notes/resonance
        // never bleed into this segment's decay tail, while bars before fromIdx stay intact
        // for left-hand, capo, and tempo continuity.
        if (toIdx + 1 < barCount) {
          p.bars = p.bars.slice(0, toIdx + 1);
          if (Array.isArray(p.tracks)) {
            for (let ti = 0; ti < p.tracks.length; ti++) {
              if (Array.isArray(p.tracks[ti]?.bars)) {
                p.tracks[ti].bars = p.tracks[ti].bars.slice(0, toIdx + 1);
              }
            }
          }
        }
        p._renderTailSec = opts.padTailSec;

        const tm = timing(p);
        const startSec = tm.bars[fromIdx].time;
        const endSec = tm.time;
        const segDur = Math.max(0.05, endSec - startSec);
        if (!Number.isFinite(segDur) || segDur > opts.maxRenderDurationSec) {
          throw new Error(
            `Render segment duration (${segDur.toFixed(2)}s) exceeds maximum allowed ${opts.maxRenderDurationSec}s`
          );
        }
        const leadIn = opts.leadInSec;
        const sr = opts.sampleRate;

        // Schedule from startSec so resonanceTrack model chunks begin at cursor=0 cleanly
        // while performanceNotes still inspects earlier bars for hand/string continuity.
        const allEvents = arrangeAll(p, tm, startSec);
        const windowStart = startSec - leadIn;
        const windowEnd = endSec + 0.02;
        const modelLimit = endSec + opts.padTailSec;

        const seq = [];
        let musicalEventCount = 0;
        for (let i = 0; i < allEvents.length; i++) {
          const e = allEvents[i];
          if (e.fx && e.fx.model) {
            if (e.at < modelLimit) seq.push(e);
            continue;
          }
          if (e.beat != null && (e.beat < startSec - 0.0005 || e.beat >= endSec - 0.0005)) {
            continue;
          }
          if (e.at < windowStart || e.at > windowEnd) {
            continue;
          }
          const safeAt = Math.max(windowStart, e.at);
          const ev = safeAt === e.at
            ? e
            : { ...e, at: safeAt, end: Math.max(safeAt + 0.005, e.end) };
          seq.push(ev);
          musicalEventCount++;
        }

        // Stable sort by score time (= ctxTime - zero) so batched scheduling always advances
        // monotonically in OfflineAudioContext local time and preserves resonanceTrack cursor order.
        seq.sort((a, b) => (a.at || 0) - (b.at || 0));

        const totalFrames = Math.ceil((segDur + opts.padTailSec + 0.08) * sr);
        const renderedDuration = totalFrames / sr;
        const ctx = new OfflineAudioContext(2, totalFrames, sr);
        const b = bus(ctx, p);
        const zero = leadIn - startSec;
        if (typeof phraseGain === 'function') {
          phraseGain(p, tm, b, zero, startSec);
        }

        // Group each voice onto a lazy end-time-bucketed unity GainNode proxy connected to `b`.
        // Once OfflineAudioContext advances past a bucket's expiry quantum (strictly after every
        // voice's stop + release + IIR decay), disconnecting the bucket's proxy nodes removes
        // finished BiquadFilter/Gain/Panner subgraphs from the active render graph immediately
        // instead of waiting for V8 GC, keeping long-song rendering O(1) per second while
        // preserving 100% continuous sustain, coupling resonance, and room IR tails.
        const maxSuspendQuanta = Math.max(0, Math.floor((totalFrames - 128) / 128));
        const useBatched =
          opts.batchSec > 0 &&
          maxSuspendQuanta > 0 &&
          (opts.explicitBatchSec ||
            renderedDuration > opts.singlePassMaxDurationSec ||
            seq.length > opts.singlePassMaxEvents);
        const stepQuanta = useBatched ? Math.max(1, Math.floor((opts.batchSec * sr + 1e-6) / 128)) : 0;
        const quantaToSec = (q) => (q * 128) / sr;
        const buckets = new Map();

        function getBucketBus(expireQuanta) {
          let entry = buckets.get(expireQuanta);
          if (entry) return entry.proxy;
          const nodes = [];
          const wrapped = new Map();
          const wrap = (dest) => {
            if (!dest) return dest;
            let g = wrapped.get(dest);
            if (!g) {
              g = ctx.createGain();
              g.connect(dest);
              wrapped.set(dest, g);
              nodes.push(g);
            }
            return g;
          };
          const proxy = Object.create(b);
          for (const prop of ['input', 'stringInput', 'hits', 'roomSend', 'rawInput', 'air']) {
            if (b[prop]) {
              Object.defineProperty(proxy, prop, {
                configurable: true,
                enumerable: true,
                get() {
                  return wrap(b[prop]);
                },
              });
            }
          }
          if (typeof b.hitInput === 'function') {
            proxy.hitInput = (ti, initialGain) => wrap(b.hitInput(ti, initialGain));
          }
          buckets.set(expireQuanta, { proxy, nodes });
          return proxy;
        }

        function pruneBuckets(nowQuanta) {
          for (const [expQ, entry] of buckets) {
            if (expQ <= nowQuanta) {
              for (let k = 0; k < entry.nodes.length; k++) {
                try { entry.nodes[k].disconnect(); } catch { /* ignore */ }
              }
              buckets.delete(expQ);
            }
          }
        }

        function hasPrunableBucket() {
          for (const expQ of buckets.keys()) {
            if (expQ <= maxSuspendQuanta) return true;
          }
          return false;
        }

        let index = 0;
        async function scheduleUntil(untilCtxSec, bucketStepQuanta) {
          const startIdx = index;
          while (index < seq.length && (zero + seq[index].at) < untilCtxSec) {
            index++;
          }
          if (index <= startIdx) return;
          const chunk = seq.slice(startIdx, index);
          const buffers = new Array(chunk.length);
          const asyncJobs = [];
          for (let j = 0; j < chunk.length; j++) {
            const e = chunk[j];
            if (!(e.fx && e.fx.model)) {
              asyncJobs.push(Promise.resolve(eventAudio(e)).then((buf) => {
                buffers[j] = buf;
              }));
            }
          }
          const asyncAll = asyncJobs.length ? Promise.all(asyncJobs) : null;
          if (asyncAll) asyncAll.catch(() => {});

          // Strictly sequential evaluation for resonanceTrack model chunks (cursor === i invariant)
          for (let j = 0; j < chunk.length; j++) {
            const e = chunk[j];
            if (e.fx && e.fx.model) {
              buffers[j] = await eventAudio(e);
            }
          }
          if (asyncAll) await asyncAll;

          for (let j = 0; j < chunk.length; j++) {
            const e = chunk[j];
            const buf = buffers[j];
            if (bucketStepQuanta > 0) {
              const fx = e.fx || {};
              const endSec = (fx.model || fx.physicalString)
                ? zero + e.at + (buf ? buf.duration : 1.5) + 0.1
                : zero + Math.max(e.end || e.at, e.at + 0.05) + (fx.pitch != null ? 0.40 : 0.25);
              const endQuanta = Math.ceil((endSec * sr) / 128);
              const expireQuanta = Math.ceil(endQuanta / bucketStepQuanta) * bucketStepQuanta;
              voice(ctx, getBucketBus(expireQuanta), e, buf, zero);
            } else {
              voice(ctx, b, e, buf, zero);
            }
          }
        }

        // Batched OfflineAudioContext.suspend/resume scheduling (extending packages/audio/export.js
        // with end-time-bucketed sub-bus pruning) keeps active node count O(1) on 100+ bar scores
        // while preserving continuous string sustain, sympathetic body resonance, and room IR tails.
        const lookaheadSec = opts.lookaheadSec;

        let rendered;
        if (!useBatched || stepQuanta <= 0 || stepQuanta > maxSuspendQuanta) {
          await scheduleUntil(Infinity, 0);
          rendered = await ctx.startRendering();
        } else {
          await scheduleUntil(quantaToSec(stepQuanta) + lookaheadSec, stepQuanta);
          if (index >= seq.length && !hasPrunableBucket()) {
            rendered = await ctx.startRendering();
          } else {
            let pending = ctx.suspend(quantaToSec(stepQuanta));
            const resultPromise = ctx.startRendering();
            resultPromise.catch(() => {});
            let tQuanta = stepQuanta;
            while (pending) {
              await pending;
              pending = null;
              pruneBuckets(tQuanta);
              const upcomingQuanta = tQuanta + stepQuanta;
              if (upcomingQuanta <= maxSuspendQuanta) {
                await scheduleUntil(quantaToSec(upcomingQuanta) + lookaheadSec, stepQuanta);
                if (index < seq.length || hasPrunableBucket()) {
                  pending = ctx.suspend(quantaToSec(upcomingQuanta));
                  tQuanta = upcomingQuanta;
                }
              } else {
                await scheduleUntil(Infinity, 0);
              }
              await ctx.resume();
            }
            rendered = await resultPromise;
          }
        }

        const outSampleRate = rendered.sampleRate;
        const outDurationSec = rendered.length / rendered.sampleRate;
        const wavBlob = wav(rendered);
        rendered = null;

        const blobToBase64 = (blob) => new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || '');
            const comma = dataUrl.indexOf(',');
            resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
          };
          reader.onerror = () => reject(reader.error || new Error('Failed to encode WAV blob'));
          reader.readAsDataURL(blob);
        });

        let wavBase64 = null;
        let transferId = null;
        if (wavBlob.size <= opts.inlineTransferBytes) {
          wavBase64 = await blobToBase64(wavBlob);
        } else {
          if (!window.__genmuWavTransfers) window.__genmuWavTransfers = new Map();
          window.__genmuWavTransferSeq = (window.__genmuWavTransferSeq || 0) + 1;
          transferId = `wav_${window.__genmuWavTransferSeq}`;
          window.__genmuWavTransfers.set(transferId, wavBlob);
        }

        return {
          wavBase64,
          transferId,
          wavByteLength: wavBlob.size,
          sampleRate: outSampleRate,
          durationSec: outDurationSec,
          startSec,
          endSec,
          leadInSec: leadIn,
          fromBar: fromIdx + 1,
          toBar: toIdx + 1,
          eventCount: musicalEventCount,
        };
      }, payload);

      if (result.wavBase64 != null) {
        return { result, wavBuffer: Buffer.from(result.wavBase64, 'base64') };
      }

      const totalBytes = result.wavByteLength;
      if (totalBytes > MAX_WAV_BYTES) {
        if (!activePage.isClosed()) {
          await activePage.evaluate((id) => {
            if (window.__genmuWavTransfers) window.__genmuWavTransfers.delete(id);
          }, result.transferId).catch(() => {});
        }
        throw new Error(
          `WAV data exceeds ${MAX_WAV_BYTES / (1024 * 1024)} MB limit (${totalBytes} bytes)`
        );
      }

      const out = Buffer.allocUnsafe(totalBytes);
      try {
        let offset = 0;
        while (offset < totalBytes) {
          if (timedOut) {
            throw new Error(`Offline render timed out after ${effectiveTimeout}ms`);
          }
          const stop = Math.min(totalBytes, offset + WAV_TRANSFER_CHUNK_BYTES);
          const b64 = await activePage.evaluate(async ({ id, start, end }) => {
            const blob = window.__genmuWavTransfers && window.__genmuWavTransfers.get(id);
            if (!blob) throw new Error('WAV transfer buffer no longer available');
            const slice = blob.slice(start, end);
            return new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const dataUrl = String(reader.result || '');
                const comma = dataUrl.indexOf(',');
                resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
              };
              reader.onerror = () => reject(reader.error || new Error('Failed to encode WAV slice'));
              reader.readAsDataURL(slice);
            });
          }, { id: result.transferId, start: offset, end: stop });
          const chunkBuf = Buffer.from(b64, 'base64');
          if (chunkBuf.length === 0) {
            throw new Error('Unexpected empty chunk during WAV transfer');
          }
          if (offset + chunkBuf.length > totalBytes) {
            throw new Error('WAV transfer chunk exceeded expected byte length');
          }
          chunkBuf.copy(out, offset);
          offset += chunkBuf.length;
        }
      } finally {
        if (!timedOut && !activePage.isClosed()) {
          await activePage.evaluate((id) => {
            if (window.__genmuWavTransfers) window.__genmuWavTransfers.delete(id);
          }, result.transferId).catch(() => {});
        }
      }
      return { result, wavBuffer: out };
    })();

    // Prevent unhandled rejection if evaluate settles after timeout cleanup
    workPromise.catch(() => {});

    let completed;
    try {
      completed = await Promise.race([
        workPromise,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new Error(`Offline render timed out after ${effectiveTimeout}ms`));
          }, effectiveTimeout);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
    } catch (err) {
      if (timedOut) {
        await resetBrowser();
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }

    const { result, wavBuffer } = completed;
    let savedPath = null;
    if (outWavPath) {
      savedPath = path.resolve(outWavPath);
      fs.mkdirSync(path.dirname(savedPath), { recursive: true });
      fs.writeFileSync(savedPath, wavBuffer);
    }

    const decoded = readWav(wavBuffer);
    return {
      wavPath: savedPath,
      sampleRate: decoded.sampleRate,
      durationSec: decoded.durationSec,
      startSec: result.startSec,
      endSec: result.endSec,
      leadInSec: result.leadInSec,
      mono: decoded.mono,
      stereo: decoded.stereo,
      eventCount: result.eventCount,
    };
  }

  async function warmup() {
    await ensureReady();
  }

  async function close() {
    closed = true;
    const p = page;
    const b = browser;
    page = null;
    browser = null;
    initPromise = null;
    try { if (p && !p.isClosed()) await p.close(); } catch { /* ignore */ }
    try { if (b) await b.close(); } catch { /* ignore */ }
  }

  return {
    warmup,
    renderSegment,
    close,
  };
}

module.exports = {
  readWav,
  writeWav,
  encodeWav16,
  resampleLinear,
  createRenderer,
  resolveDefaultHtmlPath,
  MAX_WAV_BYTES,
  MAX_RENDER_DURATION_SEC,
  MAX_PAD_TAIL_SEC,
};
