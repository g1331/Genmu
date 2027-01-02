'use strict';

const { readWav, resampleLinear } = require('./render-offline.js');

const ANALYSIS_SR = 24000;
const FAST_WIN = 1024;
const FAST_HOP = 240; // 10 ms at 24 kHz
const PITCH_WIN = 4096;
const PITCH_NFFT = 8192; // 2.9297 Hz/bin at 24 kHz
const INTERNAL_MAX_MIDI = 115; // Track partials up to ~6.27 kHz
const EPS = 1e-12;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const HARMONIC_OFFSETS = [0, 12, 19, 24, 28, 31];
const HARMONIC_WEIGHTS = [1.0, 0.72, 0.48, 0.30, 0.18, 0.12];
const HARMONIC_CAP_MULT = [1.0, 2.5, 2.0, 1.5, 1.2, 1.0];
const HARMONIC_SUB_ALPHA = [0.95, 0.78, 0.65, 0.55, 0.45, 0.38];

const _twiddleCache = new Map();
const _hannCache = new Map();

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function round(v, digits = 3) {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return r === 0 ? 0 : r;
}

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function midiToNoteName(midi) {
  const m = Math.round(midi);
  const name = NOTE_NAMES[((m % 12) + 12) % 12];
  const octave = Math.floor(m / 12) - 1;
  return `${name}${octave}`;
}

function getHannWindow(size) {
  let w = _hannCache.get(size);
  if (w) return w;
  w = new Float32Array(size);
  const denom = size > 1 ? size - 1 : 1;
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 * (1 - Math.cos((twoPi * i) / denom));
  }
  _hannCache.set(size, w);
  return w;
}

function getTwiddles(n) {
  let t = _twiddleCache.get(n);
  if (t) return t;
  const half = n >> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  const twoPiOverN = (2 * Math.PI) / n;
  for (let i = 0; i < half; i++) {
    const angle = -twoPiOverN * i;
    cos[i] = Math.cos(angle);
    sin[i] = Math.sin(angle);
  }
  const bitRev = new Uint32Array(n);
  const bits = Math.round(Math.log2(n));
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    bitRev[i] = r;
  }
  t = { cos, sin, bitRev };
  _twiddleCache.set(n, t);
  return t;
}

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT.
 *
 * @param {Float64Array} re
 * @param {Float64Array} im
 */
function fftRadix2InPlace(re, im) {
  const n = re.length;
  if ((n & (n - 1)) !== 0 || n < 2) {
    throw new RangeError(`FFT length must be a power of 2 >= 2 (got ${n})`);
  }
  const { cos, sin, bitRev } = getTwiddles(n);
  for (let i = 0; i < n; i++) {
    const j = bitRev[i];
    if (j > i) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      let tw = 0;
      for (let j = 0; j < half; j++) {
        const u = i + j;
        const v = u + half;
        const wr = cos[tw];
        const wi = sin[tw];
        tw += step;
        const vr = re[v] * wr - im[v] * wi;
        const vi = re[v] * wi + im[v] * wr;
        re[v] = re[u] - vr;
        im[v] = im[u] - vi;
        re[u] += vr;
        im[u] += vi;
      }
    }
  }
}

/**
 * Real-input Radix-2 Cooley-Tukey FFT with optional zero-padding.
 *
 * @param {Float32Array|Float64Array|ArrayLike<number>} samples
 * @param {number} [nfft] power-of-2 FFT size (defaults to next power of 2 >= samples.length)
 * @returns {{ nfft: number, re: Float64Array, im: Float64Array, mag: Float32Array, power: Float32Array }}
 */
function fftReal(samples, nfft) {
  let size = nfft;
  if (!size) {
    size = 1;
    while (size < samples.length) size <<= 1;
    if (size < 2) size = 2;
  }
  if ((size & (size - 1)) !== 0) {
    throw new RangeError(`nfft must be a power of 2 (got ${size})`);
  }
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const copyLen = Math.min(samples.length, size);
  for (let i = 0; i < copyLen; i++) re[i] = samples[i];
  fftRadix2InPlace(re, im);

  const bins = (size >> 1) + 1;
  const mag = new Float32Array(bins);
  const power = new Float32Array(bins);
  for (let k = 0; k < bins; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    power[k] = p;
    mag[k] = Math.sqrt(p);
  }
  return { nfft: size, re, im, mag, power };
}

function medianOf(arr) {
  if (!arr.length) return 0;
  const copy = Float64Array.from(arr);
  copy.sort();
  const mid = copy.length >> 1;
  return copy.length & 1 ? copy[mid] : 0.5 * (copy[mid - 1] + copy[mid]);
}

function loadAudioInput(input) {
  if (typeof input === 'string' || Buffer.isBuffer(input) || input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const decoded = readWav(input);
    return {
      mono: decoded.mono,
      sampleRate: decoded.sampleRate,
      durationSec: decoded.durationSec,
      leadInSec: null,
    };
  }
  if (input && typeof input === 'object' && input.sampleRate) {
    let mono = input.mono;
    if (!mono && Array.isArray(input.stereo) && input.stereo.length === 2) {
      const l = input.stereo[0];
      const r = input.stereo[1];
      const n = Math.min(l.length, r.length);
      mono = new Float32Array(n);
      for (let i = 0; i < n; i++) mono[i] = 0.5 * (l[i] + r[i]);
    }
    if (!mono) {
      throw new TypeError('Audio input object must contain mono Float32Array (or stereo) and sampleRate');
    }
    const f32 = mono instanceof Float32Array ? mono : Float32Array.from(mono);
    return {
      mono: f32,
      sampleRate: input.sampleRate,
      durationSec: f32.length / input.sampleRate,
      leadInSec: Number.isFinite(input.leadInSec) ? input.leadInSec : null,
    };
  }
  throw new TypeError('Audio input must be a WAV file path, Buffer, or { mono, sampleRate } object');
}

function toAnalysisMono(input) {
  const loaded = loadAudioInput(input);
  const resampled = Math.abs(loaded.sampleRate - ANALYSIS_SR) < 1e-3
    ? loaded.mono
    : resampleLinear(loaded.mono, loaded.sampleRate, ANALYSIS_SR);
  return {
    samples: resampled,
    sampleRate: ANALYSIS_SR,
    origSampleRate: loaded.sampleRate,
    durationSec: loaded.durationSec,
    leadInSec: loaded.leadInSec,
  };
}

