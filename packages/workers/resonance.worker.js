// Standalone modal body resonance Worker entry (bundled independently by esbuild
// with packages/engine/resonance-core.js). Zero DOM/window dependencies.
import { createResonanceCore } from '../engine/resonance-core.js';

const sessions = new Map();

self.onmessage = ev => {
 const m = ev.data;
 if (!m) return;
 if (m.type === 'init') {
  sessions.set(m.sessionId, createResonanceCore(m.cfg));
  return;
 }
 if (m.type === 'dispose') {
  sessions.delete(m.sessionId);
  return;
 }
 if (m.type === 'disposeAll') {
  sessions.clear();
  return;
 }
 if (m.type === 'chunk') {
  const sess = sessions.get(m.sessionId);
  if (!sess) {
   self.postMessage({ type: 'chunk', reqId: m.reqId, disposed: true });
   return;
  }
  try {
   if (sess.getCursor() !== m.expectedCursor) {
    throw new Error('琴体振动块调度顺序错误');
   }
   const pcm = new Float32Array(m.length);
   sess.step(m.length, pcm);
   if (m.isLast) sessions.delete(m.sessionId);
   self.postMessage({ type: 'chunk', reqId: m.reqId, pcm }, [pcm.buffer]);
  } catch (err) {
   self.postMessage({
    type: 'chunk',
    reqId: m.reqId,
    error: err && err.message ? err.message : String(err)
   });
  }
 }
};
