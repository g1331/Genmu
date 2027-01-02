import { editorSession } from '../shared/session.js';
import { timing } from '../score/clock.js';
import { arrangeAll } from '../core/performance.js';
import { bus, phraseGain } from './mix.js';
import { eventAudio } from '../engine/slide.js';
import { voice } from './voice.js';

const OFFLINE_EVENT_OPTS = Object.freeze({ offline: true });

function makeAbortError() {
 const err = new Error('Export cancelled');
 err.name = 'AbortError';
 return err;
}

export function wav(buffer) {
 const n = buffer.length;
 const data = new ArrayBuffer(44 + 4 * n);
 const d = new DataView(data);
 const left = buffer.getChannelData(0);
 const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
 const str = (i, s) => [...s].forEach((c, k) => d.setUint8(i + k, c.charCodeAt(0)));
 const u = (i, x) => d.setUint32(i, x, true);
 const h = (i, x) => d.setUint16(i, x, true);
 str(0, 'RIFF');
 u(4, 36 + 4 * n);
 str(8, 'WAVEfmt ');
 u(16, 16);
 h(20, 1);
 h(22, 2);
 u(24, buffer.sampleRate);
 u(28, buffer.sampleRate * 4);
 h(32, 4);
 h(34, 16);
 str(36, 'data');
 u(40, n * 4);
 let peak = 0.001;
 for (const ch of [left, right]) {
  for (const x of ch) peak = Math.max(peak, Math.abs(x));
 }
 const scale = 32767 * Math.min(2, 0.95 / peak);
 for (let i = 0; i < n; i++) {
  d.setInt16(44 + i * 4, Math.round(scale * left[i]), true);
  d.setInt16(46 + i * 4, Math.round(scale * right[i]), true);
 }
 return new Blob([data], { type: 'audio/wav' });
}

/**
 * Unified offline OfflineAudioContext render scheduler shared across:
 *   - Browser full-mix WAV export (`renderWav`)
 *   - Browser abortable multi-track stem WAV export (`CommandKit.renderWavAbortable`)
 *   - Headless CLI/AI segment renderer (`packages/ai/render-offline.js`)
 *
 * Guarantees:
 *   1. Uses call-scoped `{ offline: true }` evaluation for offline `e.fx.model` chunks
 *      so concurrent live playback continues scheduling on its Resonance Worker uninterrupted.
 *   2. Evaluates `e.fx.model` resonance chunks strictly sequentially (`cursor === i` invariant)
 *      while decoding independent audio samples in parallel.
 *   3. Uses 128-sample render-quantum batched `OfflineAudioContext.suspend/resume` with
 *      end-time-bucketed unity-`GainNode` subgraph pruning honoring
 *      `Math.max(estimatedEndSec, (stopFn?.endAt || 0) + 0.15)` so release tails up to
 *      350 ms are never prematurely pruned while keeping active node count O(1), and cleans up
 *      suspended contexts / bucket nodes cleanly on early rejection or `AbortSignal` cancel.
 */
