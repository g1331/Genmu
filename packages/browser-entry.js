// Browser IIFE core bundle entry (compiled via esbuild).
// Imports all explicit ESM modules under packages/*, initializes session bridges,
// attaches classic global bindings for apps/web/*.js and E2E suites, and exposes
// the frozen `globalThis.GenmuRuntime` API facade (including pure browser
// fretboard-solver and score-patch capabilities with zero Node fs/vm deps).

import { GENMU_VERSION } from './shared/version.js';
import * as sharedUtils from './shared/utils.js';
import { editorSession } from './shared/session.js';
import { createTimeMap } from './time/timemap.js';
import * as scoreClock from './score/clock.js';
import * as scoreModel from './score/model.js';
import * as scoreGpMarkers from './score/gp-markers.js';
import * as scoreImportGp from './score/import-gp.js';
import * as scoreMusicXml from './score/musicxml.js';
import * as scoreExportGp from './score/export-gp.js';
import { validate } from './score/validate.js';
import * as scorePercussion from './score/percussion.js';
import * as scoreRhythm from './score/rhythm.js';
import * as scoreLinks from './score/links.js';
import { bankProvider, getBank } from './instrument/bank-provider.js';
import * as instrumentProfile from './instrument/instrument-profile.js';
import * as sampleResolver from './instrument/sample-resolver.js';
import * as corePerformance from './core/performance.js';
import { audioSession } from './audio/session.js';
import * as audioDecode from './audio/decode.js';
import { firstStringEngine } from './audio/first-string.js';
import * as audioMix from './audio/mix.js';
import { voice } from './audio/voice.js';
import * as audioExport from './audio/export.js';
import { measuredAttack } from './audio/attack.js';
import * as engineWood228 from './engine/wood228.js';
import * as engineMuting from './engine/muting.js';
import * as enginePluck from './engine/pluck.js';
import * as engineStringMemory from './engine/string-memory.js';
import * as engineSlide from './engine/slide.js';
import * as engineTreble from './engine/treble.js';
import * as engineAcoustic from './engine/acoustic.js';
import * as engineTakes from './engine/takes.js';
import * as engineResponse from './engine/response.js';
import * as engineRadiation from './engine/radiation.js';
import * as engineHarmonics from './engine/harmonics.js';
import * as engineResonanceCore from './engine/resonance-core.js';
import * as engineCoupling from './engine/coupling.js';
import * as enginePalm from './engine/palm.js';
import * as engineStrike from './engine/strike.js';
import * as gesturesPlucking from './gestures/plucking.js';
import * as gesturesMelody from './gestures/melody.js';
import * as gesturesPinch from './gestures/pinch.js';
import * as gesturesPulse from './gestures/pulse.js';
import * as gesturesRoll from './gestures/roll.js';
import * as gesturesContact from './gestures/contact.js';
import * as gesturesSoundboard from './gestures/soundboard.js';
import * as gesturesHands from './gestures/hands.js';
import * as gesturesFretting from './gestures/fretting.js';
import * as modalGuitar from './physics/modal-guitar.js';
import {
 midiToNoteName, noteNameToMidi, toHostPlain, toHostProject,
 makeBarSummary, resolveTuning, resolveCapoSpec,
} from './ai/helpers.js';
import { createFretboardSolver } from './ai/fretboard-solver-core.js';
import { createScorePatch } from './ai/score-patch-core.js';
import * as editAnchors from './edit/anchors.js';
import * as editDiagnostics from './edit/diagnostics.js';

const PLAYBACK_CLOCK_WORKER_B64 = typeof __GENMU_PLAYBACK_CLOCK_WORKER_B64__ !== 'undefined'
 ? __GENMU_PLAYBACK_CLOCK_WORKER_B64__
 : '';

const barSummary = makeBarSummary(scoreRhythm.inspectRhythm);

