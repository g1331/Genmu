// Explicit mutable Web Audio session container & structured test/trace hooks.
// Owns `audio`, `preview`, `active`, `cache`, `previewMuted` and dispatches
// `decode` / `voice` calls through overridable slots so classic test wrappers
// (`decode = ...`, `voice = ...`) and structured listeners both work cleanly.

export function createAudioSession() {
 const decodeListeners = new Set();
 const voiceListeners = new Set();
 let decodeImpl = null;
 let voiceImpl = null;
 let decodeFn = null;
 let voiceFn = null;
 let offlineDepth = 0;

 const session = {
  audio: null,
  preview: null,
  active: [],
  cache: new Map(),
  previewMuted: false,
  get offlineRendering() {
   return offlineDepth > 0;
  },
  enterOfflineRender() {
   offlineDepth++;
  },
  leaveOfflineRender() {
   if (offlineDepth > 0) offlineDepth--;
  },
  async runOfflineRender(fn) {
   offlineDepth++;
   try {
    return await fn();
   } finally {
    offlineDepth--;
   }
  },

  setDecodeImpl(fn) {
   decodeImpl = fn;
   if (!decodeFn) decodeFn = fn;
  },
  get decodeFn() {
   return decodeFn || decodeImpl;
  },
  set decodeFn(fn) {
   decodeFn = typeof fn === 'function' ? fn : decodeImpl;
  },
  onDecode(cb) {
   if (typeof cb !== 'function') return () => {};
   decodeListeners.add(cb);
   return () => decodeListeners.delete(cb);
  },
  notifyDecode(id, profileOrProject) {
   for (const cb of decodeListeners) {
    try { cb(id, profileOrProject); } catch {}
   }
  },

  setVoiceImpl(fn) {
   voiceImpl = fn;
   if (!voiceFn) voiceFn = fn;
  },
  get voiceFn() {
   return voiceFn || voiceImpl;
  },
  set voiceFn(fn) {
   voiceFn = typeof fn === 'function' ? fn : voiceImpl;
  },
  onVoice(cb) {
   if (typeof cb !== 'function') return () => {};
   voiceListeners.add(cb);
   return () => voiceListeners.delete(cb);
  },
  notifyVoice(e, stopFn) {
   for (const cb of voiceListeners) {
    try { cb(e, stopFn); } catch {}
   }
  },

  reset() {
   session.active = [];
   session.cache.clear();
  },
 };

 return session;
}

export const audioSession = createAudioSession();