function computeRms(samples) {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/**
 * Compute fast 10 ms STFT features: spectral flux, onset strength, sub-bass (55-135 Hz)
 * percussion envelope, high-mid (1500-6500 Hz) slap envelope, and log-band spectrum.
 */
function computeFastFeatures(samples, sr = ANALYSIS_SR) {
  const winLen = FAST_WIN;
  const nfft = FAST_WIN;
  const hop = FAST_HOP;
  const hann = getHannWindow(winLen);
  const bins = (nfft >> 1) + 1;
  const df = sr / nfft; // 23.4375 Hz
  const nFrames = samples.length > 0 ? Math.max(1, Math.ceil(samples.length / hop)) : 0;

  const flux = new Float32Array(nFrames);
  const frameRms = new Float32Array(nFrames);
  const subPow = new Float32Array(nFrames);
  const subPeakHz = new Float32Array(nFrames);
  const hiPercPow = new Float32Array(nFrames);
  const hiFlatness = new Float32Array(nFrames);
  const hiPeakHz = new Float32Array(nFrames);
  const lowBodyPow = new Float32Array(nFrames);
  const woodMidPow = new Float32Array(nFrames);
  const presencePow = new Float32Array(nFrames);
  const brilliancePow = new Float32Array(nFrames);
  const lowMidTiltPow = new Float32Array(nFrames);

  // 40 log-spaced frequency bands covering 60 Hz .. 8000 Hz for spectral cosine comparison
  const NUM_BANDS = 40;
  const bandBins = [];
  const fMin = 60;
  const fMax = 8000;
  for (let b = 0; b < NUM_BANDS; b++) {
    const f0 = fMin * Math.pow(fMax / fMin, b / NUM_BANDS);
    const f1 = fMin * Math.pow(fMax / fMin, (b + 1) / NUM_BANDS);
    const k0 = clamp(Math.floor(f0 / df), 1, bins - 1);
    const k1 = clamp(Math.max(k0, Math.ceil(f1 / df)), k0, bins - 1);
    bandBins.push([k0, k1]);
  }
  const logBands = new Array(nFrames);

  const kFluxLo = Math.max(1, Math.floor(60 / df));
  const kFluxHi = Math.min(bins - 1, Math.ceil(8000 / df));
  const fluxCount = Math.max(1, kFluxHi - kFluxLo + 1);

  // Sub/low percussive thump (55-135 Hz) weights on 23.4375 Hz grid
  const kSubLo = Math.max(1, Math.floor(50 / df)); // bin 2 = 46.9 Hz
  const kSubHi = Math.min(bins - 1, Math.ceil(145 / df)); // bin 6 = 140.6 Hz

  // Broadband short percussive burst (1500-6500 Hz)
  const kHiLo = Math.max(1, Math.floor(1500 / df));
  const kHiHi = Math.min(bins - 1, Math.ceil(6500 / df));

  // 4-band acoustic guitar spectral balance (60-220, 220-1200, 1200-4000, 4000-10000 Hz)
  // plus 80-1200 Hz low-mid band for brightness tilt (1.2-10 kHz vs 80-1200 Hz)
  const kLowBodyLo = Math.max(1, Math.ceil(60 / df));
  const kLowBodyHi = Math.min(bins - 1, Math.floor(220 / df));
  const kWoodMidLo = Math.min(bins - 1, kLowBodyHi + 1);
  const kWoodMidHi = Math.min(bins - 1, Math.floor(1200 / df));
  const kPresenceLo = Math.min(bins - 1, kWoodMidHi + 1);
  const kPresenceHi = Math.min(bins - 1, Math.floor(4000 / df));
  const kBrillianceLo = Math.min(bins - 1, kPresenceHi + 1);
  const kBrillianceHi = Math.min(bins - 1, Math.floor(10000 / df));
  const kLowMidLo = Math.max(1, Math.floor(80 / df));

  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  const prevLogMag = new Float32Array(bins);
  const curMag = new Float32Array(bins);
  const curPow = new Float32Array(bins);
  const halfWin = winLen >> 1;
  const invWinEnergy = 1 / (winLen * 0.375); // Hann normalization

  for (let f = 0; f < nFrames; f++) {
    const center = f * hop;
    const start = center - halfWin;
    let sq = 0;
    for (let i = 0; i < winLen; i++) {
      const idx = start + i;
      const x = idx >= 0 && idx < samples.length ? samples[idx] : 0;
      const wx = x * hann[i];
      re[i] = wx;
      im[i] = 0;
      sq += x * x;
    }
    frameRms[f] = Math.sqrt(sq / winLen);
    fftRadix2InPlace(re, im);

    for (let k = 0; k < bins; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * invWinEnergy;
      curPow[k] = p;
      curMag[k] = Math.sqrt(p);
    }

    // Spectral flux (log-compressed half-wave rectified difference)
    let fl = 0;
    for (let k = kFluxLo; k <= kFluxHi; k++) {
      const lm = Math.log1p(25 * curMag[k]);
      const diff = lm - prevLogMag[k];
      if (diff > 0) fl += diff;
      prevLogMag[k] = lm;
    }
    flux[f] = f === 0 ? 0 : fl / fluxCount;

    // Sub-bass percussive energy (55-135 Hz)
    let sPow = 0;
    let bestSubK = kSubLo;
    let bestSubP = -1;
    for (let k = kSubLo; k <= kSubHi; k++) {
      const hz = k * df;
      const w = hz < 55 ? 0.55 : hz > 135 ? 0.65 : 1.0;
      const wp = curPow[k] * w;
      sPow += wp;
      if (wp > bestSubP) {
        bestSubP = wp;
        bestSubK = k;
      }
    }
    subPow[f] = sPow;
    // Parabolic frequency refinement for peakHz
    if (bestSubK > 1 && bestSubK < bins - 1) {
      const a = Math.log(curPow[bestSubK - 1] + EPS);
      const b = Math.log(curPow[bestSubK] + EPS);
      const c = Math.log(curPow[bestSubK + 1] + EPS);
      const denom = a - 2 * b + c;
      const delta = Math.abs(denom) > 1e-9 ? clamp(0.5 * (a - c) / denom, -0.5, 0.5) : 0;
      subPeakHz[f] = (bestSubK + delta) * df;
    } else {
      subPeakHz[f] = bestSubK * df;
    }

    // High-mid percussive burst (1500-6500 Hz) + spectral flatness
    let hPow = 0;
    let logSum = 0;
    let magSum = 0;
    let bestHiK = kHiLo;
    let bestHiP = -1;
    const hiCount = Math.max(1, kHiHi - kHiLo + 1);
    for (let k = kHiLo; k <= kHiHi; k++) {
      const p = curPow[k];
      const m = curMag[k];
      hPow += p;
      magSum += m;
      logSum += Math.log(m + 1e-9);
      if (p > bestHiP) {
        bestHiP = p;
        bestHiK = k;
      }
    }
    hiPercPow[f] = hPow;
    const geoMean = Math.exp(logSum / hiCount);
    const arithMean = magSum / hiCount;
    hiFlatness[f] = arithMean > 1e-9 ? clamp(geoMean / arithMean, 0, 1) : 0;
    hiPeakHz[f] = bestHiK * df;

    let lbSum = 0;
    for (let k = kLowBodyLo; k <= kLowBodyHi; k++) lbSum += curPow[k];
    lowBodyPow[f] = lbSum;
    let wmSum = 0;
    for (let k = kWoodMidLo; k <= kWoodMidHi; k++) wmSum += curPow[k];
    woodMidPow[f] = wmSum;
    let prSum = 0;
    for (let k = kPresenceLo; k <= kPresenceHi; k++) prSum += curPow[k];
    presencePow[f] = prSum;
    let brSum = 0;
    for (let k = kBrillianceLo; k <= kBrillianceHi; k++) brSum += curPow[k];
    brilliancePow[f] = brSum;
    let lmSum = 0;
    for (let k = kLowMidLo; k <= kWoodMidHi; k++) lmSum += curPow[k];
    lowMidTiltPow[f] = lmSum;

    // 40-band log-magnitude spectrum
    const bands = new Float32Array(NUM_BANDS);
    for (let b = 0; b < NUM_BANDS; b++) {
      const [k0, k1] = bandBins[b];
      let pSum = 0;
      for (let k = k0; k <= k1; k++) pSum += curPow[k];
      bands[b] = Math.log1p(25 * Math.sqrt(pSum / (k1 - k0 + 1)));
    }
    logBands[f] = bands;
  }

  return {
    sr,
    hop,
    hopSec: hop / sr,
    nFrames,
    flux,
    frameRms,
    subPow,
    subPeakHz,
    hiPercPow,
    hiFlatness,
    hiPeakHz,
    lowBodyPow,
    woodMidPow,
    presencePow,
    brilliancePow,
    lowMidTiltPow,
    logBands,
  };
}

/**
 * Peak-pick musical onsets from the 10 ms spectral flux curve using an adaptive median threshold.
 */
function detectOnsets(fast) {
  const { flux, frameRms, nFrames, hopSec } = fast;
  if (nFrames === 0) return [];

  let peakFlux = 0;
  let peakRms = 0;
  for (let i = 0; i < nFrames; i++) {
    if (flux[i] > peakFlux) peakFlux = flux[i];
    if (frameRms[i] > peakRms) peakRms = frameRms[i];
  }
  if (peakFlux <= 1e-6 || peakRms <= 1e-5) return [];

  // Smooth flux gently with 3-point triangle [0.2, 0.6, 0.2] to suppress single-frame jitter
  const smooth = new Float32Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    const a = i > 0 ? flux[i - 1] : flux[i];
    const b = flux[i];
    const c = i + 1 < nFrames ? flux[i + 1] : flux[i];
    smooth[i] = 0.2 * a + 0.6 * b + 0.2 * c;
  }

  const winRadius = 15; // +-150 ms
  const peakRadius = 3; // +-30 ms local max
  const minGapFrames = Math.max(1, Math.round(0.055 / hopSec)); // 55 ms min IOI
  const onsets = [];
  let lastAccepted = -minGapFrames * 2;

  for (let i = 1; i < nFrames - 1; i++) {
    const v = smooth[i];
    if (v < peakFlux * 0.11) continue;
    // Check local RMS energy (ignore quiet noise floor spikes)
    const localRms = Math.max(frameRms[i], frameRms[Math.min(nFrames - 1, i + 1)], frameRms[Math.min(nFrames - 1, i + 2)]);
    if (localRms < peakRms * 0.045) continue;

    // Local maximum in +-peakRadius
    let isMax = true;
    const pLo = Math.max(0, i - peakRadius);
    const pHi = Math.min(nFrames - 1, i + peakRadius);
    for (let j = pLo; j <= pHi; j++) {
      if (j !== i && smooth[j] > v) {
        isMax = false;
        break;
      }
      if (j < i && smooth[j] === v) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;

    // Adaptive median threshold in +-winRadius
    const mLo = Math.max(0, i - winRadius);
    const mHi = Math.min(nFrames - 1, i + winRadius);
    const slice = [];
    for (let j = mLo; j <= mHi; j++) slice.push(smooth[j]);
    const med = medianOf(slice);
    const thresh = Math.max(med * 1.45 + peakFlux * 0.06, peakFlux * 0.12);
    if (v < thresh) continue;

    if (i - lastAccepted < minGapFrames) {
      // Keep the stronger onset if two collide inside minGapFrames
      if (onsets.length && v / peakFlux > onsets[onsets.length - 1].strength) {
        onsets[onsets.length - 1] = {
          timeSec: round(i * hopSec, 3),
          strength: round(clamp(v / peakFlux, 0, 1), 3),
          _frame: i,
        };
        lastAccepted = i;
      }
      continue;
    }

    onsets.push({
      timeSec: round(i * hopSec, 3),
      strength: round(clamp(v / peakFlux, 0, 1), 3),
      _frame: i,
    });
    lastAccepted = i;
  }

  return onsets.map(({ timeSec, strength }) => ({ timeSec, strength }));
}

/**
 * Estimate tempo (BPM) and phase-aligned beat timestamps via autocorrelation of the
 * 10 ms onset strength envelope.
 */
function estimateTempoAndBeats(fast, durationSec, bpmHint) {
  const { flux, nFrames, hopSec } = fast;
  if (nFrames < 30 || durationSec < 0.5) {
    const fallbackBpm = Number.isFinite(bpmHint) && bpmHint >= 40 && bpmHint <= 240 ? Math.round(bpmHint) : 100;
    return { estimatedBpm: fallbackBpm, beatsSec: [] };
  }

  // Zero-mean onset envelope
  let mean = 0;
  for (let i = 0; i < nFrames; i++) mean += flux[i];
  mean /= nFrames;
  const env = new Float32Array(nFrames);
  let energy = 0;
  for (let i = 0; i < nFrames; i++) {
    const v = Math.max(0, flux[i] - mean * 0.5);
    env[i] = v;
    energy += v * v;
  }
  if (energy <= 1e-8) {
    const fallbackBpm = Number.isFinite(bpmHint) && bpmHint >= 40 && bpmHint <= 240 ? Math.round(bpmHint) : 100;
    return { estimatedBpm: fallbackBpm, beatsSec: [] };
  }

  const minBpm = 55;
  const maxBpm = 200;
  const minLag = Math.max(25, Math.floor(60 / (maxBpm * hopSec)));
  const maxLag = Math.min(nFrames - 5, Math.ceil(60 / (minBpm * hopSec)));
  const targetBpm = Number.isFinite(bpmHint) && bpmHint >= 40 && bpmHint <= 240 ? bpmHint : 112;
  const priorSigma = Number.isFinite(bpmHint) ? 0.14 : 0.42;

  let bestLag = Math.round(60 / (targetBpm * hopSec));
  let bestScore = -Infinity;

  for (let lag = minLag; lag <= maxLag; lag++) {
    const overlap = nFrames - lag;
    if (overlap < 10) continue;
    let sum = 0;
    for (let i = 0; i < overlap; i++) sum += env[i] * env[i + lag];
    // Include 2x beat harmonic reinforcement when clip is long enough
    let sum2 = 0;
    if (lag * 2 < nFrames - 5) {
      const ov2 = nFrames - lag * 2;
      for (let i = 0; i < ov2; i++) sum2 += env[i] * env[i + lag * 2];
      sum2 /= ov2;
    }
    const raw = sum / overlap + 0.35 * sum2;
    const candBpm = 60 / (lag * hopSec);
    const logRatio = Math.log(candBpm / targetBpm);
    const prior = Math.exp(-0.5 * (logRatio / priorSigma) ** 2);
    const score = raw * (0.25 + 0.75 * prior);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  const estimatedBpm = round(clamp(60 / (bestLag * hopSec), 40, 240), 1);
  const beatPeriod = 60 / estimatedBpm;

  // Phase-align beats to maximize onset flux sum
  const stepFrames = Math.max(1, Math.round(beatPeriod / hopSec));
  let bestPhase = 0;
  let bestPhaseScore = -1;
  for (let phi = 0; phi < Math.min(stepFrames, nFrames); phi++) {
    let sc = 0;
    for (let idx = phi; idx < nFrames; idx += stepFrames) {
      const lo = Math.max(0, idx - 1);
      const hi = Math.min(nFrames - 1, idx + 1);
      let m = 0;
      for (let k = lo; k <= hi; k++) if (env[k] > m) m = env[k];
      sc += m;
    }
    if (sc > bestPhaseScore) {
      bestPhaseScore = sc;
      bestPhase = phi;
    }
  }

  const beatsSec = [];
  for (let t = bestPhase * hopSec; t < durationSec - 0.05; t += beatPeriod) {
    beatsSec.push(round(t, 3));
  }
  return { estimatedBpm, beatsSec };
}

/**
 * High-resolution STFT semitone pitch salience filterbank (MIDI 36..96, tracking partials up to MIDI 115).
 * Includes +-20 cents peak refinement, local noise-floor estimation, harmonic-suppressed
 * Klapuri-style multi-F0 salience, and narrowband bell-tone harmonicity scoring (> 330 Hz).
 */
function computePitchFeatures(samples, { minMidi = 36, maxMidi = 96, hopMs = 20 } = {}) {
  const sr = ANALYSIS_SR;
  const winLen = PITCH_WIN;
  const nfft = PITCH_NFFT;
  const hop = Math.max(120, Math.round((hopMs * sr) / 1000));
  const hopSec = hop / sr;
  const hann = getHannWindow(winLen);
  const bins = (nfft >> 1) + 1;
  const df = sr / nfft; // 2.9296875 Hz
  const nFrames = samples.length > 0 ? Math.max(1, Math.ceil(samples.length / hop)) : 0;

  const loMidi = Math.max(24, Math.min(minMidi, 36));
  const hiMidi = Math.max(maxMidi, INTERNAL_MAX_MIDI);
  const midiSpan = hiMidi - loMidi + 1;

  // Precompute semitone bin ranges (+-22 cents core, +-35 cents shoulder) and noise-floor windows
  const semitoneSpec = new Array(midiSpan);
  for (let idx = 0; idx < midiSpan; idx++) {
    const midi = loMidi + idx;
    const freq = midiToFreq(midi);
    const fLo = freq * Math.pow(2, -25 / 1200);
    const fHi = freq * Math.pow(2, 25 / 1200);
    const kCenter = freq / df;
    const kLo = clamp(Math.floor(fLo / df), 1, bins - 2);
    const kHi = clamp(Math.ceil(fHi / df), kLo, bins - 2);
    const nfLo = clamp(Math.floor((freq * 0.78) / df), 1, bins - 2);
    const nfHi = clamp(Math.ceil((freq * 1.28) / df), nfLo, bins - 2);
    semitoneSpec[idx] = { midi, freq, kCenter, kLo, kHi, nfLo, nfHi };
  }

  const rawMag = new Array(nFrames);
  const noiseFloor = new Array(nFrames);
  const salience = new Array(nFrames);
  const harmonicity = new Array(nFrames);
  const activeMask = new Array(nFrames);
  const subFlatnessHiRes = new Float32Array(nFrames);
  const frameEnergy = new Float32Array(nFrames);

  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  const mag = new Float32Array(bins);
  const halfWin = winLen >> 1;
  const normScale = 2 / (winLen * 0.5); // Unit amplitude sine -> ~1.0 magnitude
  const kSubLo = Math.max(1, Math.floor(55 / df));
  const kSubHi = Math.min(bins - 1, Math.ceil(135 / df));

  let globalPeakMag = 0;

  for (let f = 0; f < nFrames; f++) {
    const center = f * hop;
    const start = center - halfWin;
    let sq = 0;
    for (let i = 0; i < winLen; i++) {
      const idx = start + i;
      const x = idx >= 0 && idx < samples.length ? samples[idx] : 0;
      re[i] = x * hann[i];
      im[i] = 0;
      sq += x * x;
    }
    for (let i = winLen; i < nfft; i++) {
      re[i] = 0;
      im[i] = 0;
    }
    frameEnergy[f] = Math.sqrt(sq / winLen);
    fftRadix2InPlace(re, im);

    for (let k = 0; k < bins; k++) {
      mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * normScale;
    }

    // High-resolution sub-bass (55-135 Hz) spectral flatness (helps separate wide PM thump from tonal bass)
    let sLog = 0;
    let sSum = 0;
    const sCnt = Math.max(1, kSubHi - kSubLo + 1);
    for (let k = kSubLo; k <= kSubHi; k++) {
      const m = mag[k];
      sSum += m;
      sLog += Math.log(m + 1e-8);
    }
    const sArith = sSum / sCnt;
    subFlatnessHiRes[f] = sArith > 1e-8 ? clamp(Math.exp(sLog / sCnt) / sArith, 0, 1) : 0;

    const pArr = new Float32Array(midiSpan);
    const nArr = new Float32Array(midiSpan);
    const hArr = new Float32Array(midiSpan);

    for (let idx = 0; idx < midiSpan; idx++) {
      const spec = semitoneSpec[idx];
      let bestVal = 0;
      for (let k = spec.kLo; k <= spec.kHi; k++) {
        let val = mag[k];
        let peakK = k;
        // Parabolic peak interpolation when k is a local spectral maximum
        if (k > 1 && k < bins - 1 && mag[k] >= mag[k - 1] && mag[k] >= mag[k + 1]) {
          const a = mag[k - 1];
          const b = mag[k];
          const c = mag[k + 1];
          const denom = a - 2 * b + c;
          if (Math.abs(denom) > 1e-12) {
            const delta = clamp(0.5 * (a - c) / denom, -0.5, 0.5);
            peakK = k + delta;
            val = b - 0.25 * (a - c) * delta;
          }
        }
        const peakHz = peakK * df;
        const centsOff = Math.abs(1200 * Math.log2(Math.max(1e-6, peakHz / spec.freq)));
        if (centsOff <= 32) {
          // Gaussian cents selectivity: 1.0 at 0 cents, ~0.68 at +-20 cents, tapers smoothly to 32 cents
          const w = centsOff <= 20
            ? Math.exp(-0.5 * (centsOff / 23) ** 2)
            : Math.exp(-0.5 * (centsOff / 18) ** 2);
          const weighted = val * w;
          if (weighted > bestVal) bestVal = weighted;
        }
      }
      pArr[idx] = bestVal;
      if (spec.midi >= minMidi && spec.midi <= maxMidi && bestVal > globalPeakMag) {
        globalPeakMag = bestVal;
      }

      // Estimate local broadband noise floor using the 30th percentile in [0.78*f .. 1.28*f]
      const nfVals = [];
      for (let k = spec.nfLo; k <= spec.nfHi; k++) {
        if (k < spec.kLo - 1 || k > spec.kHi + 1) nfVals.push(mag[k]);
      }
      if (nfVals.length) {
        nfVals.sort((a, b) => a - b);
        nArr[idx] = nfVals[Math.floor(nfVals.length * 0.30)];
      } else {
        nArr[idx] = 0;
      }
    }

    // Bell-tone narrowband harmonicity score for pitches >= 330 Hz (MIDI >= 64)
    for (let idx = 0; idx < midiSpan; idx++) {
      const spec = semitoneSpec[idx];
      if (spec.midi < 64 || spec.midi > maxMidi) continue;
      const e1 = pArr[idx] * pArr[idx];
      if (e1 <= 1e-10) continue;
      let upperE = 0;
      for (let h = 1; h <= 3; h++) {
        const hIdx = idx + HARMONIC_OFFSETS[h];
        if (hIdx < midiSpan) upperE += pArr[hIdx] * pArr[hIdx];
      }
      // Fundamental dominance: pure bell harmonics concentrate >65% of partial power in f0
      const fundDom = e1 / (e1 + upperE + EPS);

      // Spectral crest factor in [0.85*f0 .. 3.2*f0] (high for sparse bell harmonics, lower for rich plucked strings)
      const cLo = clamp(Math.floor((spec.freq * 0.85) / df), 1, bins - 1);
      const cHi = clamp(Math.ceil((spec.freq * 3.2) / df), cLo, bins - 1);
      let meanP = 0;
      let maxP = 0;
      for (let k = cLo; k <= cHi; k++) {
        const p = mag[k] * mag[k];
        meanP += p;
        if (p > maxP) maxP = p;
      }
      meanP /= Math.max(1, cHi - cLo + 1);
      const crest = meanP > EPS ? maxP / meanP : 0;
      // Normalize crest (typically 8-20 for rich guitar, 28-80+ for pure harmonics)
      const crestScore = clamp((crest - 14) / 36, 0, 1);
      const snrScore = clamp((pArr[idx] / (nArr[idx] + 1e-7) - 3) / 14, 0, 1);
      hArr[idx] = clamp(0.60 * fundDom + 0.25 * crestScore + 0.15 * snrScore, 0, 1);
    }

    rawMag[f] = pArr;
    noiseFloor[f] = nArr;
    harmonicity[f] = hArr;
  }

  // Pass 2: Klapuri-style iterative harmonic salience & fundamental extraction per frame
  const absFloor = Math.max(globalPeakMag * 0.018, 1e-5);
  for (let f = 0; f < nFrames; f++) {
    const { sal, active } = extractFundamentals(
      rawMag[f],
      noiseFloor[f],
      loMidi,
      minMidi,
      maxMidi,
      absFloor
    );
    salience[f] = sal;
    activeMask[f] = active;
  }

  return {
    sr,
    hop,
    hopSec,
    nFrames,
    loMidi,
    hiMidi,
    minMidi,
    maxMidi,
    midiSpan,
    globalPeakMag: Math.max(globalPeakMag, 1e-6),
    rawMag,
    noiseFloor,
    salience,
    harmonicity,
    activeMask,
    subFlatnessHiRes,
    frameEnergy,
  };
}

/**
 * Extract active fundamentals from a semitone magnitude vector using
 * fundamental-gated harmonic summation + iterative overtone subtraction.
 */
function extractFundamentals(pArr, nArr, loMidi, minMidi, maxMidi, absFloor, maxPoly = 7) {
  const midiSpan = pArr.length;
  const residual = new Float32Array(midiSpan);
  const sal = new Float32Array(midiSpan);
  const active = new Uint8Array(midiSpan);

  let maxRes = 0;
  for (let idx = 0; idx < midiSpan; idx++) {
    const midi = loMidi + idx;
    const snrGate = midi <= 44 ? 1.45 : 1.75;
    const excess = pArr[idx] > nArr[idx] * snrGate ? Math.max(0, pArr[idx] - nArr[idx] * 0.85) : 0;
    residual[idx] = excess;
    if (midi >= minMidi && midi <= maxMidi && excess > maxRes) maxRes = excess;
  }

  if (maxRes < absFloor) {
    return { sal, active };
  }

  const startIdx = minMidi - loMidi;
  const endIdx = maxMidi - loMidi;
  const gamma = 0.72; // Sub-linear compression balances bass fundamental vs upper partials
  const stopThresh = Math.max(absFloor, maxRes * 0.14);

  for (let iter = 0; iter < maxPoly; iter++) {
    let bestIdx = -1;
    let bestScore = 0;

    for (let idx = startIdx; idx <= endIdx; idx++) {
      if (active[idx]) continue;
      const r0 = residual[idx];
      if (r0 < stopThresh * 0.45) continue;

      // Reject monotonic main-lobe shoulders of a stronger adjacent semitone in the raw spectrum
      const midi = loMidi + idx;
      if (midi <= 54) {
        const leftRaw = idx > 0 ? pArr[idx - 1] : 0;
        const rightRaw = idx + 1 < midiSpan ? pArr[idx + 1] : 0;
        if (leftRaw > pArr[idx] * 1.12 || rightRaw > pArr[idx] * 1.12) continue;
      }

      // Low register (MIDI <= 48, 65-131 Hz): real plucked guitar bass strings always excite
      // 2nd/3rd harmonics (m+12 / m+19), whereas PM soundhole thumps are broadband without harmonics.
      if (midi <= 48) {
        const r2 = idx + 12 < midiSpan ? pArr[idx + 12] : 0;
        const r3 = idx + 19 < midiSpan ? pArr[idx + 19] : 0;
        const n2 = idx + 12 < midiSpan ? nArr[idx + 12] : 0;
        const n3 = idx + 19 < midiSpan ? nArr[idx + 19] : 0;
        const hasH2 = r2 > n2 * 1.45 && r2 > pArr[idx] * 0.16;
        const hasH3 = r3 > n3 * 1.45 && r3 > pArr[idx] * 0.12;
        if (!hasH2 && !hasH3) continue;
      }

      const c0 = Math.pow(r0, gamma);
      let score = HARMONIC_WEIGHTS[0] * c0;
      for (let h = 1; h < HARMONIC_OFFSETS.length; h++) {
        const hIdx = idx + HARMONIC_OFFSETS[h];
        if (hIdx >= midiSpan) break;
        const rh = residual[hIdx];
        if (rh > 0) {
          // Fundamental-gated cap prevents sub-octave ghosts when r0 is tiny
          const capped = Math.min(rh, r0 * HARMONIC_CAP_MULT[h]);
          score += HARMONIC_WEIGHTS[h] * Math.pow(capped, gamma);
        }
      }
      // Slight preference against picking a pitch whose exact octave below already owns high energy
      const subIdx = idx - 12;
      if (subIdx >= startIdx && active[subIdx] && r0 < pArr[subIdx] * 0.45) {
        score *= 0.65;
      }

      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }

    if (bestIdx < 0) break;
    const pickedMag = residual[bestIdx];
    if (pickedMag < stopThresh && bestScore < Math.pow(stopThresh, gamma) * 1.35) break;

    active[bestIdx] = 1;
    sal[bestIdx] = Math.max(sal[bestIdx], pickedMag);

    // Iteratively cancel harmonic series of picked fundamental from residual
    const baseEst = pickedMag;
    for (let h = 0; h < HARMONIC_OFFSETS.length; h++) {
      const hIdx = bestIdx + HARMONIC_OFFSETS[h];
      if (hIdx >= midiSpan) break;
      const remove = h === 0
        ? residual[hIdx] * HARMONIC_SUB_ALPHA[0]
        : Math.min(residual[hIdx], baseEst * HARMONIC_CAP_MULT[h] * HARMONIC_SUB_ALPHA[h]);
      residual[hIdx] = Math.max(0, residual[hIdx] - remove);
    }

    // Attenuate Hann window main-lobe skirt on immediate neighboring semitones in low register
    const pickedMidi = loMidi + bestIdx;
    const skirtRadius = pickedMidi <= 44 ? 2 : pickedMidi <= 52 ? 1 : 0;
    for (let d = 1; d <= skirtRadius; d++) {
      const atten = d === 1 ? 0.85 : 0.55;
      if (bestIdx - d >= 0 && pArr[bestIdx - d] < pArr[bestIdx] * 0.85) {
        residual[bestIdx - d] *= (1 - atten);
      }
      if (bestIdx + d < midiSpan && pArr[bestIdx + d] < pArr[bestIdx] * 0.85) {
        residual[bestIdx + d] *= (1 - atten);
      }
    }
  }

  return { sal, active };
}

/**
 * Group frame-level active fundamentals into clean note events.
 */
function trackPitchEvents(pitchFeat) {
  const { nFrames, hopSec, loMidi, minMidi, maxMidi, salience, activeMask, harmonicity, globalPeakMag } = pitchFeat;
  if (nFrames === 0) return [];

  const events = [];
  const startIdx = minMidi - loMidi;
  const endIdx = maxMidi - loMidi;

  for (let idx = startIdx; idx <= endIdx; idx++) {
    const midi = loMidi + idx;
    let f = 0;
    while (f < nFrames) {
      if (!activeMask[f][idx]) {
        f++;
        continue;
      }
      const startF = f;
      let endF = f;
      let peakSal = salience[f][idx];
      let harmSum = 0;
      let harmCnt = 0;
      let gap = 0;

      while (f < nFrames) {
        if (activeMask[f][idx]) {
          endF = f;
          gap = 0;
          if (salience[f][idx] > peakSal) peakSal = salience[f][idx];
          if (midi >= 64) {
            harmSum += harmonicity[f][idx];
            harmCnt++;
          }
          f++;
        } else {
          gap++;
          if (gap > 1) break; // Bridge single-frame dropouts
          f++;
        }
      }

      const lenFrames = endF - startF + 1;
      if (lenFrames >= 2 && peakSal >= globalPeakMag * 0.045) {
        const durSec = lenFrames * hopSec;
        events.push({
          timeSec: round(startF * hopSec, 3),
          durationSec: round(durSec, 3),
          midi,
          note: midiToNoteName(midi),
          strength: round(clamp(peakSal / globalPeakMag, 0, 1), 3),
          harmonicScore: round(harmCnt > 0 ? harmSum / harmCnt : 0, 3),
        });
      }
    }
  }

  events.sort((a, b) => a.timeSec - b.timeSec || a.midi - b.midi);
  return events;
}

/**
 * Detect percussion candidates ('pm' palm kick & 'body_slap' / AM / dead-strum) from fast + pitch STFTs.
 */
function detectPercussionCandidates(fast, pitchFeat) {
  const { nFrames, hopSec, subPow, subPeakHz, hiPercPow, hiFlatness, hiPeakHz, frameRms } = fast;
  if (nFrames < 8) return [];

  let globalMaxSub = 0;
  let globalMaxHi = 0;
  let globalMaxRms = 0;
  for (let i = 0; i < nFrames; i++) {
    if (subPow[i] > globalMaxSub) globalMaxSub = subPow[i];
    if (hiPercPow[i] > globalMaxHi) globalMaxHi = hiPercPow[i];
    if (frameRms[i] > globalMaxRms) globalMaxRms = frameRms[i];
  }
  const refPower = Math.max(globalMaxRms * globalMaxRms, 1e-8);
  const candidates = [];

  // 1. PM palm-kick candidates: strong 55-135 Hz thump with sharp transient-to-sustain decay
  const minPmGap = Math.round(0.11 / hopSec);
  let lastPmFrame = -minPmGap * 2;

  for (let i = 2; i < nFrames - 3; i++) {
    const p = subPow[i];
    if (p < globalMaxSub * 0.14 || p < refPower * 0.015) continue;

    // Local maximum in +-30 ms
    let isMax = true;
    for (let j = Math.max(0, i - 3); j <= Math.min(nFrames - 1, i + 3); j++) {
      if (j !== i && subPow[j] > p) { isMax = false; break; }
      if (j < i && subPow[j] === p) { isMax = false; break; }
    }
    if (!isMax) continue;

    // Pre-onset baseline (-50..-20 ms)
    let pre = 0;
    let preCnt = 0;
    for (let j = Math.max(0, i - 5); j <= Math.max(0, i - 2); j++) { pre += subPow[j]; preCnt++; }
    pre = preCnt ? pre / preCnt : 0;

    // Peak onset energy (0..30 ms) vs trailing sustain energy (90..170 ms later)
    let onsetMax = p;
    for (let j = i; j <= Math.min(nFrames - 1, i + 2); j++) {
      if (subPow[j] > onsetMax) onsetMax = subPow[j];
    }
    let sustain = 0;
    let susCnt = 0;
    for (let j = Math.min(nFrames - 1, i + 9); j <= Math.min(nFrames - 1, i + 17); j++) {
      sustain += subPow[j];
      susCnt++;
    }
    sustain = susCnt ? sustain / susCnt : 0;

    const jumpRatio = onsetMax / (pre + refPower * 0.004);
    const transientRatio = onsetMax / (sustain + refPower * 0.004);

    // High-res sub-band spectral flatness around this frame (PM cavity thump is wider than a single string line)
    const pFrame = pitchFeat
      ? clamp(Math.round((i * hopSec) / pitchFeat.hopSec), 0, Math.max(0, pitchFeat.nFrames - 1))
      : 0;
    const subFlat = pitchFeat && pitchFeat.nFrames ? pitchFeat.subFlatnessHiRes[pFrame] : 0.3;

    // Simultaneous brief skin/wood contact click in 1500-6500 Hz
    const hiNear = Math.max(
      hiPercPow[Math.max(0, i - 1)],
      hiPercPow[i],
      hiPercPow[Math.min(nFrames - 1, i + 1)]
    );
    let hiPre = 0;
    for (let j = Math.max(0, i - 4); j <= Math.max(0, i - 2); j++) hiPre += hiPercPow[j];
    hiPre /= 3;
    const hasContactClick = hiNear > hiPre * 2.2 && hiNear > refPower * 0.0004;

    const isPm =
      jumpRatio >= 2.1 &&
      (transientRatio >= 3.2 || (transientRatio >= 2.1 && (subFlat >= 0.30 || hasContactClick)));

    if (isPm && i - lastPmFrame >= minPmGap) {
      candidates.push({
        timeSec: round(i * hopSec, 3),
        kind: 'pm',
        energyDb: round(10 * Math.log10(onsetMax / refPower + EPS), 2),
        peakHz: round(clamp(subPeakHz[i], 45, 150), 1),
      });
      lastPmFrame = i;
    }
  }

  // 2. Body slap / AM / dead-strum candidates: broadband 1500-6500 Hz short burst (< 40 ms decay)
  const minSlapGap = Math.round(0.08 / hopSec);
  let lastSlapFrame = -minSlapGap * 2;

  for (let i = 2; i < nFrames - 4; i++) {
    const p = hiPercPow[i];
    if (p < globalMaxHi * 0.14 || p < refPower * 0.0025) continue;

    let isMax = true;
    for (let j = Math.max(0, i - 2); j <= Math.min(nFrames - 1, i + 2); j++) {
      if (j !== i && hiPercPow[j] > p) { isMax = false; break; }
      if (j < i && hiPercPow[j] === p) { isMax = false; break; }
    }
    if (!isMax) continue;

    let pre = 0;
    let preCnt = 0;
    for (let j = Math.max(0, i - 4); j <= Math.max(0, i - 2); j++) { pre += hiPercPow[j]; preCnt++; }
    pre = preCnt ? pre / preCnt : 0;

    let tail = 0;
    let tailCnt = 0;
    for (let j = Math.min(nFrames - 1, i + 4); j <= Math.min(nFrames - 1, i + 7); j++) {
      tail += hiPercPow[j];
      tailCnt++;
    }
    tail = tailCnt ? tail / tailCnt : 0;

    const riseRatio = p / (pre + refPower * 0.0002);
    const decayRatio = p / (tail + refPower * 0.0002);
    const flatness = hiFlatness[i];

    // Broadband, very fast decay (< 40 ms), not dominated by a pure PM kick at the exact same instant
    const pmOverlap = candidates.some((c) => c.kind === 'pm' && Math.abs(c.timeSec - i * hopSec) < 0.03);
    if (!pmOverlap && riseRatio >= 4.5 && decayRatio >= 3.8 && flatness >= 0.32 && i - lastSlapFrame >= minSlapGap) {
      candidates.push({
        timeSec: round(i * hopSec, 3),
        kind: 'body_slap',
        energyDb: round(10 * Math.log10(p / refPower + EPS), 2),
        peakHz: round(clamp(hiPeakHz[i], 1500, 6500), 1),
      });
      lastSlapFrame = i;
    }
  }

  candidates.sort((a, b) => a.timeSec - b.timeSec);
  return candidates;
}

/**
 * Analyze a reference audio recording (WAV path, Buffer, or { mono, sampleRate })
 * into musical onsets, tempo/beats, polyphonic pitch events, and percussion candidates.
 */
function analyzeReferenceAudio(input, { bpmHint, minMidi = 36, maxMidi = 96, hopMs = 20 } = {}) {
  const audio = toAnalysisMono(input);
  const fast = computeFastFeatures(audio.samples, audio.sampleRate);
  const onsets = detectOnsets(fast);
  const { estimatedBpm, beatsSec } = estimateTempoAndBeats(fast, audio.durationSec, bpmHint);
  const pitchFeat = computePitchFeatures(audio.samples, { minMidi, maxMidi, hopMs });
  const pitchEvents = trackPitchEvents(pitchFeat);
  const percussionCandidates = detectPercussionCandidates(fast, pitchFeat);

  const uniqueMidis = [...new Set(pitchEvents.map((e) => e.midi))].sort((a, b) => a - b);
  const harmonicCount = pitchEvents.filter((e) => e.midi >= 64 && e.harmonicScore >= 0.68).length;
  const pmCount = percussionCandidates.filter((c) => c.kind === 'pm').length;
  const slapCount = percussionCandidates.filter((c) => c.kind === 'body_slap').length;

  const summary = {
    durationSec: round(audio.durationSec, 3),
    estimatedBpm,
    onsetCount: onsets.length,
    pitchEventCount: pitchEvents.length,
    uniquePitchCount: uniqueMidis.length,
    lowestNote: uniqueMidis.length ? midiToNoteName(uniqueMidis[0]) : null,
    highestNote: uniqueMidis.length ? midiToNoteName(uniqueMidis[uniqueMidis.length - 1]) : null,
    harmonicCandidateCount: harmonicCount,
    pmCandidateCount: pmCount,
    bodySlapCandidateCount: slapCount,
  };

  return {
    durationSec: round(audio.durationSec, 3),
    sampleRate: audio.origSampleRate,
    estimatedBpm,
    beatsSec,
    onsets,
    pitchEvents,
    percussionCandidates,
    summary,
  };
}

/**
 * Estimate time offset between ref and synth via normalized cross-correlation
 * of 10 ms onset strength envelopes over [-maxLagMs, +maxLagMs].
 *
 * Sign convention:
 *   detectedOffsetMs = (t_ref - t_synth) * 1000
 *   e.g. if ref has +120 ms silence prepended compared to synth, detectedOffsetMs ~= +120.
 */
function estimateAlignmentOffset(fastRef, fastSynth, maxLagMs = 450) {
  const envA = fastRef.flux;
  const envB = fastSynth.flux;
  const nA = envA.length;
  const nB = envB.length;
  const hopSec = fastRef.hopSec;
  if (nA < 5 || nB < 5) return { detectedOffsetMs: 0, alignmentCorrelation: 0 };

  // Also blend positive RMS derivative for pure-percussive or very smooth passages
  const buildCurve = (fast) => {
    const n = fast.nFrames;
    const out = new Float32Array(n);
    let maxFl = 0;
    let maxDr = 0;
    const dr = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (fast.flux[i] > maxFl) maxFl = fast.flux[i];
      if (i > 0) {
        const d = Math.max(0, fast.frameRms[i] - fast.frameRms[i - 1]);
        dr[i] = d;
        if (d > maxDr) maxDr = d;
      }
    }
    const invFl = maxFl > 1e-8 ? 1 / maxFl : 0;
    const invDr = maxDr > 1e-8 ? 1 / maxDr : 0;
    for (let i = 0; i < n; i++) {
      out[i] = 0.78 * fast.flux[i] * invFl + 0.22 * dr[i] * invDr;
    }
    return out;
  };

  const a = buildCurve(fastRef);
  const b = buildCurve(fastSynth);
  const maxLag = Math.min(Math.round((maxLagMs / 1000) / hopSec), Math.max(0, Math.min(nA, nB) - 8));

  const corrAt = (lag) => {
    // Compare a[t + lag] with b[t]
    const tStart = Math.max(0, -lag);
    const tEnd = Math.min(nB, nA - lag);
    const len = tEnd - tStart;
    if (len < 6) return 0;

    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let t = tStart; t < tEnd; t++) {
      const va = a[t + lag];
      const vb = b[t];
      dot += va * vb;
      normA += va * va;
      normB += vb * vb;
    }
    const denom = Math.sqrt(normA * normB);
    return denom > 1e-10 ? dot / denom : 0;
  };

  let bestLag = 0;
  let bestCorr = corrAt(0);
  const scores = new Map();
  scores.set(0, bestCorr);

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const c = corrAt(lag);
    scores.set(lag, c);
    if (c > bestCorr + 1e-6) {
      bestCorr = c;
      bestLag = lag;
    }
  }

  // Sub-frame parabolic interpolation around bestLag
  let refinedLag = bestLag;
  if (bestLag > -maxLag && bestLag < maxLag) {
    const cL = scores.get(bestLag - 1) ?? bestCorr;
    const cC = bestCorr;
    const cR = scores.get(bestLag + 1) ?? bestCorr;
    const denom = cL - 2 * cC + cR;
    if (denom < -1e-9) {
      refinedLag = bestLag + clamp(0.5 * (cL - cR) / denom, -0.5, 0.5);
    }
  }

  return {
    detectedOffsetMs: round(refinedLag * hopSec * 1000, 2),
    alignmentCorrelation: round(clamp(bestCorr, 0, 1), 4),
  };
}