export async function renderOfflineBuffer(p, opts = {}) {
 const {
  sampleRate = 48000,
  tailSec = 1.55,
  batchSec = 4,
  explicitBatchSec = false,
  singlePassMaxDurationSec = 4.5,
  singlePassMaxEvents = 120,
  lookaheadSec = 0.05,
  maxDurationSec = 600,
  signal = null,
  onProgress = null,
  tm: providedTm = null,
  notes: providedNotes = null,
  startSec = 0,
  durationSec = null,
  totalFrames: providedTotalFrames = null,
  zero = 0.02,
  allowEmpty = false,
  emptyError = '谱面还没有音符。',
  maxDurationError = '单次导出上限为 10 分钟，请分段保存。',
 } = opts;

 if (signal?.aborted) throw makeAbortError();
 if (typeof OfflineAudioContext === 'undefined') {
  throw new Error('当前浏览器不支持 OfflineAudioContext 音频导出');
 }

 const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : 48000;
 const clock = providedTm || timing(p);
 const rawNotes = Array.isArray(providedNotes) ? providedNotes : arrangeAll(p, clock, startSec);
 if (!rawNotes.length && !allowEmpty) {
  throw new Error(emptyError);
 }

 const dur = Number.isFinite(durationSec)
  ? Math.max(0, durationSec)
  : Math.max(0, clock.time - startSec);
 if (!Number.isFinite(dur) || (Number.isFinite(maxDurationSec) && dur > maxDurationSec)) {
  throw new Error(maxDurationError);
 }

 // Stable sort by score time so batched scheduling advances monotonically in OfflineAudioContext
 // time while preserving resonanceTrack chunk order.
 const seq = rawNotes.slice().sort((a, b) => (a.at || 0) - (b.at || 0));

 const frames = Number.isInteger(providedTotalFrames) && providedTotalFrames > 0
  ? providedTotalFrames
  : Math.max(128, Math.ceil((dur + Math.max(0, tailSec)) * sr));
 const renderedDuration = frames / sr;

 if (signal?.aborted) throw makeAbortError();

 const ctx = new OfflineAudioContext(2, frames, sr);
 const b = bus(ctx, p);
 phraseGain(p, clock, b, zero, startSec);

 const maxSuspendQuanta = Math.max(0, Math.floor((frames - 128) / 128));
 const useBatched =
  Number.isFinite(batchSec) &&
  batchSec > 0 &&
  maxSuspendQuanta > 0 &&
  (explicitBatchSec ||
   renderedDuration > singlePassMaxDurationSec ||
   seq.length > singlePassMaxEvents);
 const stepQuanta = useBatched ? Math.max(1, Math.floor((batchSec * sr + 1e-6) / 128)) : 0;
 const quantaToSec = (q) => (q * 128) / sr;
 const buckets = new Map();

 function getBucketEntry(expireQuanta) {
  let entry = buckets.get(expireQuanta);
  if (entry) return entry;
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
  entry = { proxy, nodes, expireQuanta };
  buckets.set(expireQuanta, entry);
  return entry;
 }

 function pruneBuckets(nowQuanta) {
  for (const [key, entry] of buckets) {
   if (entry.expireQuanta <= nowQuanta) {
    for (let k = 0; k < entry.nodes.length; k++) {
     try { entry.nodes[k].disconnect(); } catch { /* ignore */ }
    }
    buckets.delete(key);
   }
  }
 }

 function disconnectAllBuckets() {
  for (const entry of buckets.values()) {
   for (let k = 0; k < entry.nodes.length; k++) {
    try { entry.nodes[k].disconnect(); } catch { /* ignore */ }
   }
  }
  buckets.clear();
 }

 function hasPrunableBucket() {
  for (const entry of buckets.values()) {
   if (entry.expireQuanta <= maxSuspendQuanta) return true;
  }
  return false;
 }

 const totalEvents = Math.max(1, seq.length);
 let index = 0;

 async function scheduleUntil(untilCtxSec, bucketStepQuanta) {
  if (signal?.aborted) throw makeAbortError();
  const startIdx = index;
  while (index < seq.length && (zero + (seq[index].at || 0)) < untilCtxSec) {
   index++;
  }
  if (index <= startIdx) return;

  const chunk = seq.slice(startIdx, index);
  const buffers = new Array(chunk.length);
  const asyncJobs = [];
  for (let j = 0; j < chunk.length; j++) {
   const e = chunk[j];
   if (!(e.fx && e.fx.model)) {
    asyncJobs.push(Promise.resolve(eventAudio(e, OFFLINE_EVENT_OPTS)).then((buf) => {
     buffers[j] = buf;
    }));
   }
  }
  const asyncAll = asyncJobs.length ? Promise.all(asyncJobs) : null;
  if (asyncAll) asyncAll.catch(() => {});

  // Strictly sequential call-scoped evaluation for resonanceTrack model chunks (`cursor === i` invariant).
  for (let j = 0; j < chunk.length; j++) {
   const e = chunk[j];
   if (e.fx && e.fx.model) {
    if (signal?.aborted) throw makeAbortError();
    buffers[j] = await eventAudio(e, OFFLINE_EVENT_OPTS);
   }
  }
  if (asyncAll) await asyncAll;
  if (signal?.aborted) throw makeAbortError();

  for (let j = 0; j < chunk.length; j++) {
   const e = chunk[j];
   const buf = buffers[j];
   if (bucketStepQuanta > 0) {
    const fx = e.fx || {};
    const releasePad = fx.releaseMs != null && Number.isFinite(fx.releaseMs)
     ? Math.max(0.25, fx.releaseMs / 1000 + 0.15)
     : (fx.pitch != null ? 0.45 : 0.30);
    const estimatedEndSec = (fx.model || fx.physicalString)
     ? zero + e.at + (buf ? buf.duration : 1.5) + 0.15
     : zero + Math.max(e.end || e.at, e.at + 0.05) + releasePad;
    const initEndQuanta = Math.ceil((estimatedEndSec * sr) / 128);
    const initExpireQuanta = Math.ceil(initEndQuanta / bucketStepQuanta) * bucketStepQuanta;
    const entry = getBucketEntry(initExpireQuanta);
    const stopFn = voice(ctx, entry.proxy, e, buf, zero);
    const actualEndSec = Math.max(
     estimatedEndSec,
     (Number.isFinite(stopFn?.endAt) ? stopFn.endAt : 0) + 0.15
    );
    const actualEndQuanta = Math.ceil((actualEndSec * sr) / 128);
    const actualExpireQuanta = Math.ceil(actualEndQuanta / bucketStepQuanta) * bucketStepQuanta;
    if (actualExpireQuanta > entry.expireQuanta) {
     entry.expireQuanta = actualExpireQuanta;
    }
   } else {
    voice(ctx, b, e, buf, zero);
   }
  }

  if (typeof onProgress === 'function' && !signal?.aborted) {
   onProgress(Math.min(0.96, index / totalEvents), { scheduled: index, total: seq.length });
  }
 }

 const resumeIfSuspended = () => {
  try {
   const res = ctx.resume();
   if (res && typeof res.catch === 'function') res.catch(() => {});
  } catch { /* ignore */ }
 };

 const waitWithSignal = (promise) => {
  if (!signal) return promise;
  let onAbort = null;
  return Promise.race([
   promise,
   new Promise((_, reject) => {
    if (signal.aborted) {
     reject(makeAbortError());
     return;
    }
    onAbort = () => reject(makeAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
   }),
  ]).finally(() => {
   if (onAbort) {
    signal.removeEventListener('abort', onAbort);
    onAbort = null;
   }
  });
 };

 let rendered;
 let isSuspended = false;
 let pending = null;
 let resultPromise = null;
 try {
  if (!useBatched || stepQuanta <= 0 || stepQuanta > maxSuspendQuanta) {
   await scheduleUntil(Infinity, 0);
   if (signal?.aborted) throw makeAbortError();
   resultPromise = ctx.startRendering();
   if (resultPromise && typeof resultPromise.catch === 'function') resultPromise.catch(() => {});
   rendered = await waitWithSignal(resultPromise);
  } else {
   await scheduleUntil(quantaToSec(stepQuanta) + lookaheadSec, stepQuanta);
   if (signal?.aborted) throw makeAbortError();
   if (index >= seq.length && !hasPrunableBucket()) {
    resultPromise = ctx.startRendering();
    if (resultPromise && typeof resultPromise.catch === 'function') resultPromise.catch(() => {});
    rendered = await waitWithSignal(resultPromise);
   } else {
    pending = ctx.suspend(quantaToSec(stepQuanta));
    resultPromise = ctx.startRendering();
    if (resultPromise && typeof resultPromise.catch === 'function') resultPromise.catch(() => {});
    const renderEarlyExit = Promise.resolve(resultPromise).then(
     () => {
      throw new Error('OfflineAudioContext completed before scheduled suspend point');
     },
     (err) => {
      throw err;
     }
    );
    renderEarlyExit.catch(() => {});

    let tQuanta = stepQuanta;
    while (pending) {
     const activePending = pending;
     await waitWithSignal(Promise.race([activePending, renderEarlyExit]));
     pending = null;
     isSuspended = true;
     if (signal?.aborted) throw makeAbortError();
     pruneBuckets(tQuanta);
     const upcomingQuanta = tQuanta + stepQuanta;
     if (upcomingQuanta <= maxSuspendQuanta) {
      await scheduleUntil(quantaToSec(upcomingQuanta) + lookaheadSec, stepQuanta);
      if (signal?.aborted) throw makeAbortError();
      if (index < seq.length || hasPrunableBucket()) {
       pending = ctx.suspend(quantaToSec(upcomingQuanta));
       tQuanta = upcomingQuanta;
      }
     } else {
      await scheduleUntil(Infinity, 0);
      if (signal?.aborted) throw makeAbortError();
     }
     await ctx.resume();
     isSuspended = false;
    }
    rendered = await waitWithSignal(resultPromise);
   }
  }
 } catch (err) {
  disconnectAllBuckets();
  if (pending) {
   const danglingPending = pending;
   pending = null;
   Promise.resolve(danglingPending).then(() => {
    resumeIfSuspended();
   }, () => {});
  }
  if (isSuspended || ctx.state === 'suspended') {
   isSuspended = false;
   resumeIfSuspended();
  }
  if (resultPromise && typeof resultPromise.catch === 'function') {
   resultPromise.catch(() => {});
  }
  throw err;
 } finally {
  disconnectAllBuckets();
 }

 if (signal?.aborted) throw makeAbortError();
 if (typeof onProgress === 'function') {
  onProgress(1, { scheduled: seq.length, total: seq.length });
 }
 return rendered;
}

export async function renderWav(p) {
 const exportEl = editorSession.getEl('export');
 const rendered = await renderOfflineBuffer(p, {
  sampleRate: 48000,
  tailSec: 1.55,
  batchSec: 4,
  maxDurationSec: 600,
  zero: 0.02,
  onProgress: (ratio) => {
   if (exportEl) exportEl.textContent = '渲染 ' + Math.floor(ratio * 100) + '%';
  },
 });
 return wav(rendered);
}
