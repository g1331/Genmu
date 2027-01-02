/* Genmu GTP Editor — Public Facade (window.GTPEditor) */
;(function(global){
'use strict';

const G = (global.__genmuEditor = global.__genmuEditor || {});
const S = G.state;

const GTPEditor = {
 get autoShift(){ return S.autoShift; },
 DURATIONS: G.DURATIONS,
 DYNAMICS: G.DYNAMICS,
 PALETTE_GROUPS: G.PALETTE_GROUPS,

 setHost(host){ S._defaultHost = host; },
 mountPalette: G.mountPalette,
 syncPalette: G.syncPalette,
 setPaletteCollapsed: G.setPaletteCollapsed,
 setPaletteLabeled: G.setPaletteLabeled,
 isPaletteLabeled: G.isPaletteLabeled,
 mountTouchPad: G.mountTouchPad,
 setTouchPadOpen: G.setTouchPadOpen,
 isTouchPadOpen: G.isTouchPadOpen,
 syncTouchPad: G.syncTouchPad,
 setTouchRangeMode: G.setTouchRangeMode,
 isTouchRangeMode: G.isTouchRangeMode,
 applyTouchPadVisibility: G.applyTouchPadVisibility,
 toggleDeadAtCursor: G.toggleDeadAtCursor,
 setGroupFolded: G.setGroupFolded,
 toggleGroupFolded: G.toggleGroupFolded,
 getFoldedGroups: G.getFoldedGroups,

 normSelection: G.normSelection,
 getSelection(host){ return G.normalizeHost(host).getSelection(); },
 setSelection(host, sel){ G.normalizeHost(host).setSelection(sel); },
 extendSelection: G.extendSelection,

 copySelection: G.copySelection,
 pasteSelection: G.pasteSelection,
 getClipboard(){ return S._clipboard; },
 clearClipboard(){ S._clipboard = null; },

 transposeSelection: G.transposeSelection,
 shiftString: G.shiftString,

 setDuration: G.setDuration,
 getPendingGridSpec: G.getPendingGridSpec,
 stepDuration: G.stepDuration,
 toggleDot: G.toggleDot,
 toggleTriplet: G.toggleTriplet,
 setDynamic: G.setDynamic,
 reconcileRemovedTie: G.reconcileRemovedTie,
 resolveSlotForTechnique: G.resolveSlotForTechnique,
 clearOrphanWrittenBeat: G.clearOrphanWrittenBeat,
 removeAutoDeadStrings: G.removeAutoDeadStrings,
 applyTechnique(host, id, opts){ return G.normalizeHost(host).applyTechnique(id, opts); },

 handleKeydown: G.handleKeydown,
 resetDigitBuffer: G.resetDigitBuffer,

 openTimeSigDialog: G.openTimeSigDialog,
 openTuningDialog: G.openTuningDialog,
 openBarCapoDialog: G.openBarCapoDialog,
 openPegDetuneDialog: G.openPegDetuneDialog,
 openSectionDialog: G.openSectionDialog,
 openChordDialog: G.openChordDialog,
 openBendDialog: G.openBendDialog,
 openGraceDialog: G.openGraceDialog,
 openAmModDialog: G.openAmModDialog,
 openBeatTextDialog: G.openBeatTextDialog,
 openVariantMenu: G.openVariantMenu,
 closeVariantMenu: G.closeVariantMenu,
 VARIANT_SPECS: G.VARIANT_SPECS,
 renderChordSVG: G.renderChordSVG,
};

if(typeof document !== 'undefined'){
 document.addEventListener('genmu:langchange', () => {
  if(S._paletteEl && S._defaultHost) G.syncPalette(S._defaultHost);
  else if(S._touchPadEl && S._defaultHost) G.syncTouchPad(S._defaultHost);
 });
}

global.GTPEditor = GTPEditor;
if(typeof module !== 'undefined' && module.exports) module.exports = GTPEditor;
})(typeof window !== 'undefined' ? window : globalThis);
