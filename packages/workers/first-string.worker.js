// Standalone physical first-string WASM Worker entry (pure zero-DOM).
// Compiled independently by esbuild with WASM bytes injected via __GENMU_STRING_WASM_B64__.
import { smoothString } from '../physics/smooth.js';
import { shapeNoteBody } from '../physics/note-body.js';

const binary = typeof __GENMU_STRING_WASM_B64__ !== 'undefined' ? __GENMU_STRING_WASM_B64__ : '';
const stringModule = binary
 ? new WebAssembly.Module(Uint8Array.from(atob(binary), c => c.charCodeAt(0)))
 : null;

self.onmessage = ({ data: { key, plan, reference } }) => {
 try {
  if (!stringModule) throw Error('一弦模型 WASM 未初始化');
  const raw = smoothString(stringModule, plan);
  const pcm = shapeNoteBody(raw, reference, plan.events);
  self.postMessage({ key, pcm }, [pcm.buffer]);
 } catch (e) {
  self.postMessage({ key, error: e && e.message ? e.message : String(e) });
 }
};
