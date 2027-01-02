// Synchronous Node CJS core bundle entry (compiled via esbuild to dist/node/genmu-core.cjs).
// Replaces vm.runInContext and fakeDocument shims in packages/ai/runtime.js while
// staying 100% compatible with Node >= 20 CommonJS consumers.

import { GENMU_VERSION } from './shared/version.js';
import { STD_TUNING, PITCH_NAMES, uClamp, clamp, uClone, clone, uEsc, pitch, pad } from './shared/utils.js';
import { editorSession } from './shared/session.js';
import { createTimeMap } from './time/timemap.js';
import { random, timing } from './score/clock.js';
import * as scoreModel from './score/model.js';
import { parseGpBeatText, formatGpBeatText, escapeLiteralGpUserText } from './score/gp-markers.js';
import * as importGp from './score/import-gp.js';
import { exportMusicXML, exportMusicXMLBlob } from './score/musicxml.js';
import { fitGpBend, inspectGpExportWarnings, exportGP, exportGPBytes, exportGPBlob } from './score/export-gp.js';
import { validate } from './score/validate.js';
import { isPercussionTrack, percussionTracks, companionTracks, companionHit } from './score/percussion.js';
import * as rhythm from './score/rhythm.js';
import { stringNote, nearby, linkType, dropLink, unlinkCell } from './score/links.js';
import { bankProvider } from './instrument/bank-provider.js';
import {
 OFFICIAL_WOOD228_DATA, OFFICIAL_WOOD228_PROFILE, TRUSTED_BUNDLED_ROOM_IRS,
 WOOD228_QUARANTINED, WOOD228_STEEL_CAL, WOOD228_HARM_CAL, WOOD228_CONTACT_CAL,
 createReadOnlyIdSet, compileInstrumentProfile, registerInstrumentProfile,
 getActiveInstrumentProfile, getInstrumentCacheDigest,
} from './instrument/instrument-profile.js';
import {
 DEFAULT_SAMPLE_RESOLVER, createSampleResolver, getSampleResolver,
 setEventResolver, getEventResolver,
} from './instrument/sample-resolver.js';
import {
 steelPitchComp, steelNominalRms, buildTrackTuningTimeline, pickHarmonicBankFallback,
 performanceNotes, performanceNotesAll, arrangeAll,
} from './core/performance.js';
import { normalizePlaybackEngine, isWood228 } from './engine/wood228.js';
import { pitchedMute, hasMute } from './engine/muting.js';
import { isDeadStroke, boardStroke } from './gestures/soundboard.js';
import { createResonanceCore } from './engine/resonance-core.js';
import {
 midiToNoteName, noteNameToMidi, toHostPlain, toHostProject,
 makeBarSummary, resolveTuning, resolveCapoSpec,
} from './ai/helpers.js';
import { createFretboardSolver } from './ai/fretboard-solver-core.js';
import { createScorePatch } from './ai/score-patch-core.js';
import * as editAnchors from './edit/anchors.js';
import * as editDiagnostics from './edit/diagnostics.js';

const barSummary = makeBarSummary(rhythm.inspectRhythm);