/**
 * Pure-Node equivalent of Genmu's packages/score/clock.js timing(p) for bar/beat mapping.
 */
function buildBarGrid({ project, fromBar = 1, toBar, bpm, durationSec, anchorSec = 0 }) {
  const grid = [];
  if (project && typeof project === 'object') {
    const bars = Array.isArray(project.bars) && project.bars.length
      ? project.bars
      : (Array.isArray(project.tracks) && project.tracks[project.activeTrack || 0]?.bars) || [];
    if (bars.length > 0) {
      const projBpm = Number.isFinite(project.bpm) && project.bpm > 0 ? project.bpm : 100;
      const projBase = Number.isFinite(project.base) && project.base > 0 ? project.base : projBpm;
      let time = 0;
      let rate = 60 / (projBpm * 960);
      const barTimes = [];
      for (const b of bars) {
        const bStart = time;
        const bLen = Number.isFinite(b.len) && b.len > 0 ? b.len : ((b.n || 4) * 3840) / (b.d || 4);
        let last = 0;
        for (const [x, v] of (b.tempo || [])) {
          time += (x - last) * rate;
          last = x;
          rate = (60 * projBase) / (v * projBpm * 960);
        }
        time += (bLen - last) * rate;
        barTimes.push({
          n: b.n || 4,
          d: b.d || 4,
          len: bLen,
          startSec: bStart,
          endSec: time,
        });
      }
      const fromIdx = clamp((Number.isFinite(fromBar) ? Math.floor(fromBar) : 1) - 1, 0, barTimes.length - 1);
      const toIdx = clamp(
        (Number.isFinite(toBar) ? Math.floor(toBar) : barTimes.length) - 1,
        fromIdx,
        barTimes.length - 1
      );
      const segStart = barTimes[fromIdx].startSec;
      for (let i = fromIdx; i <= toIdx; i++) {
        const bt = barTimes[i];
        const relStart = bt.startSec - segStart + anchorSec;
        const relEnd = bt.endSec - segStart + anchorSec;
        const beatsPerBar = bt.len / 960; // quarter-note beats (matching 960 ticks/beat)
        grid.push({
          bar: i + 1,
          startSec: relStart,
          endSec: relEnd,
          beatsPerBar,
        });
      }
      return grid;
    }
  }

  if (Number.isFinite(bpm) && bpm > 0) {
    const barDur = 4 * (60 / bpm);
    const startBar = Number.isFinite(fromBar) ? Math.max(1, Math.floor(fromBar)) : 1;
    const maxBars = Number.isFinite(toBar)
      ? Math.max(1, Math.floor(toBar) - startBar + 1)
      : Math.max(1, Math.ceil(Math.max(0.1, durationSec - anchorSec) / barDur));
    for (let i = 0; i < maxBars; i++) {
      const s = anchorSec + i * barDur;
      const e = Math.min(durationSec, s + barDur);
      if (s >= durationSec) break;
      grid.push({
        bar: startBar + i,
        startSec: s,
        endSec: e,
        beatsPerBar: 4,
      });
    }
  }
  return grid;
}