// Assemble pure solver/patch core adapter (browser-native, zero Node fs/vm dependencies)
const solverCore = {
 ...sharedUtils,
 ...scoreModel,
 ...scoreClock,
 ...scoreRhythm,
 ...scoreLinks,
 ...scoreImportGp,
 ...scoreGpMarkers,
 ...scoreMusicXml,
 ...scoreExportGp,
 ...scorePercussion,
 ...instrumentProfile,
 ...sampleResolver,
 ...corePerformance,
 ...engineWood228,
 ...engineMuting,
 ...gesturesSoundboard,
 validate,
 createTimeMap,
 barSummary,
 midiToNoteName,
 noteNameToMidi,
 toHostPlain,
 toHostProject,
};

const fretboardSolver = createFretboardSolver(() => solverCore);
const scorePatch = createScorePatch(() => solverCore);

// Attach all classic global bindings expected by apps/web/*.js, render-offline.js, and E2E suites.
const classicGlobals = {
 ...sharedUtils,
 ...scoreModel,
 ...scoreGpMarkers,
 ...scoreImportGp,
 ...scoreMusicXml,
 ...scoreExportGp,
 ...scorePercussion,
 ...scoreRhythm,
 ...scoreLinks,
 ...scoreClock,
 ...instrumentProfile,
 ...sampleResolver,
 ...corePerformance,
 ...audioDecode,
 ...audioMix,
 ...audioExport,
 ...engineWood228,
 ...engineMuting,
 ...enginePluck,
 ...engineStringMemory,
 ...engineSlide,
 ...engineTreble,
 ...engineAcoustic,
 ...engineTakes,
 ...engineResponse,
 ...engineRadiation,
 ...engineHarmonics,
 ...engineResonanceCore,
 ...engineCoupling,
 ...enginePalm,
 ...engineStrike,
 ...gesturesPlucking,
 ...gesturesMelody,
 ...gesturesPinch,
 ...gesturesPulse,
 ...gesturesRoll,
 ...gesturesContact,
 ...gesturesSoundboard,
 ...gesturesHands,
 ...gesturesFretting,
 ...modalGuitar,
 validate,
 createTimeMap,
 barSummary,
 firstStringEngine,
 measuredAttack,
 voice,
 GENMU_VERSION,
 GENMU_BUILD_VERSION: GENMU_VERSION,
 PLAYBACK_CLOCK_WORKER_B64,
 editorSession,
 audioSession,
 bankProvider,
 getBank,
};

// Exclude mutable accessor properties from plain copy so they stay live-bridged to audioSession.
delete classicGlobals.decode;
delete classicGlobals.voice;

Object.assign(globalThis, classicGlobals);

// Define live getter/setter bridges on globalThis for mutable AudioSession state & overridable hooks.
// Ensures classic apps/web/*.js assignments (`active = []`, `audio`, `preview`, `cache.clear()`)
// and E2E test wrappers (`decode = ...`, `voice = ...`) stay 100% synchronized with ESM modules.
Object.defineProperties(globalThis, {
 audio: {
  configurable: true,
  enumerable: true,
  get: () => audioSession.audio,
  set: (v) => { audioSession.audio = v; },
 },
 preview: {
  configurable: true,
  enumerable: true,
  get: () => audioSession.preview,
  set: (v) => { audioSession.preview = v; },
 },
 active: {
  configurable: true,
  enumerable: true,
  get: () => audioSession.active,
  set: (v) => { audioSession.active = v; },
 },
 cache: {
  configurable: true,
  enumerable: true,
  get: () => audioSession.cache,
  set: (v) => { audioSession.cache = v; },
 },
 previewMuted: {
  configurable: true,
  enumerable: true,
  get: () => audioSession.previewMuted,
  set: (v) => { audioSession.previewMuted = Boolean(v); },
 },
 decode: {
  configurable: true,
  enumerable: true,
  get: () => audioSession.decodeFn,
  set: (fn) => { audioSession.decodeFn = fn; },
 },
 voice: {
  configurable: true,
  enumerable: true,
  get: () => audioSession.voiceFn,
  set: (fn) => { audioSession.voiceFn = fn; },
 },
});