export function createGenmuCore(opts = {}) {
 const cfg = opts && typeof opts === 'object' ? opts : {};
 const hasOwnBank = Object.prototype.hasOwnProperty.call(cfg, 'bank') && cfg.bank !== undefined;
 const instanceBank = cfg.bank || null;
 const instanceAlphaTab = cfg.alphaTab || null;
 const instanceStep = Number.isFinite(cfg.step) && cfg.step > 0 ? cfg.step : 480;

 function withEnv(fn) {
  return function wrappedWithEnv(...args) {
   const runWithSession = () =>
    editorSession.runWithState({ alphaTab: instanceAlphaTab, step: instanceStep }, () => fn(...args));
   return hasOwnBank ? bankProvider.runWithBank(instanceBank, runWithSession) : runWithSession();
  };
 }

 const instanceBankGetter = () => (hasOwnBank ? instanceBank : bankProvider.getBank());
 const instanceDefaultSampleResolver = createSampleResolver(OFFICIAL_WOOD228_PROFILE, instanceBankGetter);
 const instanceResolverCache = new WeakMap();
 instanceResolverCache.set(OFFICIAL_WOOD228_PROFILE, instanceDefaultSampleResolver);

 function instanceCreateSampleResolver(profile, bankSourceOrGetter) {
  return createSampleResolver(
   profile,
   bankSourceOrGetter !== undefined ? bankSourceOrGetter : instanceBankGetter
  );
 }

 function instanceGetSampleResolver(trackOrProject) {
  const prof = getActiveInstrumentProfile(trackOrProject);
  if (prof === OFFICIAL_WOOD228_PROFILE) return instanceDefaultSampleResolver;
  let res = instanceResolverCache.get(prof);
  if (!res) {
   res = createSampleResolver(prof, instanceBankGetter);
   instanceResolverCache.set(prof, res);
  }
  return res;
 }

 const core = {
  version: GENMU_VERSION,
  GENMU_VERSION,

  // Model & constructors (returning clean plain objects)
  blank: (...args) => toHostProject(scoreModel.blank(...args)),
  bar: (...args) => toHostPlain(scoreModel.bar(...args)),
  column: (...args) => toHostPlain(scoreModel.column(...args)),
  example: (...args) => toHostProject(scoreModel.example(...args)),
  exampleDuo: (...args) => toHostProject(scoreModel.exampleDuo(...args)),
  validate: withEnv(validate),
  ensureMultiTrack: scoreModel.ensureMultiTrack,
  activeTrackOf: scoreModel.activeTrackOf,
  selectTrack: scoreModel.selectTrack,
  syncActiveTrack: scoreModel.syncActiveTrack,
  addTrack: scoreModel.addTrack,
  removeTrack: scoreModel.removeTrack,
  ensureBarCount: scoreModel.ensureBarCount,
  spliceMasterBars: scoreModel.spliceMasterBars,
  insertMasterBar: scoreModel.insertMasterBar,
  deleteMasterBar: scoreModel.deleteMasterBar,
  clearTrackBarContent: scoreModel.clearTrackBarContent,
  replaceTrackBarContent: scoreModel.replaceTrackBarContent,
  sliceProject: scoreModel.sliceProject,
  makeTrack: scoreModel.makeTrack,
  effectiveCapoAt: scoreModel.effectiveCapoAt,
  baseCaposOf: scoreModel.baseCaposOf,
  normalizeCapos: scoreModel.normalizeCapos,
  isUniformCapo: scoreModel.isUniformCapo,
  caposEqual: scoreModel.caposEqual,
  formatCapoLabel: scoreModel.formatCapoLabel,
  capoSpecFromArray: scoreModel.capoSpecFromArray,
  HARMONIC_NODE_SEMITONES: scoreModel.HARMONIC_NODE_SEMITONES,
  NH_FRET_SEMITONES: scoreModel.NH_FRET_SEMITONES,
  VALID_PLUCK_ZONES: toHostPlain(scoreModel.VALID_PLUCK_ZONES),
  VALID_BODY_PRESETS: toHostPlain(scoreModel.VALID_BODY_PRESETS),
  ACOUSTICS_KEYS: toHostPlain(scoreModel.ACOUSTICS_KEYS),
  ACOUSTICS_DEFAULT: scoreModel.ACOUSTICS_DEFAULT,
  normalizeAcoustics: (...args) => toHostPlain(scoreModel.normalizeAcoustics(...args)),
  acousticsValues: (...args) => toHostPlain(scoreModel.acousticsValues(...args)),
  resolveEffectiveAcoustics: (...args) => toHostPlain(scoreModel.resolveEffectiveAcoustics(...args)),
  VALID_BAR_SFX_KINDS: scoreModel.VALID_BAR_SFX_KINDS,
  RH_FINGER_LABELS: toHostPlain(scoreModel.RH_FINGER_LABELS),
  normalizeRhFinger: scoreModel.normalizeRhFinger,
  formatRhFinger: scoreModel.formatRhFinger,
  HIT_TONE_KEYS: scoreModel.HIT_TONE_KEYS,
  HIT_TONE_DEFAULT: scoreModel.HIT_TONE_DEFAULT,
  normalizeHitTone: scoreModel.normalizeHitTone,
  hitToneValues: scoreModel.hitToneValues,
  columnAutoPercLevel: scoreModel.columnAutoPercLevel,
  BEHIND_NUT_CHIME_MIDI: scoreModel.BEHIND_NUT_CHIME_MIDI,
  shortStringChimeMidi: scoreModel.shortStringChimeMidi,
  normalizeBarSfx: scoreModel.normalizeBarSfx,
  reconcileP2NoteFx: scoreModel.reconcileP2NoteFx,
  migrateColumnMuteForChimes: scoreModel.migrateColumnMuteForChimes,
  clearColumnChimesForMute: scoreModel.clearColumnChimesForMute,
  stoppedHarmonic: scoreModel.stoppedHarmonic,
  harmonicNodeOffset: scoreModel.harmonicNodeOffset,
  harmonicSemitonesAboveOpen: scoreModel.harmonicSemitonesAboveOpen,
  noteSoundingMidiAt: scoreModel.noteSoundingMidiAt,
  harmonicsCanSlide: scoreModel.harmonicsCanSlide,
  hasExplicitPerStringRightTap: scoreModel.hasExplicitPerStringRightTap,
  isStringRightTap: scoreModel.isStringRightTap,
  columnRightTapStrings: scoreModel.columnRightTapStrings,
  hasAnyRightTap: scoreModel.hasAnyRightTap,
  isWholeColumnRightTap: scoreModel.isWholeColumnRightTap,
  migrateColumnRightTap: scoreModel.migrateColumnRightTap,
  hasExplicitPerStringTapH: scoreModel.hasExplicitPerStringTapH,
  isStringTapH: scoreModel.isStringTapH,
  hasAnyTapH: scoreModel.hasAnyTapH,
  baseTuningOf: scoreModel.baseTuningOf,
  buildTuningTimeline: scoreModel.buildTuningTimeline,
  effectiveTuningAt: scoreModel.effectiveTuningAt,
  snapshotSettledHarmonics: scoreModel.snapshotSettledHarmonics,
  reconcileSettledHarmonics: scoreModel.reconcileSettledHarmonics,
  reconcileTrackHarmonics: scoreModel.reconcileTrackHarmonics,
  formatTuningChangeLabel: scoreModel.formatTuningChangeLabel,
  tuningLabel: scoreModel.tuningLabel,
  CAPO_PRESETS: toHostPlain(scoreModel.CAPO_PRESETS),
  TUNINGS: toHostPlain(scoreModel.TUNINGS),
  TRACK_COLORS: toHostPlain(scoreModel.TRACK_COLORS),
  std: toHostPlain(scoreModel.std),
  STD_TUNING,
  PITCH_NAMES,
  uClamp,
  uClone,
  uEsc,
  toneDefaults: toHostPlain(scoreModel.toneDefaults),
  shapes: toHostPlain(scoreModel.shapes),
  shape: scoreModel.shape,
  clone: toHostPlain,
  clamp,
  pitch,
  pad,
  nextBarId: scoreModel.nextBarId,
  ensureBarIds: scoreModel.ensureBarIds,

  // Time & Rhythm & Links
  createTimeMap,
  timing,
  random,
  inspectRhythm: rhythm.inspectRhythm,
  barSummary,
  rhythmEvents: rhythm.rhythmEvents,
  writtenBeat: rhythm.writtenBeat,
  writeBeat: rhythm.writeBeat,
  beatAt: rhythm.beatAt,
  hasHitAt: rhythm.hasHitAt,
  hasSfxAt: rhythm.hasSfxAt,
  replaceSfxAt: rhythm.replaceSfxAt,
  noteTimeChanged: withEnv(rhythm.noteTimeChanged),
  barSplice: rhythm.barSplice,
  carryColumn: rhythm.carryColumn,
  applyTimeMap: rhythm.applyTimeMap,
  inferredValue: rhythm.inferredValue,
  hasPitch: rhythm.hasPitch,
  scoreBeats: rhythm.scoreBeats,
  stringNote,
  nearby,
  linkType,
  dropLink,
  unlinkCell,

  // GP & MusicXML interop
  gpTracks: importGp.gpTracks,
  gpAllTracks: importGp.gpAllTracks,
  bodyTracks: importGp.bodyTracks,
  isPercussionTrack,
  percussionTracks,
  companionTracks,
  companionHit,
  fromGP: withEnv((...args) => toHostProject(importGp.fromGP(...args))),
  fromGPProject: withEnv((...args) => toHostProject(importGp.fromGPProject(...args))),
  parseGpBeatText,
  formatGpBeatText,
  escapeLiteralGpUserText,
  octaveHarmonic: importGp.octaveHarmonic,
  decodeScoreText: importGp.decodeScoreText,
  exportMusicXML,
  exportMusicXMLBlob,
  fitGpBend,
  exportGP: withEnv(exportGP),
  exportGPBytes: withEnv(exportGPBytes),
  exportGPBlob: withEnv(exportGPBlob),
  inspectGpExportWarnings,

  // Performance & Instrument & Engine
  steelPitchComp,
  steelNominalRms,
  buildTrackTuningTimeline,
  pickHarmonicBankFallback: withEnv(pickHarmonicBankFallback),
  arrangeAll: withEnv(arrangeAll),
  performanceNotes: withEnv(performanceNotes),
  performanceNotesAll: withEnv(performanceNotesAll),
  normalizePlaybackEngine,
  isWood228,
  OFFICIAL_WOOD228_DATA,
  OFFICIAL_WOOD228_PROFILE,
  TRUSTED_BUNDLED_ROOM_IRS,
  WOOD228_QUARANTINED,
  WOOD228_STEEL_CAL,
  WOOD228_HARM_CAL,
  WOOD228_CONTACT_CAL,
  createReadOnlyIdSet,
  compileInstrumentProfile,
  registerInstrumentProfile,
  getActiveInstrumentProfile,
  getInstrumentCacheDigest,
  DEFAULT_SAMPLE_RESOLVER: instanceDefaultSampleResolver,
  createSampleResolver: instanceCreateSampleResolver,
  getSampleResolver: instanceGetSampleResolver,
  setEventResolver,
  getEventResolver,
  createResonanceCore,
  isDeadStroke,
  boardStroke,
  pitchedMute,
  hasMute,

  // Helpers & adapters
  alphaTab: instanceAlphaTab,
  midiToNoteName,
  noteNameToMidi,
  toHostPlain,
  toHostProject,
  resolveTuning: (input) => resolveTuning(input, core),
  resolveCapoSpec: (capo, capos) => resolveCapoSpec(capo, capos, core),
 };

 const fretboardSolver = createFretboardSolver(() => core);
 const scorePatch = createScorePatch(() => core);
 core.fretboardSolver = fretboardSolver;
 core.scorePatch = scorePatch;
 core.validateFingering = fretboardSolver.validateFingering;
 core.inferTuningAndCapo = fretboardSolver.inferTuningAndCapo;
 core.optimizeFingering = fretboardSolver.optimizeFingering;
 core.getScoreOverview = scorePatch.getScoreOverview;
 core.readBars = scorePatch.readBars;
 core.patchBars = scorePatch.patchBars;
 core.patchScore = scorePatch.patchBars;
 core.createAnchor = editAnchors.createAnchor;
 core.resolveBarAnchor = editAnchors.resolveBarAnchor;
 core.normalizeBarRange = editAnchors.normalizeBarRange;
 core.collectTouchedBars = editAnchors.collectTouchedBars;
 core.anchorKey = editAnchors.anchorKey;
 core.anchorsEqual = editAnchors.anchorsEqual;
 core.DIAGNOSTIC_SEVERITIES = editDiagnostics.DIAGNOSTIC_SEVERITIES;
 core.createDiagnostic = editDiagnostics.createDiagnostic;
 core.normalizeDiagnostic = editDiagnostics.normalizeDiagnostic;
 core.summarizeDiagnostics = editDiagnostics.summarizeDiagnostics;
 core.summarizePatchProposal = editDiagnostics.summarizePatchProposal;

 return core;
}

export {
 GENMU_VERSION,
 createTimeMap,
 midiToNoteName,
 noteNameToMidi,
 toHostPlain,
 toHostProject,
 resolveTuning,
 resolveCapoSpec,
};