function locateBarBeat(timeSec, barGrid) {
  if (!barGrid || !barGrid.length) return {};
  for (let i = 0; i < barGrid.length; i++) {
    const b = barGrid[i];
    if (timeSec < b.endSec || i === barGrid.length - 1) {
      const frac = b.endSec > b.startSec ? clamp((timeSec - b.startSec) / (b.endSec - b.startSec), 0, 0.999) : 0;
      const beat = round(1 + frac * b.beatsPerBar, 2);
      return { bar: b.bar, beat };
    }
  }
  return {};
}

/**
 * Greedy bipartite onset matching within +-tolSec; returns onsetF1 and matched timestamp pairs.
 */
function matchOnsetPairs(onsetsRef, onsetsSynth, tolSec = 0.045) {
  if (!onsetsRef.length && !onsetsSynth.length) return { onsetF1: 1, pairs: [] };
  if (!onsetsRef.length || !onsetsSynth.length) return { onsetF1: 0, pairs: [] };
  const used = new Uint8Array(onsetsSynth.length);
  const pairs = [];
  for (let i = 0; i < onsetsRef.length; i++) {
    const tr = onsetsRef[i].timeSec;
    let bestJ = -1;
    let bestDist = tolSec + 1e-6;
    for (let j = 0; j < onsetsSynth.length; j++) {
      if (used[j]) continue;
      const d = Math.abs(onsetsSynth[j].timeSec - tr);
      if (d <= bestDist) {
        bestDist = d;
        bestJ = j;
      }
    }
    if (bestJ >= 0) {
      used[bestJ] = 1;
      pairs.push({ refTimeSec: tr, synthTimeSec: onsetsSynth[bestJ].timeSec });
    }
  }
  const prec = pairs.length / onsetsSynth.length;
  const rec = pairs.length / onsetsRef.length;
  const onsetF1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
  return { onsetF1, pairs };
}

/**
 * Compute onset matching F1 with +-tolSec greedy bipartite matching.
 */
function computeOnsetF1(onsetsRef, onsetsSynth, tolSec = 0.045) {
  return matchOnsetPairs(onsetsRef, onsetsSynth, tolSec).onsetF1;
}

/**
 * Compute 4-band acoustic guitar spectral balance and brightness tilt (synth - ref in dB)
 * over gain-aligned active frames in [startF, endF).
 */
