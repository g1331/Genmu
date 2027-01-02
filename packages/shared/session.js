// Explicit mutable editor/runtime session container (pure zero-DOM).
// Bridges live browser editor state (project, timing, cursor, step, running,
// element lookup, meter hooks, alphaTab) into ESM packages without relying on
// mutable global lexical bindings or DOM globals.

export function createEditorSession(initial = {}) {
 let bindings = null;
 const state = {
  project: initial.project ?? null,
  tm: initial.tm ?? null,
  pos: initial.pos ?? null,
  step: initial.step ?? 480,
  running: Boolean(initial.running),
  getEl: initial.getEl ?? null,
  reconnectMeters: initial.reconnectMeters ?? null,
  alphaTab: initial.alphaTab ?? null,
 };

 return {
  bind(nextBindings) {
   if (!nextBindings) {
    bindings = null;
    return;
   }
   bindings = { ...(bindings || {}), ...nextBindings };
  },
  getProject() {
   return bindings?.getProject ? bindings.getProject() : state.project;
  },
  setProject(p) {
   if (bindings?.setProject) bindings.setProject(p);
   else state.project = p;
  },
  getTiming() {
   return bindings?.getTiming ? bindings.getTiming() : state.tm;
  },
  setTiming(t) {
   if (bindings?.setTiming) bindings.setTiming(t);
   else state.tm = t;
  },
  getPos() {
   return bindings?.getPos ? bindings.getPos() : state.pos;
  },
  setPos(p) {
   if (bindings?.setPos) bindings.setPos(p);
   else state.pos = p;
  },
  getStep() {
   const v = bindings?.getStep ? bindings.getStep() : state.step;
   return Number.isFinite(v) && v > 0 ? v : 480;
  },
  setStep(v) {
   if (bindings?.setStep) bindings.setStep(v);
   else state.step = v;
  },
  isRunning() {
   return Boolean(bindings?.getRunning ? bindings.getRunning() : state.running);
  },
  setRunning(v) {
   if (bindings?.setRunning) bindings.setRunning(Boolean(v));
   else state.running = Boolean(v);
  },
  getEl(id) {
   if (bindings?.getEl) return bindings.getEl(id);
   if (typeof state.getEl === 'function') return state.getEl(id);
   return null;
  },
  reconnectMeters() {
   if (bindings?.reconnectMeters) return bindings.reconnectMeters();
   if (typeof state.reconnectMeters === 'function') return state.reconnectMeters();
   return undefined;
  },
  getAlphaTab() {
   if (bindings?.getAlphaTab) return bindings.getAlphaTab();
   if (state.alphaTab) return state.alphaTab;
   return typeof globalThis !== 'undefined' ? (globalThis.alphaTab || null) : null;
  },
  setAlphaTab(at) {
   state.alphaTab = at || null;
  },
  runWithState(overrides, fn) {
   const prevAlphaTab = state.alphaTab;
   const prevStep = state.step;
   if (overrides && Object.prototype.hasOwnProperty.call(overrides, 'alphaTab')) {
    state.alphaTab = overrides.alphaTab || null;
   }
   if (overrides && Object.prototype.hasOwnProperty.call(overrides, 'step')) {
    state.step = overrides.step;
   }
   try {
    return fn();
   } finally {
    state.alphaTab = prevAlphaTab;
    state.step = prevStep;
   }
  },
 };
}

export const editorSession = createEditorSession();