// Expose stable, frozen `globalThis.GenmuRuntime` facade
const runtimeHooks = Object.freeze({
 onDecode: (cb) => audioSession.onDecode(cb),
 onVoice: (cb) => audioSession.onVoice(cb),
});

const GenmuRuntime = Object.freeze({
 apiVersion: 1,
 version: GENMU_VERSION,
 validate,
 clone: sharedUtils.clone,
 clamp: sharedUtils.clamp,
 timing: scoreClock.timing,
 createTimeMap,
 blank: scoreModel.blank,
 bar: scoreModel.bar,
 column: scoreModel.column,
 example: scoreModel.example,
 exampleDuo: scoreModel.exampleDuo,
 selectTrack: scoreModel.selectTrack,
 syncActiveTrack: scoreModel.syncActiveTrack,
 ensureMultiTrack: scoreModel.ensureMultiTrack,
 addTrack: scoreModel.addTrack,
 removeTrack: scoreModel.removeTrack,
 insertMasterBar: scoreModel.insertMasterBar,
 deleteMasterBar: scoreModel.deleteMasterBar,
 sliceProject: scoreModel.sliceProject,
 arrangeAll: corePerformance.arrangeAll,
 performanceNotes: corePerformance.performanceNotes,
 performanceNotesAll: corePerformance.performanceNotesAll,
 bus: audioMix.bus,
 phraseGain: audioMix.phraseGain,
 eventAudio: engineSlide.eventAudio,
 voice,
 decode: audioDecode.decode,
 context: audioDecode.context,
 wav: audioExport.wav,
 renderOfflineBuffer: audioExport.renderOfflineBuffer,
 renderWav: audioExport.renderWav,
 getActiveInstrumentProfile: instrumentProfile.getActiveInstrumentProfile,
 getInstrumentCacheDigest: instrumentProfile.getInstrumentCacheDigest,
 registerInstrumentProfile: instrumentProfile.registerInstrumentProfile,
 compileInstrumentProfile: instrumentProfile.compileInstrumentProfile,
 OFFICIAL_WOOD228_PROFILE: instrumentProfile.OFFICIAL_WOOD228_PROFILE,
 WOOD228_QUARANTINED: instrumentProfile.WOOD228_QUARANTINED,
 getSampleResolver: sampleResolver.getSampleResolver,
 createSampleResolver: sampleResolver.createSampleResolver,
 DEFAULT_SAMPLE_RESOLVER: sampleResolver.DEFAULT_SAMPLE_RESOLVER,
 validateFingering: fretboardSolver.validateFingering,
 inferTuningAndCapo: fretboardSolver.inferTuningAndCapo,
 optimizeFingering: fretboardSolver.optimizeFingering,
 getScoreOverview: scorePatch.getScoreOverview,
 readBars: scorePatch.readBars,
 patchBars: scorePatch.patchBars,
 patchScore: scorePatch.patchBars,
 createAnchor: editAnchors.createAnchor,
 resolveBarAnchor: editAnchors.resolveBarAnchor,
 normalizeBarRange: editAnchors.normalizeBarRange,
 collectTouchedBars: editAnchors.collectTouchedBars,
 anchorKey: editAnchors.anchorKey,
 anchorsEqual: editAnchors.anchorsEqual,
 DIAGNOSTIC_SEVERITIES: editDiagnostics.DIAGNOSTIC_SEVERITIES,
 createDiagnostic: editDiagnostics.createDiagnostic,
 normalizeDiagnostic: editDiagnostics.normalizeDiagnostic,
 summarizeDiagnostics: editDiagnostics.summarizeDiagnostics,
 summarizePatchProposal: editDiagnostics.summarizePatchProposal,
 midiToNoteName,
 noteNameToMidi,
 resolveTuning: (input) => resolveTuning(input, solverCore),
 resolveCapoSpec: (capo, capos) => resolveCapoSpec(capo, capos, solverCore),
 editorSession,
 audioSession,
 bankProvider,
 hooks: runtimeHooks,
});

Object.defineProperty(globalThis, 'GenmuRuntime', {
 value: GenmuRuntime,
 writable: false,
 enumerable: true,
 configurable: false,
});