function computeSpectralBalance(fastRef, fastSynth, gainScale, activeRmsFloor, startF = 0, endF = null) {
  const n = Math.min(fastRef.nFrames, fastSynth.nFrames);
  const lo = clamp(startF, 0, n);
  const hi = endF == null ? n : clamp(endF, lo, n);
  const zero = {
    activeCount: 0,
    spectralBalance: {
      lowBodyDeltaDb: 0,
      woodMidDeltaDb: 0,
      presenceDeltaDb: 0,
      brillianceDeltaDb: 0,
    },
    brightnessDeltaDb: 0,
  };
  if (hi <= lo) return zero;

  const gainPowScale = gainScale * gainScale;
  const floor = Math.max(activeRmsFloor || 0, 1e-5);
  let activeCount = 0;
  let refLowBody = 0, synLowBody = 0;
  let refWoodMid = 0, synWoodMid = 0;
  let refPresence = 0, synPresence = 0;
  let refBrilliance = 0, synBrilliance = 0;
  let refLowMid = 0, synLowMid = 0;

  for (let i = lo; i < hi; i++) {
    if (fastRef.frameRms[i] < floor || fastSynth.frameRms[i] * gainScale < floor) continue;
    activeCount++;
    refLowBody += fastRef.lowBodyPow[i];
    synLowBody += fastSynth.lowBodyPow[i] * gainPowScale;
    refWoodMid += fastRef.woodMidPow[i];
    synWoodMid += fastSynth.woodMidPow[i] * gainPowScale;
    refPresence += fastRef.presencePow[i];
    synPresence += fastSynth.presencePow[i] * gainPowScale;
    refBrilliance += fastRef.brilliancePow[i];
    synBrilliance += fastSynth.brilliancePow[i] * gainPowScale;
    refLowMid += fastRef.lowMidTiltPow[i];
    synLowMid += fastSynth.lowMidTiltPow[i] * gainPowScale;
  }

  if (activeCount < 3) return { ...zero, activeCount };

  const refHigh = refPresence + refBrilliance;
  const synHigh = synPresence + synBrilliance;
  const totalRefPow = refLowBody + refWoodMid + refHigh;
  const powFloor = Math.max(1e-12, totalRefPow * 1e-6);

  const bandDb = (synP, refP) => {
    if (synP <= powFloor && refP <= powFloor) return 0;
    return round(clamp(10 * Math.log10((synP + powFloor) / (refP + powFloor)), -36, 36), 2);
  };

  const synthTiltDb = 10 * Math.log10((synHigh + powFloor) / (synLowMid + powFloor));
  const refTiltDb = 10 * Math.log10((refHigh + powFloor) / (refLowMid + powFloor));

  return {
    activeCount,
    spectralBalance: {
      lowBodyDeltaDb: bandDb(synLowBody, refLowBody),
      woodMidDeltaDb: bandDb(synWoodMid, refWoodMid),
      presenceDeltaDb: bandDb(synPresence, refPresence),
      brillianceDeltaDb: bandDb(synBrilliance, refBrilliance),
    },
    brightnessDeltaDb: round(clamp(synthTiltDb - refTiltDb, -36, 36), 2),
  };
}

/**
 * Measure gain-invariant onset attack sharpness (crest + 4 ms envelope rise slope relative
 * to 30..90 ms post-attack body RMS) across matched onset pairs.
 */
function measureOnsetSharpnessDb(samples, sr, onsetSec, nextOnsetSec, minBodyRms) {
  const n = samples.length;
  if (!n) return null;

  const bodyStart = clamp(Math.round((onsetSec + 0.030) * sr), 0, n);
  const rawBodyEndSec = nextOnsetSec != null && nextOnsetSec > onsetSec + 0.055
    ? Math.min(onsetSec + 0.090, nextOnsetSec - 0.010)
    : onsetSec + 0.090;
  const bodyEnd = clamp(Math.round(rawBodyEndSec * sr), bodyStart, n);
  if (bodyEnd - bodyStart < 48) return null;

  let bodySq = 0;
  for (let i = bodyStart; i < bodyEnd; i++) bodySq += samples[i] * samples[i];
  const bodyRms = Math.sqrt(bodySq / (bodyEnd - bodyStart));
  if (bodyRms < minBodyRms) return null;

  const atkStart = clamp(Math.round((onsetSec - 0.005) * sr), 0, n);
  const atkEnd = clamp(Math.round((onsetSec + 0.020) * sr), atkStart, n);
  if (atkEnd <= atkStart) return null;

  let attackPeak = 0;
  for (let i = atkStart; i < atkEnd; i++) {
    const a = Math.abs(samples[i]);
    if (a > attackPeak) attackPeak = a;
  }
  const crestDb = 20 * Math.log10((attackPeak + 1e-7) / (bodyRms + 1e-7));

  // 4 ms short-window RMS rise slope across [onset - 20 ms, onset + 40 ms]
  const step = Math.max(16, Math.round(0.004 * sr));
  const envStart = Math.round((onsetSec - 0.020) * sr);
  const envEnd = Math.round((onsetSec + 0.040) * sr);
  const winRms = (s0) => {
    const lo = clamp(s0, 0, n);
    const hi = clamp(s0 + step, 0, n);
    if (hi <= lo) return 0;
    let sq = 0;
    for (let i = lo; i < hi; i++) sq += samples[i] * samples[i];
    return Math.sqrt(sq / (hi - lo));
  };
  let prevR = winRms(envStart - step);
  let maxRise = 0;
  for (let s0 = envStart; s0 < envEnd; s0 += step) {
    const curR = winRms(s0);
    const d = curR - prevR;
    if (d > maxRise) maxRise = d;
    prevR = curR;
  }
  const riseDb = 20 * Math.log10((Math.max(maxRise, 1e-7)) / (bodyRms + 1e-7));
  return 0.5 * crestDb + 0.5 * riseDb;
}

function computeTransientSharpnessDeltas(refSamples, synthSamples, sr, matchedPairs, onsetsRef, onsetsSynth, activeRmsFloor) {
  const minBodyRms = Math.max((activeRmsFloor || 0) * 0.45, 1e-5);
  const nextAfter = (list, tSec) => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].timeSec > tSec + 0.005) return list[i].timeSec;
    }
    return null;
  };
  const perOnset = [];
  for (const pair of matchedPairs) {
    const refVal = measureOnsetSharpnessDb(refSamples, sr, pair.refTimeSec, nextAfter(onsetsRef, pair.refTimeSec), minBodyRms);
    const synVal = measureOnsetSharpnessDb(synthSamples, sr, pair.synthTimeSec, nextAfter(onsetsSynth, pair.synthTimeSec), minBodyRms);
    if (refVal == null || synVal == null) continue;
    perOnset.push({
      timeSec: pair.refTimeSec,
      deltaDb: clamp(synVal - refVal, -30, 30),
    });
  }
  const globalDeltaDb = perOnset.length ? round(medianOf(perOnset.map((p) => p.deltaDb)), 2) : 0;
  return { globalDeltaDb, perOnset };
}

/**
 * Detect post-onset sustain ring-over windows (>= 180 ms) where reference decays cleanly
 * (>= 18 dB below preceding local peak, or near silence) while gain-aligned synth remains
 * loud (>= +9 dB above reference and above active tail floor).
 */
function detectRingoverMismatches({ fastRef, fastSynth, pitchSynth, onsetsRef = [], onsetsSynth = [], gainScale, barGrid }) {
  const nFast = Math.min(fastRef.nFrames, fastSynth.nFrames);
  const hopSec = fastRef.hopSec;
  if (nFast < 20) return { hints: [], sustainTailDeltaDb: 0 };

  let globalRefPeakRms = 0;
  for (let i = 0; i < nFast; i++) {
    if (fastRef.frameRms[i] > globalRefPeakRms) globalRefPeakRms = fastRef.frameRms[i];
  }
  if (globalRefPeakRms < 1e-5) return { hints: [], sustainTailDeltaDb: 0 };

  const tailFloor = globalRefPeakRms * 0.05;
  const nearSilenceFloor = globalRefPeakRms * 0.025;
  const lookbackFrames = Math.round(2.5 / hopSec); // 2.5 s lookback for preceding peak
  const decayFactor = Math.pow(10, -18 / 20); // -18 dB

  // O(nFast) sliding-window maximum of refRms over [i - lookbackFrames, i - 3]
  const dequeIdx = new Int32Array(nFast);
  let head = 0;
  let tail = 0;
  const recentPeak = new Float32Array(nFast);
  for (let i = 0; i < nFast; i++) {
    const enter = i - 3;
    if (enter >= 0) {
      const v = fastRef.frameRms[enter];
      while (tail > head && fastRef.frameRms[dequeIdx[tail - 1]] <= v) tail--;
      dequeIdx[tail++] = enter;
    }
    const expire = i - lookbackFrames;
    while (head < tail && dequeIdx[head] < expire) head++;
    recentPeak[i] = tail > head ? fastRef.frameRms[dequeIdx[head]] : 0;
  }

  const flagged = new Uint8Array(nFast);
  const excessDbArr = new Float32Array(nFast);
  for (let i = 0; i < nFast; i++) {
    const refR = fastRef.frameRms[i];
    const synR = fastSynth.frameRms[i] * gainScale;
    const prevPeak = recentPeak[i];
    const refDecayed = prevPeak >= globalRefPeakRms * 0.10 && (refR <= prevPeak * decayFactor || refR <= nearSilenceFloor);
    const exDb = 20 * Math.log10((synR + 1e-7) / (refR + 1e-7));
    if (refDecayed && synR >= tailFloor && exDb >= 9.0) {
      flagged[i] = 1;
      excessDbArr[i] = clamp(exDb, 0, 40);
    }
  }

  const minRunFrames = Math.max(1, Math.round(0.18 / hopSec)); // >= 180 ms
  const hints = [];
  const allExcess = [];
  let f = 0;
  while (f < nFast) {
    if (!flagged[f]) {
      f++;
      continue;
    }
    const runStart = f;
    let runEnd = f;
    let gap = 0;
    while (f < nFast) {
      if (flagged[f]) {
        runEnd = f;
        gap = 0;
        f++;
      } else {
        gap++;
        if (gap > 1) break;
        f++;
      }
    }

    const lenFrames = runEnd - runStart + 1;
    if (lenFrames < minRunFrames) continue;

    // Distinguish continuous sustain ring-over from a fresh extra note during silence
    const preLo = Math.max(0, runStart - 15);
    let maxRefPre = 0;
    let maxSynPre = 0;
    for (let j = preLo; j < runStart; j++) {
      if (fastRef.frameRms[j] > maxRefPre) maxRefPre = fastRef.frameRms[j];
      const srJ = fastSynth.frameRms[j] * gainScale;
      if (srJ > maxSynPre) maxSynPre = srJ;
    }
    if (maxRefPre < nearSilenceFloor || maxSynPre < tailFloor * 0.65) {
      continue;
    }

    // Enforce immediate pre-run synth continuity (allows a 1-frame beating dip, rejects >=2-frame silence gaps)
    const immLo = Math.max(0, runStart - 3);
    const immCount = runStart - immLo;
    if (immCount === 0) continue;
    const prev1Syn = fastSynth.frameRms[runStart - 1] * gainScale;
    if (prev1Syn < tailFloor * 0.55) continue;
    let immActive = 0;
    let immSum = 0;
    for (let j = immLo; j < runStart; j++) {
      const synR = fastSynth.frameRms[j] * gainScale;
      if (synR >= tailFloor * 0.65) immActive++;
      immSum += synR;
    }
    if (immActive < Math.max(1, immCount - 1)) continue;
    const meanImmSyn = immSum / immCount;

    // Reject sharp upward attack jumps at run start relative to immediate pre-run synth level
    const startSyn = fastSynth.frameRms[runStart] * gainScale;
    const earlyEnd = Math.min(runEnd, runStart + 3);
    let earlyRunPeakSyn = startSyn;
    for (let j = runStart + 1; j <= earlyEnd; j++) {
      const synR = fastSynth.frameRms[j] * gainScale;
      if (synR > earlyRunPeakSyn) earlyRunPeakSyn = synR;
    }
    if (startSyn > meanImmSyn * 1.55 || earlyRunPeakSyn > meanImmSyn * 1.75) {
      continue;
    }

    // Reject candidates with a fresh unmatched synth onset right around runStart
    const runStartSec = runStart * hopSec;
    const onsetTolSec = Math.max(0.028, 3 * hopSec);
    const hasUnmatchedSynthOnset = onsetsSynth.some((so) => {
      if (Math.abs(so.timeSec - runStartSec) > onsetTolSec) return false;
      return !onsetsRef.some((ro) => Math.abs(ro.timeSec - so.timeSec) <= 0.045);
    });
    if (hasUnmatchedSynthOnset) {
      continue;
    }

    const runExcess = [];
    for (let j = runStart; j <= runEnd; j++) {
      if (flagged[j]) {
        runExcess.push(excessDbArr[j]);
        allExcess.push(excessDbArr[j]);
      }
    }
    const medExcessDb = round(medianOf(runExcess), 2);
    const timeSec = round(runStart * hopSec, 3);
    const durationSec = round(lenFrames * hopSec, 3);
    const loc = locateBarBeat(timeSec, barGrid);

    // Dominant ringing pitch from pitchSynth in [runStart*hopSec, (runEnd+1)*hopSec]
    let domMidi = null;
    let domNote = null;
    if (pitchSynth && pitchSynth.nFrames > 0) {
      const pLo = clamp(Math.floor((runStart * hopSec) / pitchSynth.hopSec), 0, pitchSynth.nFrames - 1);
      const pHi = clamp(Math.ceil(((runEnd + 1) * hopSec) / pitchSynth.hopSec), pLo, pitchSynth.nFrames);
      const startIdx = pitchSynth.minMidi - pitchSynth.loMidi;
      const endIdx = pitchSynth.maxMidi - pitchSynth.loMidi;
      let bestIdx = -1;
      let bestSal = 0;
      for (let idx = startIdx; idx <= endIdx; idx++) {
        let sumSal = 0;
        for (let pf = pLo; pf < pHi; pf++) {
          sumSal += pitchSynth.salience[pf][idx];
        }
        if (sumSal > bestSal) {
          bestSal = sumSal;
          bestIdx = idx;
        }
      }
      if (bestIdx >= 0 && bestSal > 0) {
        domMidi = pitchSynth.loMidi + bestIdx;
        domNote = midiToNoteName(domMidi);
      }
    }

    const confidence = round(
      clamp(0.55 + Math.min(0.25, (medExcessDb - 9) * 0.015) + Math.min(0.16, (durationSec - 0.18) * 0.25), 0.55, 0.96),
      2
    );
    hints.push({
      timeSec,
      ...(loc.bar != null ? { bar: loc.bar, beat: loc.beat } : {}),
      kind: 'ringover_mismatch',
      confidence,
      durationSec,
      excessDb: medExcessDb,
      ...(domMidi != null ? { midi: domMidi, note: domNote } : {}),
      detail: `Synth rings +${round(medExcessDb, 1)} dB over decayed reference for ${durationSec}s${domNote ? ` (${domNote}, MIDI ${domMidi})` : ''} — set hold: "damp" or "lift" with explicit len / releaseMs (inspect with genmu-cli read --sustain).`,
    });
  }

  return {
    hints,
    sustainTailDeltaDb: allExcess.length ? round(medianOf(allExcess), 2) : 0,
  };
}

/**
 * Compute average spectral cosine similarity over active frames in [startFrame, endFrame).
 */
function computeSpectralCosine(fastRef, fastSynth, startF = 0, endF = null) {
  const n = Math.min(fastRef.nFrames, fastSynth.nFrames);
  const lo = clamp(startF, 0, n);
  const hi = endF == null ? n : clamp(endF, lo, n);
  if (hi <= lo) return 1;

  let maxRms = 0;
  for (let i = lo; i < hi; i++) {
    if (fastRef.frameRms[i] > maxRms) maxRms = fastRef.frameRms[i];
    if (fastSynth.frameRms[i] > maxRms) maxRms = fastSynth.frameRms[i];
  }
  const activeThresh = maxRms * 0.04;
  let sumCos = 0;
  let count = 0;

  for (let i = lo; i < hi; i++) {
    if (fastRef.frameRms[i] < activeThresh && fastSynth.frameRms[i] < activeThresh) continue;
    const a = fastRef.logBands[i];
    const b = fastSynth.logBands[i];
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let k = 0; k < a.length; k++) {
      dot += a[k] * b[k];
      na += a[k] * a[k];
      nb += b[k] * b[k];
    }
    const denom = Math.sqrt(na * nb);
    if (denom > 1e-9) {
      sumCos += dot / denom;
      count++;
    }
  }
  return count > 0 ? clamp(sumCos / count, 0, 1) : 1;
}

/**
 * Extract missing or extra pitch events from residual semitone spectra using
 * +-1 frame neighborhood tolerance (robust to +-15 ms humanization jitter)
 * and iterative harmonic suppression so overtones don't create false alarms.
 */
function extractResidualPitchDiffs(pTarget, pOther, scaleOther, barGrid, direction) {
  const nFrames = Math.min(pTarget.nFrames, pOther.nFrames);
  const { loMidi, minMidi, maxMidi, midiSpan, hopSec, globalPeakMag } = pTarget;
  const startIdx = minMidi - loMidi;
  const endIdx = maxMidi - loMidi;
  const peakRef = Math.max(globalPeakMag, 1e-6);

  // Per-frame residual fundamental detection
  const resActive = new Array(nFrames);
  const resTargetDb = new Array(nFrames);
  const resOtherDb = new Array(nFrames);
  const absFloor = Math.max(peakRef * 0.048, 1e-5);

  for (let f = 0; f < nFrames; f++) {
    const pT = pTarget.rawMag[f];
    const nT = pTarget.noiseFloor[f];
    const fPrev = Math.max(0, f - 1);
    const fNext = Math.min(nFrames - 1, f + 1);
    const pO0 = pOther.rawMag[fPrev];
    const pO1 = pOther.rawMag[f];
    const pO2 = pOther.rawMag[fNext];

    const resMag = new Float32Array(midiSpan);
    const tDbArr = new Float32Array(midiSpan);
    const oDbArr = new Float32Array(midiSpan);

    for (let idx = 0; idx < midiSpan; idx++) {
      const mT = pT[idx];
      const mO = Math.max(pO0[idx], pO1[idx], pO2[idx]) * scaleOther;
      const tDb = 20 * Math.log10(mT / peakRef + 1e-6);
      const oDb = 20 * Math.log10(mO / peakRef + 1e-6);
      tDbArr[idx] = tDb;
      oDbArr[idx] = oDb;

      const midi = loMidi + idx;
      const snrGate = midi <= 44 ? 1.65 : 2.0;
      if (mT > absFloor && mT > nT[idx] * snrGate && tDb > -27 && tDb - oDb >= 8.2) {
        const diff = mT - 1.2 * mO;
        if (diff > absFloor * 0.7) {
          resMag[idx] = diff;
        }
      }
    }

    // Run fundamental picker on the positive residual so harmonics of a missing/extra note cancel out
    const zeroNoise = new Float32Array(midiSpan);
    const { active } = extractFundamentals(resMag, zeroNoise, loMidi, minMidi, maxMidi, absFloor * 0.8, 5);
    resActive[f] = active;
    resTargetDb[f] = tDbArr;
    resOtherDb[f] = oDbArr;
  }

  // Group contiguous frames per MIDI note
  const rawEvents = [];
  for (let idx = startIdx; idx <= endIdx; idx++) {
    const midi = loMidi + idx;
    let f = 0;
    while (f < nFrames) {
      if (!resActive[f][idx]) {
        f++;
        continue;
      }
      const startF = f;
      let endF = f;
      let bestDiff = -Infinity;
      let bestTDb = -120;
      let bestODb = -120;
      let gap = 0;

      while (f < nFrames) {
        if (resActive[f][idx]) {
          endF = f;
          gap = 0;
          const tDb = resTargetDb[f][idx];
          const oDb = resOtherDb[f][idx];
          const d = tDb - oDb;
          if (d > bestDiff) {
            bestDiff = d;
            bestTDb = tDb;
            bestODb = oDb;
          }
          f++;
        } else {
          gap++;
          if (gap > 2) break; // Merge brief <= 40 ms dips within one missing/extra note
          f++;
        }
      }

      const lenFrames = endF - startF + 1;
      // Require >= 2 frames (>= 40 ms), strong audible target, and clear dB separation
      if (lenFrames >= 2 && bestDiff >= 9.0 && bestTDb >= -26) {
        const timeSec = round(startF * hopSec, 3);
        const loc = locateBarBeat(timeSec, barGrid);
        const item = {
          timeSec,
          ...(loc.bar != null ? { bar: loc.bar, beat: loc.beat } : {}),
          midi,
          note: midiToNoteName(midi),
          refDb: round(direction === 'missing' ? bestTDb : bestODb, 1),
          synthDb: round(direction === 'missing' ? bestODb : bestTDb, 1),
          diffDb: round(direction === 'missing' ? bestDiff : -bestDiff, 1),
          _impact: bestDiff * Math.min(3.5, Math.sqrt(lenFrames)) * Math.pow(10, bestTDb / 40),
          _targetDb: bestTDb,
          _durationSec: lenFrames * hopSec,
        };
        rawEvents.push(item);
      }
    }
  }

  // Suppress residual overtone & sympathetic sub-octave ghosts that coincide with a much stronger diff event
  const filtered = rawEvents.filter((ev) => {
    for (const other of rawEvents) {
      if (other === ev) continue;
      const interval = ev.midi - other.midi;
      // Upper harmonic ghost (octave, 12th, 2-octave) anywhere during the fundamental's sustain span
      const inOtherSpan = ev.timeSec >= other.timeSec - 0.06 && ev.timeSec <= other.timeSec + other._durationSec + 0.04;
      if (inOtherSpan && (interval === 12 || interval === 19 || interval === 24) && other._targetDb >= ev._targetDb + 3.0) {
        return false;
      }
      // Weak sympathetic open-string sub-octave ghost (e.g. G3 sympathetic bleed under loudly missing G4)
      if (Math.abs(ev.timeSec - other.timeSec) <= 0.06 && interval === -12 && other._targetDb >= ev._targetDb + 10.0) {
        return false;
      }
    }
    return true;
  });

  // Sort by musical impact, keep top 25, then present in chronological order? No: keep highest impact first or chronological?
  // Brief says "capped cleanly to top 25 most impactful". Sorting by impact descending makes top entries immediately actionable.
  filtered.sort((a, b) => b._impact - a._impact || a.timeSec - b.timeSec);
  return filtered.slice(0, 25).map(({ _impact, _targetDb, _durationSec, ...clean }) => clean);
}

/**
 * Detect fingerstyle technique discrepancies:
 * - missing_pm / extra_pm (55-135 Hz impulsive palm-kick thump)
 * - harmonic_mismatch (N.H./A.H. bell-tone purity difference on shared pitches >= 330 Hz)
 * - sustain_short / sustain_long (duration mismatch on shared matched pitch events)
 * - percussive_attack (1500-6500 Hz broadband slap/AM/dead-strum burst mismatch)
 */
function detectTechniqueHints({
  fastRef,
  fastSynth,
  pitchRef,
  pitchSynth,
  gainScale,
  missingPitches,
  extraPitches,
  barGrid,
}) {
  const hints = [];
  const nFast = Math.min(fastRef.nFrames, fastSynth.nFrames);
  const hopSec = fastRef.hopSec;
  const gainPowScale = gainScale * gainScale;

  let refPeakRms = 0;
  for (let i = 0; i < nFast; i++) if (fastRef.frameRms[i] > refPeakRms) refPeakRms = fastRef.frameRms[i];
  const refPower = Math.max(refPeakRms * refPeakRms, 1e-8);

  // 1. missing_pm & extra_pm via gain-aligned 55-135 Hz impulsive residual envelope
  const scanPmDiff = (targetFast, otherFast, targetScalePow, otherScalePow, kind, pitchDiffs) => {
    const excessEnv = new Float32Array(nFast);
    for (let i = 0; i < nFast; i++) {
      const pT = targetFast.subPow[i] * targetScalePow;
      // +-10 ms tolerance on other signal
      const pO = Math.max(
        otherFast.subPow[Math.max(0, i - 1)],
        otherFast.subPow[i],
        otherFast.subPow[Math.min(nFast - 1, i + 1)]
      ) * otherScalePow;
      const diff = pT - 1.35 * pO;
      excessEnv[i] = diff > 0 ? diff : 0;
    }

    const minGap = Math.round(0.18 / hopSec);
    let lastFrame = -minGap * 2;

    for (let i = 2; i < nFast - 3; i++) {
      const d = excessEnv[i];
      if (d < refPower * 0.025) continue;

      let isMax = true;
      for (let j = Math.max(0, i - 3); j <= Math.min(nFast - 1, i + 3); j++) {
        if (j !== i && excessEnv[j] > d) { isMax = false; break; }
        if (j < i && excessEnv[j] === d) { isMax = false; break; }
      }
      if (!isMax || i - lastFrame < minGap) continue;

      // Require a genuine fresh onset jump (prevents ringing-tail ripples at +150/+300 ms from firing)
      let preExcess = 0;
      let preCnt = 0;
      for (let j = Math.max(0, i - 5); j <= Math.max(0, i - 2); j++) {
        preExcess += excessEnv[j];
        preCnt++;
      }
      preExcess = preCnt ? preExcess / preCnt : 0;
      const onsetJump = d / (preExcess + refPower * 0.005);
      if (onsetJump < 2.2) continue;

      const pT = targetFast.subPow[i] * targetScalePow;
      const pO = Math.max(
        otherFast.subPow[Math.max(0, i - 1)],
        otherFast.subPow[i],
        otherFast.subPow[Math.min(nFast - 1, i + 1)]
      ) * otherScalePow;
      const dbDiff = 10 * Math.log10((pT + 1e-10) / (pO + 1e-10));
      if (dbDiff < 4.5) continue;

      // Measure impulsive decay of the sub-bass EXCESS: PM decays fast (< 120 ms), whereas a missing bass note sustains
      let tailExcess = 0;
      let tailCnt = 0;
      for (let j = Math.min(nFast - 1, i + 9); j <= Math.min(nFast - 1, i + 17); j++) {
        tailExcess += excessEnv[j];
        tailCnt++;
      }
      tailExcess = tailCnt ? tailExcess / tailCnt : 0;
      const decayRatio = d / (tailExcess + refPower * 0.002);

      const timeSec = round(i * hopSec, 3);
      // If a low bass note (MIDI <= 48) is already reported as missing/extra right at this time AND excess sustains,
      // skip flagging it as PM (it's a bass string, not a palm kick).
      const hasBassPitchDiff = pitchDiffs.some(
        (m) => m.midi <= 48 && Math.abs(m.timeSec - timeSec) <= 0.08
      );
      if (hasBassPitchDiff && decayRatio < 4.5) continue;
      if (decayRatio < 2.4) continue;

      const conf = round(clamp(0.45 + 0.04 * (dbDiff - 4.0) + 0.05 * Math.min(6, decayRatio - 2.0), 0.5, 0.98), 2);
      const loc = locateBarBeat(timeSec, barGrid);
      const peakHz = round(targetFast.subPeakHz[i], 1);
      hints.push({
        timeSec,
        ...(loc.bar != null ? { bar: loc.bar, beat: loc.beat } : {}),
        kind,
        confidence: conf,
        detail: kind === 'missing_pm'
          ? `Reference has a strong ${peakHz} Hz low-end palm-kick transient (+${round(dbDiff, 1)} dB over synth, fast decay) — add a PM body hit.`
          : `Synth has an extra ${peakHz} Hz palm-kick transient (+${round(dbDiff, 1)} dB over reference) — remove or soften PM hit.`,
      });
      lastFrame = i;
    }
  };

  scanPmDiff(fastRef, fastSynth, 1, gainPowScale, 'missing_pm', missingPitches);
  scanPmDiff(fastSynth, fastRef, gainPowScale, 1, 'extra_pm', extraPitches);

  // 2. percussive_attack (1500-6500 Hz short broadband burst mismatch)
  const scanPercAttack = (targetFast, otherFast, targetScalePow, otherScalePow, isMissing) => {
    const minGap = Math.round(0.12 / hopSec);
    let lastFrame = -minGap * 2;
    for (let i = 2; i < nFast - 5; i++) {
      const pT = targetFast.hiPercPow[i] * targetScalePow;
      if (pT < refPower * 0.004 || targetFast.hiFlatness[i] < 0.34) continue;

      let isMax = true;
      for (let j = Math.max(0, i - 2); j <= Math.min(nFast - 1, i + 2); j++) {
        if (j !== i && targetFast.hiPercPow[j] * targetScalePow > pT) { isMax = false; break; }
      }
      if (!isMax || i - lastFrame < minGap) continue;

      const pO = Math.max(
        otherFast.hiPercPow[Math.max(0, i - 1)],
        otherFast.hiPercPow[i],
        otherFast.hiPercPow[Math.min(nFast - 1, i + 1)]
      ) * otherScalePow;
      const dbDiff = 10 * Math.log10((pT + 1e-10) / (pO + 1e-10));
      if (dbDiff < 6.5) continue;

      let tail = 0;
      for (let j = i + 4; j <= Math.min(nFast - 1, i + 7); j++) tail += targetFast.hiPercPow[j] * targetScalePow;
      tail /= 4;
      const decayRatio = pT / (tail + refPower * 0.0003);
      if (decayRatio < 4.0) continue;

      const timeSec = round(i * hopSec, 3);
      // Avoid double-reporting PM contact click when a PM hint already explains this beat
      if (hints.some((h) => (h.kind === 'missing_pm' || h.kind === 'extra_pm') && Math.abs(h.timeSec - timeSec) < 0.05)) {
        continue;
      }
      const loc = locateBarBeat(timeSec, barGrid);
      hints.push({
        timeSec,
        ...(loc.bar != null ? { bar: loc.bar, beat: loc.beat } : {}),
        kind: 'percussive_attack',
        confidence: round(clamp(0.45 + 0.035 * (dbDiff - 6.0), 0.5, 0.92), 2),
        detail: isMissing
          ? `Reference has a crisp broadband percussive burst (${round(targetFast.hiPeakHz[i], 0)} Hz, +${round(dbDiff, 1)} dB) — consider AM, boardSlap, or dead-strum.`
          : `Synth has an extra high-mid percussive burst (+${round(dbDiff, 1)} dB over reference) — soften slap/AM or dead-note attack.`,
      });
      lastFrame = i;
    }
  };

  scanPercAttack(fastRef, fastSynth, 1, gainPowScale, true);
  scanPercAttack(fastSynth, fastRef, gainPowScale, 1, false);

  // 3. harmonic_mismatch & sustain_short / sustain_long on matched pitch events
  const evRef = trackPitchEvents(pitchRef);
  const evSynth = trackPitchEvents(pitchSynth);
  const clipEnd = Math.min(pitchRef.nFrames, pitchSynth.nFrames) * pitchRef.hopSec;

  for (const r of evRef) {
    // Find matching synth event with same MIDI starting within +-60 ms
    let bestS = null;
    let bestDt = 0.065;
    for (const s of evSynth) {
      if (s.midi !== r.midi) continue;
      const dt = Math.abs(s.timeSec - r.timeSec);
      if (dt < bestDt) {
        bestDt = dt;
        bestS = s;
      }
    }
    if (!bestS) continue;

    const loc = locateBarBeat(r.timeSec, barGrid);

    // Narrowband bell-tone harmonic mismatch (MIDI >= 64 / >= 330 Hz)
    if (r.midi >= 64 && r.durationSec >= 0.08 && bestS.durationSec >= 0.08) {
      const hDiff = r.harmonicScore - bestS.harmonicScore;
      if (Math.abs(hDiff) >= 0.28 && (Math.max(r.harmonicScore, bestS.harmonicScore) >= 0.66)) {
        hints.push({
          timeSec: r.timeSec,
          ...(loc.bar != null ? { bar: loc.bar, beat: loc.beat } : {}),
          kind: 'harmonic_mismatch',
          confidence: round(clamp(0.45 + Math.abs(hDiff) * 0.9, 0.5, 0.95), 2),
          detail: hDiff > 0
            ? `${r.note} sounds like a pure N.H./A.H. bell harmonic in reference (purity ${r.harmonicScore} vs ${bestS.harmonicScore}) — try natural/artificial harmonic.`
            : `${r.note} sounds like a regular fretted note in reference, whereas synth plays a pure harmonic (${bestS.harmonicScore} vs ${r.harmonicScore}).`,
        });
      }
    }

    // Sustain length comparison (ignore events truncated right at clip end)
    const rEnd = r.timeSec + r.durationSec;
    const sEnd = bestS.timeSec + bestS.durationSec;
    if (rEnd < clipEnd - 0.12 && sEnd < clipEnd - 0.12) {
      if (r.durationSec >= 0.36 && bestS.durationSec < r.durationSec * 0.52 && r.durationSec - bestS.durationSec >= 0.22) {
        hints.push({
          timeSec: r.timeSec,
          ...(loc.bar != null ? { bar: loc.bar, beat: loc.beat } : {}),
          kind: 'sustain_short',
          confidence: round(clamp(0.5 + (r.durationSec - bestS.durationSec) * 0.45, 0.5, 0.9), 2),
          detail: `${r.note} sustains ${r.durationSec}s in reference but stops at ${bestS.durationSec}s in synth — extend duration or enable letRing.`,
        });
      } else if (bestS.durationSec >= 0.36 && r.durationSec < bestS.durationSec * 0.52 && bestS.durationSec - r.durationSec >= 0.22) {
        hints.push({
          timeSec: r.timeSec,
          ...(loc.bar != null ? { bar: loc.bar, beat: loc.beat } : {}),
          kind: 'sustain_long',
          confidence: round(clamp(0.5 + (bestS.durationSec - r.durationSec) * 0.45, 0.5, 0.9), 2),
          detail: `${r.note} rings ${bestS.durationSec}s in synth vs ${r.durationSec}s in reference — shorten note or add damping/palmMute.`,
        });
      }
    }
  }

  hints.sort((a, b) => b.confidence - a.confidence || a.timeSec - b.timeSec);
  return hints.slice(0, 25);
}

/**
 * Compute frame-aligned pitch precision, recall, and F1 over [startF, endF) with +-1 frame tolerance.
 */
function computePitchMetrics(pitchRef, pitchSynth, startF = 0, endF = null) {
  const n = Math.min(pitchRef.nFrames, pitchSynth.nFrames);
  const lo = clamp(startF, 0, n);
  const hi = endF == null ? n : clamp(endF, lo, n);
  if (hi <= lo) return { pitchPrecision: 1, pitchRecall: 1, pitchF1: 1 };

  const startIdx = pitchRef.minMidi - pitchRef.loMidi;
  const endIdx = pitchRef.maxMidi - pitchRef.loMidi;

  let refTotal = 0;
  let synthTotal = 0;
  let refMatched = 0;
  let synthMatched = 0;

  for (let f = lo; f < hi; f++) {
    const rAct = pitchRef.activeMask[f];
    const sAct = pitchSynth.activeMask[f];
    const fPrev = Math.max(lo, f - 1);
    const fNext = Math.min(hi - 1, f + 1);

    for (let idx = startIdx; idx <= endIdx; idx++) {
      if (rAct[idx]) {
        refTotal++;
        if (pitchSynth.activeMask[fPrev][idx] || sAct[idx] || pitchSynth.activeMask[fNext][idx]) {
          refMatched++;
        }
      }
      if (sAct[idx]) {
        synthTotal++;
        if (pitchRef.activeMask[fPrev][idx] || rAct[idx] || pitchRef.activeMask[fNext][idx]) {
          synthMatched++;
        }
      }
    }
  }

  if (refTotal === 0 && synthTotal === 0) {
    return { pitchPrecision: 1, pitchRecall: 1, pitchF1: 1 };
  }
  const pitchRecall = refTotal > 0 ? refMatched / refTotal : 0;
  const pitchPrecision = synthTotal > 0 ? synthMatched / synthTotal : 0;
  const pitchF1 = pitchPrecision + pitchRecall > 0
    ? (2 * pitchPrecision * pitchRecall) / (pitchPrecision + pitchRecall)
    : 0;
  return { pitchPrecision, pitchRecall, pitchF1 };
}

/**
 * Generate top-8 prioritized actionable fix hints for a human guitarist or LLM transcriber.
 */
function buildNextActions({ missingPitches, extraPitches, techniqueHints, metrics, detectedOffsetMs }) {
  const actions = [];

  // Pair simultaneous missing + extra pitches as probable wrong-fret substitutions
  const usedExtra = new Set();
  for (const m of missingPitches) {
    if (actions.length >= 8) break;
    const matchIdx = extraPitches.findIndex(
      (e, idx) => !usedExtra.has(idx) && Math.abs(e.timeSec - m.timeSec) <= 0.08 && Math.abs(e.midi - m.midi) <= 7
    );
    const locStr = m.bar != null ? `Bar ${m.bar} beat ${m.beat}` : `@${m.timeSec}s`;
    if (matchIdx >= 0) {
      usedExtra.add(matchIdx);
      const ex = extraPitches[matchIdx];
      const delta = m.midi - ex.midi;
      const sign = delta > 0 ? `+${delta}` : `${delta}`;
      actions.push(`${locStr}: Replace wrong pitch ${ex.note} (MIDI ${ex.midi}) with ${m.note} (MIDI ${m.midi}, shift ${sign} semitones).`);
    } else {
      actions.push(`${locStr}: Add missing ${m.note} (MIDI ${m.midi}, ref ${m.refDb} dB vs synth ${m.synthDb} dB).`);
    }
  }

  for (let i = 0; i < extraPitches.length && actions.length < 8; i++) {
    if (usedExtra.has(i)) continue;
    const ex = extraPitches[i];
    const locStr = ex.bar != null ? `Bar ${ex.bar} beat ${ex.beat}` : `@${ex.timeSec}s`;
    actions.push(`${locStr}: Remove or mute extra ${ex.note} (MIDI ${ex.midi}, +${Math.abs(ex.diffDb)} dB over ref).`);
  }

  for (const h of techniqueHints) {
    if (actions.length >= 8) break;
    const locStr = h.bar != null ? `Bar ${h.bar} beat ${h.beat}` : `@${h.timeSec}s`;
    actions.push(`${locStr} [${h.kind}]: ${h.detail}`);
  }

  if (actions.length < 8 && Math.abs(metrics.loudnessDiffDb) >= 4.0) {
    const dir = metrics.loudnessDiffDb > 0 ? 'louder' : 'quieter';
    actions.push(`Overall loudness is ${Math.abs(metrics.loudnessDiffDb)} dB ${dir} than reference — review note velocities / hitVolume.`);
  }
  if (actions.length < 8 && Math.abs(detectedOffsetMs) >= 35) {
    actions.push(`Audio timing offset detected (${detectedOffsetMs > 0 ? '+' : ''}${detectedOffsetMs} ms) — verify score start alignment / BPM.`);
  }
  if (!actions.length && metrics.overallScore >= 95) {
    actions.push('Transcription closely matches reference audio across pitch, timing, and timbre.');
  }
  return actions.slice(0, 8);
}

/**
 * Compare reference audio against synthesized audio for Analysis-by-Synthesis transcription.
 *
 * @param {string|Buffer|{ mono: Float32Array, sampleRate: number }} refInput
 * @param {string|Buffer|{ mono: Float32Array, sampleRate: number }} synthInput
 * @param {{ project?: object, fromBar?: number, toBar?: number, autoAlign?: boolean, maxLagMs?: number, bpm?: number }} [opts]
 */
function diffAudio(refInput, synthInput, {
  project,
  fromBar = 1,
  toBar,
  autoAlign = true,
  maxLagMs = 450,
  bpm,
} = {}) {
  const refAudio = toAnalysisMono(refInput);
  const synthAudio = toAnalysisMono(synthInput);

  // Step 1: Fast onset envelopes & auto-alignment
  const fastRefRaw = computeFastFeatures(refAudio.samples, ANALYSIS_SR);
  const fastSynthRaw = computeFastFeatures(synthAudio.samples, ANALYSIS_SR);

  let detectedOffsetMs = 0;
  let alignmentCorrelation = 0;
  if (autoAlign) {
    const align = estimateAlignmentOffset(fastRefRaw, fastSynthRaw, maxLagMs);
    detectedOffsetMs = align.detectedOffsetMs;
    alignmentCorrelation = align.alignmentCorrelation;
  } else {
    const zero = estimateAlignmentOffset(fastRefRaw, fastSynthRaw, 0);
    detectedOffsetMs = 0;
    alignmentCorrelation = zero.alignmentCorrelation;
  }

  // Apply sample-exact alignment shift when correlation is meaningful
  const appliedOffsetSec = autoAlign && alignmentCorrelation >= 0.15 ? detectedOffsetMs / 1000 : 0;
  const shiftSamples = Math.round(appliedOffsetSec * ANALYSIS_SR);

  let refStart = 0;
  let synthStart = 0;
  if (shiftSamples >= 0) {
    refStart = Math.min(refAudio.samples.length, shiftSamples);
  } else {
    synthStart = Math.min(synthAudio.samples.length, -shiftSamples);
  }
  const commonLen = Math.max(0, Math.min(refAudio.samples.length - refStart, synthAudio.samples.length - synthStart));
  const refAligned = refAudio.samples.subarray(refStart, refStart + commonLen);
  const synthAligned = synthAudio.samples.subarray(synthStart, synthStart + commonLen);
  const alignedDurSec = commonLen / ANALYSIS_SR;

  // Step 2: Recompute matched fast features on sample-aligned waveforms
  const fastRef = (refStart === 0 && commonLen === refAudio.samples.length)
    ? fastRefRaw
    : computeFastFeatures(refAligned, ANALYSIS_SR);
  const fastSynth = (synthStart === 0 && commonLen === synthAudio.samples.length)
    ? fastSynthRaw
    : computeFastFeatures(synthAligned, ANALYSIS_SR);

  // Step 3: Raw loudness difference + robust median gain alignment BEFORE pitch tracking
  // (prevents peak-normalization gain shifts from biasing sustain-threshold crossings!)
  const rmsRef = computeRms(refAligned);
  const rmsSynth = computeRms(synthAligned);
  const loudnessDiffDb = round(20 * Math.log10((rmsSynth + 1e-7) / (rmsRef + 1e-7)), 2);

  // Robust median active-frame RMS ratio (ref / synth) ignores single-beat missing notes or PM kicks
  const ratios = [];
  const nFast = Math.min(fastRef.nFrames, fastSynth.nFrames);
  let maxBothRms = 0;
  for (let i = 0; i < nFast; i++) {
    if (fastRef.frameRms[i] > maxBothRms) maxBothRms = fastRef.frameRms[i];
    if (fastSynth.frameRms[i] > maxBothRms) maxBothRms = fastSynth.frameRms[i];
  }
  const activeRmsFloor = maxBothRms * 0.08;
  for (let i = 0; i < nFast; i++) {
    if (fastRef.frameRms[i] >= activeRmsFloor && fastSynth.frameRms[i] >= activeRmsFloor) {
      ratios.push(fastRef.frameRms[i] / fastSynth.frameRms[i]);
    }
  }
  const gainScale = ratios.length >= 5
    ? clamp(medianOf(ratios), 0.15, 6.5)
    : (rmsSynth > 1e-6 ? clamp(rmsRef / rmsSynth, 0.15, 6.5) : 1);

  const synthGainAligned = Math.abs(gainScale - 1) < 0.01
    ? synthAligned
    : (() => {
      const scaled = new Float32Array(synthAligned.length);
      for (let i = 0; i < synthAligned.length; i++) scaled[i] = synthAligned[i] * gainScale;
      return scaled;
    })();

  const pitchRef = computePitchFeatures(refAligned, { minMidi: 36, maxMidi: 96, hopMs: 20 });
  const pitchSynth = computePitchFeatures(synthGainAligned, { minMidi: 36, maxMidi: 96, hopMs: 20 });

  // Step 4: Bar grid anchor (accounts for renderSegment's 40 ms lead-in or synthStart shift)
  const onsetsRef = detectOnsets(fastRef);
  const onsetsSynth = detectOnsets(fastSynth);
  let anchorSec = 0;
  if (synthAudio.leadInSec != null) {
    anchorSec = Math.max(0, synthAudio.leadInSec - synthStart / ANALYSIS_SR);
  } else if (onsetsSynth.length && onsetsSynth[0].timeSec <= 0.08) {
    anchorSec = onsetsSynth[0].timeSec;
  }
  const barGrid = buildBarGrid({
    project,
    fromBar,
    toBar,
    bpm,
    durationSec: alignedDurSec,
    anchorSec,
  });

  // Step 5: Core similarity metrics & acoustic calibration diagnostics
  const { pitchPrecision, pitchRecall, pitchF1 } = computePitchMetrics(pitchRef, pitchSynth);
  const { onsetF1, pairs: matchedOnsetPairs } = matchOnsetPairs(onsetsRef, onsetsSynth, 0.045);
  const spectralCosine = computeSpectralCosine(fastRef, fastSynth);
  const balanceFloor = Math.max(maxBothRms * 0.06, 1e-5);
  const globalBalance = computeSpectralBalance(fastRef, fastSynth, gainScale, balanceFloor);
  const transientDiag = computeTransientSharpnessDeltas(
    refAligned,
    synthGainAligned,
    ANALYSIS_SR,
    matchedOnsetPairs,
    onsetsRef,
    onsetsSynth,
    balanceFloor
  );
  const ringoverDiag = detectRingoverMismatches({
    fastRef,
    fastSynth,
    pitchSynth,
    onsetsRef,
    onsetsSynth,
    gainScale,
    barGrid,
  });

  // Step 6: Missing/extra pitches & fingerstyle technique hints (pitchSynth is already gain-aligned!)
  const missingPitches = extractResidualPitchDiffs(pitchRef, pitchSynth, 1.0, barGrid, 'missing');
  const extraPitches = extractResidualPitchDiffs(pitchSynth, pitchRef, 1.0, barGrid, 'extra');
  const legacyTechniqueHints = detectTechniqueHints({
    fastRef,
    fastSynth,
    pitchRef,
    pitchSynth,
    gainScale,
    missingPitches,
    extraPitches,
    barGrid,
  });

  // Overall score (0..100) — keep weights and legacy techPenalty untouched for baseline stability
  const loudnessScore = clamp(1 - Math.abs(loudnessDiffDb) / 20, 0, 1);
  let techPenalty = 0;
  for (const h of legacyTechniqueHints) {
    if (h.kind === 'missing_pm' || h.kind === 'extra_pm' || h.kind === 'harmonic_mismatch') {
      techPenalty += 3.0 * h.confidence;
    } else {
      techPenalty += 1.5 * h.confidence;
    }
  }
  techPenalty = Math.min(14, techPenalty);

  // Penalty for concrete missing/extra pitch events so single-note errors visibly impact score
  const pitchEventPenalty = Math.min(18, (missingPitches.length + extraPitches.length) * 1.8);

  const rawScore =
    100 * (0.45 * pitchF1 + 0.25 * spectralCosine + 0.20 * onsetF1 + 0.10 * loudnessScore) -
    techPenalty -
    pitchEventPenalty;
  const overallScore = round(clamp(rawScore, 0, 100), 1);

  // Step 7: Per-bar summary + read-only acoustic calibration hints (timbre / transient / ringover)
  const calibrationHints = [...ringoverDiag.hints];
  const barEntries = barGrid.map((b) => {
    const pStart = Math.floor(b.startSec / pitchRef.hopSec);
    const pEnd = Math.ceil(b.endSec / pitchRef.hopSec);
    const fStart = Math.floor(b.startSec / fastRef.hopSec);
    const fEnd = Math.ceil(b.endSec / fastRef.hopSec);
    const barPitch = computePitchMetrics(pitchRef, pitchSynth, pStart, pEnd);
    const barSpec = computeSpectralCosine(fastRef, fastSynth, fStart, fEnd);
    const barBalance = computeSpectralBalance(fastRef, fastSynth, gainScale, balanceFloor, fStart, fEnd);
    const barTransDeltas = transientDiag.perOnset
      .filter((p) => p.timeSec >= b.startSec && p.timeSec < b.endSec)
      .map((p) => p.deltaDb);
    const barTransientDeltaDb = barTransDeltas.length ? round(medianOf(barTransDeltas), 2) : 0;
    const barRingoverCount = ringoverDiag.hints.filter((h) => h.bar === b.bar).length;

    if (barPitch.pitchF1 >= 0.85 && barBalance.activeCount >= 5 && Math.abs(barBalance.brightnessDeltaDb) >= 4.0) {
      const tooBright = barBalance.brightnessDeltaDb >= 4.0;
      calibrationHints.push({
        timeSec: round(b.startSec, 3),
        bar: b.bar,
        beat: 1,
        kind: tooBright ? 'timbre_too_bright' : 'timbre_too_dark',
        confidence: round(clamp(0.55 + (Math.abs(barBalance.brightnessDeltaDb) - 4.0) * 0.06, 0.55, 0.96), 2),
        brightnessDeltaDb: barBalance.brightnessDeltaDb,
        detail: tooBright
          ? `Bar ${b.bar} timbre is +${barBalance.brightnessDeltaDb} dB brighter than reference (pitchF1=${round(barPitch.pitchF1, 2)}) — lower nail, move pluckPos toward neck / zone: "tasto", pick warmer rhFinger, or reduce acoustics.topBrightness.`
          : `Bar ${b.bar} timbre is ${barBalance.brightnessDeltaDb} dB darker than reference (pitchF1=${round(barPitch.pitchF1, 2)}) — raise nail, move pluckPos toward bridge / zone: "bridge", pick brighter rhFinger, or raise acoustics.topBrightness.`,
      });
    }

    if (barPitch.pitchF1 >= 0.75 && barTransDeltas.length >= 1 && Math.abs(barTransientDeltaDb) >= 4.0) {
      const sharper = barTransientDeltaDb >= 4.0;
      calibrationHints.push({
        timeSec: round(b.startSec, 3),
        bar: b.bar,
        beat: 1,
        kind: 'transient_mismatch',
        confidence: round(clamp(0.52 + (Math.abs(barTransientDeltaDb) - 4.0) * 0.05, 0.52, 0.92), 2),
        transientSharpnessDeltaDb: barTransientDeltaDb,
        detail: sharper
          ? `Bar ${b.bar} onset attacks are +${barTransientDeltaDb} dB sharper than reference — soften nail, shift pluckPos toward neck / rhFinger: "p", or lower hitTone.transient.`
          : `Bar ${b.bar} onset attacks are ${barTransientDeltaDb} dB softer than reference — raise nail, move toward zone: "bridge", raise hitTone.transient, or use slap/snap articulation.`,
      });
    }

    return {
      bar: b.bar,
      startSec: round(b.startSec, 3),
      endSec: round(b.endSec, 3),
      pitchF1: round(barPitch.pitchF1, 4),
      spectralCosine: round(barSpec, 4),
      brightnessDeltaDb: barBalance.brightnessDeltaDb,
      transientSharpnessDeltaDb: barTransientDeltaDb,
      ringoverCount: barRingoverCount,
      missingCount: missingPitches.filter((m) => m.bar === b.bar).length,
      extraCount: extraPitches.filter((e) => e.bar === b.bar).length,
    };
  });

  // Emit clip-level timbre/transient calibration hints when no barGrid is available
  if (!barGrid.length) {
    if (pitchF1 >= 0.85 && globalBalance.activeCount >= 5 && Math.abs(globalBalance.brightnessDeltaDb) >= 4.0) {
      const tooBright = globalBalance.brightnessDeltaDb >= 4.0;
      calibrationHints.push({
        timeSec: 0,
        kind: tooBright ? 'timbre_too_bright' : 'timbre_too_dark',
        confidence: round(clamp(0.55 + (Math.abs(globalBalance.brightnessDeltaDb) - 4.0) * 0.06, 0.55, 0.96), 2),
        brightnessDeltaDb: globalBalance.brightnessDeltaDb,
        detail: tooBright
          ? `Clip timbre is +${globalBalance.brightnessDeltaDb} dB brighter than reference (pitchF1=${round(pitchF1, 2)}) — lower nail, move pluckPos toward neck / zone: "tasto", pick warmer rhFinger, or reduce acoustics.topBrightness.`
          : `Clip timbre is ${globalBalance.brightnessDeltaDb} dB darker than reference (pitchF1=${round(pitchF1, 2)}) — raise nail, move pluckPos toward bridge / zone: "bridge", pick brighter rhFinger, or raise acoustics.topBrightness.`,
      });
    }
    if (pitchF1 >= 0.75 && transientDiag.perOnset.length >= 1 && Math.abs(transientDiag.globalDeltaDb) >= 4.0) {
      const sharper = transientDiag.globalDeltaDb >= 4.0;
      calibrationHints.push({
        timeSec: 0,
        kind: 'transient_mismatch',
        confidence: round(clamp(0.52 + (Math.abs(transientDiag.globalDeltaDb) - 4.0) * 0.05, 0.52, 0.92), 2),
        transientSharpnessDeltaDb: transientDiag.globalDeltaDb,
        detail: sharper
          ? `Clip onset attacks are +${transientDiag.globalDeltaDb} dB sharper than reference — soften nail, shift pluckPos toward neck / rhFinger: "p", or lower hitTone.transient.`
          : `Clip onset attacks are ${transientDiag.globalDeltaDb} dB softer than reference — raise nail, move toward zone: "bridge", raise hitTone.transient, or use slap/snap articulation.`,
      });
    }
  }

  calibrationHints.sort((a, b) => b.confidence - a.confidence || a.timeSec - b.timeSec);
  const techniqueHints = [...legacyTechniqueHints, ...calibrationHints.slice(0, 15)];

  const metrics = {
    pitchF1: round(pitchF1, 4),
    pitchPrecision: round(pitchPrecision, 4),
    pitchRecall: round(pitchRecall, 4),
    onsetF1: round(onsetF1, 4),
    spectralCosine: round(spectralCosine, 4),
    loudnessDiffDb,
    spectralBalance: globalBalance.spectralBalance,
    brightnessDeltaDb: globalBalance.brightnessDeltaDb,
    transientSharpnessDeltaDb: transientDiag.globalDeltaDb,
    ringoverCount: ringoverDiag.hints.length,
    sustainTailDeltaDb: ringoverDiag.sustainTailDeltaDb,
    overallScore,
  };

  const perBar = barEntries.map((entry) => ({
    ...entry,
    hintCount: techniqueHints.filter((h) => h.bar === entry.bar).length,
  }));

  const nextActions = buildNextActions({
    missingPitches,
    extraPitches,
    techniqueHints,
    metrics,
    detectedOffsetMs,
  });

  return {
    durationSec: round(alignedDurSec, 3),
    sampleRate: refAudio.origSampleRate,
    detectedOffsetMs,
    alignmentCorrelation,
    metrics,
    missingPitches,
    extraPitches,
    techniqueHints,
    perBar,
    nextActions,
  };
}

module.exports = {
  fftReal,
  midiToFreq,
  midiToNoteName,
  analyzeReferenceAudio,
  diffAudio,
};
