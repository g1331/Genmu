/* Genmu GTP Editor — Modal Editors (TimeSig, Tuning/Capo, BarCapo, PegDetune, Section, Chord, Bend, Grace, AM, BeatText) */
;(function(global){
'use strict';

const G = (global.__genmuEditor = global.__genmuEditor || {});
const S = G.state;
const {
 NOTE_NAMES, STD_TUNING,
 uClamp, uClone, uPitch, uNoteOct, uEsc, isEn,
 getCapoPresetsList, normCapos, checkUniformCapo, checkCaposEqual, getBaseCapos,
 getEffectiveCapoAt, getEffectiveTuningAt, getCapoSpec, fmtCapoLabel,
 getShapesMap, shapeToFrets, getTuningPresets, getTrackColors,
 makeColumn, makeBar, colHasPitch, getBeatAt, setWrittenBeat,
 getActiveTrack, syncProjectTracks, trimBarToLen,
 getNoteAt, getNearby, getLinkKind, doDropLink, doUnlinkAt, doClearRoll,
 normalizeHost,
} = G;

// ---- 6.1 Time Signature Dialog ----
function openTimeSigDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const b = p.bars[cur.i];
 const presets = [[4, 4], [3, 4], [6, 8], [2, 4], [5, 4], [7, 8], [12, 8]];
 let draftN = b.n, draftD = b.d;

 const html = `<div class="gtp-modal" id="gtpTimeSigModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Common Time Signatures' : '常用拍号'}</span>
   <div class="gtp-pills">${presets.map(([n, d]) => `<button type="button" class="gtp-pill${n === draftN && d === draftD ? ' on' : ''}" data-ts="${n}/${d}">${n}/${d}</button>`).join('')}</div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Custom Meter' : '自定义拍号'}</span>
   <div class="gtp-row">
    <input type="number" id="gtpTsN" class="gtp-input" min="1" max="32" value="${draftN}" style="width:74px" aria-label="${en ? 'Beats per bar' : '每小节拍数'}"/>
    <span style="font-size:18px;font-weight:700">/</span>
    <select id="gtpTsD" class="gtp-input" style="width:84px;margin:0" aria-label="${en ? 'Beat unit denominator' : '拍值分母'}">
     ${[2, 4, 8, 16].map(d => `<option value="${d}"${d === draftD ? ' selected' : ''}>${d}</option>`).join('')}
    </select>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Apply Scope' : '应用范围'}</span>
   <label class="gtp-row"><input type="radio" name="gtpTsScope" value="one" checked/> ${en ? `Current Bar ${cur.i + 1} only` : `仅当前第 ${cur.i + 1} 小节`}</label>
   <label class="gtp-row"><input type="radio" name="gtpTsScope" value="from"/> ${en ? `From Bar ${cur.i + 1} to end (${p.bars.length - cur.i} bars)` : `从第 ${cur.i + 1} 小节至曲尾（共 ${p.bars.length - cur.i} 小节）`}</label>
   <label class="gtp-row"><input type="radio" name="gtpTsScope" value="all"/> ${en ? `Entire score (all ${p.bars.length} bars)` : `整首曲谱（全部 ${p.bars.length} 小节）`}</label>
  </div>
 </div>`;

 host.dialog(en ? 'Time Signature' : '拍号设置', html, en ? 'Apply Meter' : '应用拍号', () => {
  const nEl = document.getElementById('gtpTsN');
  const dEl = document.getElementById('gtpTsD');
  const scope = document.querySelector('input[name="gtpTsScope"]:checked')?.value || 'one';
  const n = uClamp(Math.round(Number(nEl?.value || draftN)), 1, 32);
  const d = [2, 4, 8, 16].includes(Number(dEl?.value)) ? Number(dEl.value) : draftD;
  const newLen = Math.round(n * 3840 / d);
  const fromIdx = scope === 'all' ? 0 : cur.i;
  const toIdx = scope === 'one' ? cur.i + 1 : p.bars.length;

  host.change(() => {
   const trackList = Array.isArray(p.tracks) && p.tracks.length ? p.tracks : [p];
   const allSnaps = typeof snapshotSettledHarmonics === 'function'
    ? trackList.map(trObj => snapshotSettledHarmonics(trObj))
    : null;
   for(let i = fromIdx; i < toIdx; i++){
    const barObj = p.bars[i];
    barObj.n = n; barObj.d = d; barObj.len = newLen;
    trimBarToLen(barObj, newLen);
   }
   if(cur.x >= newLen) cur.x = 0;
   syncProjectTracks(p);
   if(allSnaps && typeof reconcileSettledHarmonics === 'function'){
    for(let ti = 0; ti < trackList.length; ti++){
     reconcileSettledHarmonics(trackList[ti], allSnaps[ti]);
    }
   }
  }, false);
  host.notify(en ? `Time signature set to ${n}/${d}` : `拍号已更新为 ${n}/${d}`);
 });

 const modal = document.getElementById('gtpTimeSigModal');
 if(!modal) return;
 const nInput = document.getElementById('gtpTsN');
 const dInput = document.getElementById('gtpTsD');
 const syncPills = () => {
  const curTag = `${nInput.value}/${dInput.value}`;
  modal.querySelectorAll('[data-ts]').forEach(btn => btn.classList.toggle('on', btn.dataset.ts === curTag));
 };
 modal.addEventListener('click', ev => {
  const pill = ev.target.closest('[data-ts]');
  if(!pill) return;
  const [n, d] = pill.dataset.ts.split('/').map(Number);
  nInput.value = n; dInput.value = d;
  syncPills();
 });
 nInput?.addEventListener('input', syncPills);
 dInput?.addEventListener('change', syncPills);
}

// ---- 6.2 Shared Spider / Partial Capo Editor Helper ----
const SPIDER_PRESET_SHORT = {
 cut_dropd:      { zh: 'Drop D 部分夹',       en: 'Drop D Cut (1-5)' },
 spider_esus4:   { zh: 'Esus4 蜘蛛夹 3–5弦',  en: 'Esus4 Spider (3-5)' },
 spider_bass:    { zh: '低音蜘蛛夹 4–6弦',    en: 'Bass Spider (4-6)' },
 spider_treble:  { zh: '高音蜘蛛夹 1–3弦',    en: 'Treble Spider (1-3)' },
 spider_dadgad:  { zh: 'DADGAD 蜘蛛夹',       en: 'DADGAD Spider (2-4)' },
 spider_open_a:  { zh: '开放和声 2–5弦',      en: 'Open Spider (2-5)' },
};

function renderSpiderCapoMarkup(prefix, en){
 const presets = getCapoPresetsList().filter(pr => pr.id !== 'none' && Array.isArray(pr.capos) && pr.capos.some(v => v > 0));
 const fretOpts = Array.from({ length: 14 }, (_, i) => {
  const f = i + 1;
  return `<option value="${f}">${en ? 'Fret ' + f : f + ' 品'}</option>`;
 }).join('');
 // Display left-to-right: 6th string (index 5) -> 1st string (index 0)
 const strCells = [5, 4, 3, 2, 1, 0].map(s => `
  <div class="gtp-capo-cell" data-capo-cell="${s}">
   <span class="gtp-capo-str">${en ? 'S' + (s + 1) : (s + 1) + ' 弦'}</span>
   <button type="button" class="gtp-capo-toggle" data-toggle-s="${s}" aria-pressed="false">${en ? 'Off' : '松'}</button>
   <input type="number" class="gtp-capo-fret" data-fret-s="${s}" min="0" max="14" value="0" aria-label="${en ? 'String ' + (s + 1) + ' capo fret' : (s + 1) + ' 弦变调夹品位'}"/>
   <button type="button" class="gtp-capo-pitch" data-try-s="${s}" title="${en ? 'Audition open string' : '点击试听空弦音'}">--</button>
  </div>`).join('');

 return `<div class="gtp-spider-pane" id="${prefix}SpiderRoot">
  <div class="gtp-capo-presets" id="${prefix}SpiderPresets">
   ${presets.map(pr => {
    const shortLbl = SPIDER_PRESET_SHORT[pr.id]?.[en ? 'en' : 'zh'] || (en ? (pr.enName || pr.name) : pr.name);
    return `<button type="button" class="gtp-pill gtp-capo-preset" data-capo-preset="${uEsc(pr.id)}" title="${uEsc(en ? (pr.enName || pr.name) : pr.name)}">${uEsc(shortLbl)}</button>`;
   }).join('')}
  </div>
  <div class="gtp-capo-uni-row">
   <span class="gtp-modal-label">${en ? 'Spider Fret' : '蜘蛛夹统一品位'}</span>
   <div class="gtp-capo-uni-ctrl">
    <button type="button" class="gtp-pill gtp-capo-step" data-uni-step="-1" aria-label="${en ? 'Lower fret' : '降一品'}">−</button>
    <select class="gtp-input gtp-capo-uni-sel" id="${prefix}SpiderFret" aria-label="${en ? 'Unified spider capo fret' : '蜘蛛夹统一品位'}">${fretOpts}</select>
    <button type="button" class="gtp-pill gtp-capo-step" data-uni-step="1" aria-label="${en ? 'Raise fret' : '升一品'}">+</button>
    <button type="button" class="gtp-pill gtp-capo-clear" data-capo-clear="1">${en ? 'Clear' : '全松'}</button>
   </div>
  </div>
  <div class="gtp-capo-matrix" id="${prefix}CapoMatrix" role="group" aria-label="${en ? 'Per-string capo clamps (6th to 1st string)' : '逐弦变调夹设置（6 弦至 1 弦）'}">
   ${strCells}
  </div>
  <div class="gtp-capo-foot">
   <span class="gtp-capo-foot-hint">${en ? '6th → 1st string · Enter independent frets for stacked dual-capo' : '6 弦 → 1 弦（吉他手视角）· 单独改品位可叠加双变调夹'}</span>
   <strong class="gtp-capo-summary mono" id="${prefix}SpiderSummary"></strong>
  </div>
 </div>`;
}

function bindSpiderCapoEditor(prefix, opts){
 const root = document.getElementById(prefix + 'SpiderRoot');
 if(!root) return { sync(){} };
 const en = !!opts.en;
 const presets = getCapoPresetsList();
 const fretSel = document.getElementById(prefix + 'SpiderFret');
 const summaryEl = document.getElementById(prefix + 'SpiderSummary');

 const initArr = normCapos(opts.getCapos());
 let spiderFret = uClamp(initArr.find(v => v > 0) || 2, 1, 14);
 if(fretSel) fretSel.value = String(spiderFret);

 function sync(skipFretInputS = -1){
  const capos = normCapos(opts.getCapos());
  const tuning = opts.getTuning() || STD_TUNING;
  const nonZero = capos.filter(v => v > 0);
  if(nonZero.length && nonZero.every(v => v === nonZero[0])){
   spiderFret = uClamp(nonZero[0], 1, 14);
  }
  if(fretSel && document.activeElement !== fretSel) fretSel.value = String(spiderFret);

  for(let s = 0; s < 6; s++){
   const cell = root.querySelector(`[data-capo-cell="${s}"]`);
   if(!cell) continue;
   const f = uClamp(capos[s] || 0, 0, 14);
   const clamped = f > 0;
   cell.classList.toggle('clamped', clamped);
   const tgl = cell.querySelector('[data-toggle-s]');
   if(tgl){
    tgl.setAttribute('aria-pressed', String(clamped));
    tgl.textContent = clamped ? (en ? 'On' : '夹') : (en ? 'Off' : '松');
   }
   const inp = cell.querySelector('[data-fret-s]');
   if(inp && skipFretInputS !== s) inp.value = String(f);
   const pitchBtn = cell.querySelector('[data-try-s]');
   if(pitchBtn) pitchBtn.textContent = uNoteOct((tuning[s] ?? STD_TUNING[s]) + f);
  }

  // Highlight matching preset when clamped string mask matches with a uniform non-zero fret
  const singleFret = nonZero.length > 0 && nonZero.every(v => v === nonZero[0]);
  const maskKey = capos.map(v => v > 0 ? '1' : '0').join('');
  root.querySelectorAll('[data-capo-preset]').forEach(btn => {
   const pr = presets.find(x => x.id === btn.dataset.capoPreset);
   const prMask = pr?.capos?.map(v => v > 0 ? '1' : '0').join('');
   btn.classList.toggle('on', Boolean(singleFret && pr && prMask === maskKey));
  });

  if(summaryEl) summaryEl.textContent = fmtCapoLabel(capos, { en, showNone: true });
 }

 function applyUnifiedFret(nextFret){
  spiderFret = uClamp(Math.round(nextFret), 1, 14);
  if(fretSel) fretSel.value = String(spiderFret);
  const cur = normCapos(opts.getCapos());
  if(cur.some(v => v > 0)){
   const next = cur.map(v => v > 0 ? spiderFret : 0);
   opts.setCapos(next);
  }
  sync();
 }

 root.addEventListener('click', ev => {
  const presetBtn = ev.target.closest('[data-capo-preset]');
  if(presetBtn){
   const pr = presets.find(x => x.id === presetBtn.dataset.capoPreset);
   if(pr && Array.isArray(pr.capos)){
    const prNZ = pr.capos.filter(v => v > 0);
    const prSingle = prNZ.length > 0 && prNZ.every(v => v === prNZ[0]);
    const next = prSingle ? pr.capos.map(v => v > 0 ? spiderFret : 0) : normCapos(pr.capos);
    opts.setCapos(next);
    sync();
   }
   return;
  }

  const stepBtn = ev.target.closest('[data-uni-step]');
  if(stepBtn){
   applyUnifiedFret(spiderFret + Number(stepBtn.dataset.uniStep));
   return;
  }

  if(ev.target.closest('[data-capo-clear]')){
   opts.setCapos([0, 0, 0, 0, 0, 0]);
   sync();
   return;
  }

  const tglBtn = ev.target.closest('[data-toggle-s]');
  if(tglBtn){
   const s = Number(tglBtn.dataset.toggleS);
   const next = normCapos(opts.getCapos());
   next[s] = next[s] > 0 ? 0 : spiderFret;
   opts.setCapos(next);
   sync();
   opts.onAudition?.(s);
   return;
  }

  const tryBtn = ev.target.closest('[data-try-s]');
  if(tryBtn){
   opts.onAudition?.(Number(tryBtn.dataset.tryS));
  }
 });

 fretSel?.addEventListener('change', () => applyUnifiedFret(Number(fretSel.value)));

 root.addEventListener('input', ev => {
  const inp = ev.target.closest('[data-fret-s]');
  if(!inp) return;
  const s = Number(inp.dataset.fretS);
  const raw = inp.value.trim();
  if(raw === '') return;
  const f = uClamp(Math.round(Number(raw) || 0), 0, 14);
  const next = normCapos(opts.getCapos());
  next[s] = f;
  opts.setCapos(next);
  sync(s);
 });

 root.addEventListener('change', ev => {
  const inp = ev.target.closest('[data-fret-s]');
  if(!inp) return;
  const s = Number(inp.dataset.fretS);
  const f = uClamp(Math.round(Number(inp.value) || 0), 0, 14);
  inp.value = String(f);
  const next = normCapos(opts.getCapos());
  next[s] = f;
  opts.setCapos(next);
  sync();
 });

 sync();
 return { sync, setSpiderFret(f){ spiderFret = uClamp(Math.round(f || 2), 1, 14); sync(); } };
}

// ---- 6.3 Tuning, Capo & Track Settings Dialog ----
function openTuningDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject();
 if(!p) return;
 const en = isEn();
 const tr = getActiveTrack(p) || p;
 const presets = getTuningPresets();
 const colors = getTrackColors();

 let draftTuning = [...(tr.tuning || p.tuning || STD_TUNING)];
 let draftCapos = getBaseCapos(tr).map(v => uClamp(v, 0, 14));
 let capoMode = checkUniformCapo(draftCapos) ? 'uniform' : 'spider';
 let lastSpiderCapos = capoMode === 'spider' ? [...draftCapos] : null;
 let draftName = tr.name || '钢弦木吉他';
 let draftColor = tr.color || colors[0];

 const matchedPresetIdx = presets.findIndex(pr => pr.tuning.join(',') === draftTuning.join(','));
 const initUniformFret = checkUniformCapo(draftCapos) ? draftCapos[0] : (draftCapos.find(v => v > 0) || 0);

 const html = `<div class="gtp-modal gtp-capo-modal" id="gtpTuningModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Tuning Preset' : '调弦预设'}</span>
   <select id="gtpTunePreset" style="margin:0">
    <option value="-1"${matchedPresetIdx < 0 ? ' selected' : ''}>${en ? 'Custom Tuning' : '自定义调弦'}</option>
    ${presets.map((pr, idx) => `<option value="${idx}"${idx === matchedPresetIdx ? ' selected' : ''}>${uEsc(pr.name)} · ${pr.tuning.map(uPitch).reverse().join(' ')}</option>`).join('')}
   </select>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Per-String Tuning (1st High → 6th Low)' : '六弦独立调音（1 弦高音 → 6 弦低音）'}</span>
   <div id="gtpStringRows" style="display:flex;flex-direction:column;gap:4px"></div>
  </div>
  <div class="gtp-modal-sec">
   <div class="gtp-capo-head-row">
    <span class="gtp-modal-label">${en ? 'Capo (Initial Position):' : '变调夹（初始把位）：'} <strong id="gtpCapoLabel" class="gold">${uEsc(fmtCapoLabel(draftCapos, { en, showNone: true }))}</strong></span>
   </div>
   <div class="gtp-seg" id="gtpTuneCapoTabs" role="tablist">
    <button type="button" role="tab" data-capo-mode="uniform" aria-selected="${capoMode === 'uniform'}" class="${capoMode === 'uniform' ? 'on' : ''}">${en ? 'Full Capo (All 6)' : '整夹 (全弦)'}</button>
    <button type="button" role="tab" data-capo-mode="spider" aria-selected="${capoMode === 'spider'}" class="${capoMode === 'spider' ? 'on' : ''}">${en ? 'Spider / Partial Capo' : '蜘蛛夹 / 部分夹'}</button>
   </div>
   <div id="gtpTuneUniformPane"${capoMode !== 'uniform' ? ' hidden' : ''}>
    <div class="gtp-row">
     <button type="button" class="gtp-pill" id="gtpCapoDec">−</button>
     <input type="range" id="gtpCapoRange" min="0" max="14" value="${initUniformFret}" style="flex:1"/>
     <button type="button" class="gtp-pill" id="gtpCapoInc">+</button>
     <span class="gtp-capo-val mono" id="gtpCapoUniformVal">${initUniformFret ? (en ? 'Fret ' + initUniformFret : initUniformFret + ' 品') : (en ? 'Off' : '无')}</span>
    </div>
   </div>
   <div id="gtpTuneSpiderPane"${capoMode !== 'spider' ? ' hidden' : ''}>
    ${renderSpiderCapoMarkup('gtpTune', en)}
   </div>
   <label class="gtp-capo-keep" style="margin-top:4px"><input type="checkbox" id="gtpTuneAbsFrets"${host.getView()?.absoluteFrets ? ' checked' : ''}/> <span>${en ? 'Display physical (absolute) fret numbers on TAB' : '六线谱显示真实指板绝对品数（蜘蛛夹推荐）'}</span></label>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Track Name & Color' : '轨道名称与标识色'}</span>
   <div class="gtp-row">
    <input type="text" id="gtpTrackName" class="gtp-input" maxlength="32" value="${uEsc(draftName)}" style="flex:1" aria-label="${en ? 'Track Name' : '轨道名称'}"/>
    <div class="gtp-swatches" id="gtpTrackSwatches">
     ${colors.map(col => `<button type="button" class="gtp-swatch${col === draftColor ? ' on' : ''}" data-color="${col}" style="background:${col}" title="${col}" aria-label="${en ? 'Track color ' + col : '轨道颜色 ' + col}"></button>`).join('')}
    </div>
   </div>
  </div>
 </div>`;

 host.dialog(en ? 'Tuning, Capo & Track' : '调弦、变调夹与轨道', html, en ? 'Apply' : '保存设置', () => {
  draftName = (document.getElementById('gtpTrackName')?.value || '').trim() || '钢弦木吉他';
  const uniform = checkUniformCapo(draftCapos);
  host.change(() => {
   p.tuning = [...draftTuning];
   if(uniform){
    p.capo = draftCapos[0];
    delete p.capos;
   }else{
    p.capo = 0;
    p.capos = [...draftCapos];
   }
   if(tr && tr !== p){
    tr.tuning = [...draftTuning];
    if(uniform){
     tr.capo = draftCapos[0];
     delete tr.capos;
    }else{
     tr.capo = 0;
     tr.capos = [...draftCapos];
    }
    tr.name = draftName;
    tr.color = draftColor;
   }
   syncProjectTracks(p);
  }, false);
  const insBtn = document.getElementById('insert');
  if(insBtn) insBtn.disabled = p.tuning.join() !== STD_TUNING.join();
  if(typeof paintNeck === 'function') paintNeck();
  const cLbl = fmtCapoLabel(draftCapos, { en, compact: true });
  host.notify((en ? 'Tuning: ' : '调弦：') + draftTuning.map(uPitch).reverse().join(' ') + (cLbl ? ' · ' + cLbl : ''));
 });

 const rowsEl = document.getElementById('gtpStringRows');
 const presetEl = document.getElementById('gtpTunePreset');
 const capoRange = document.getElementById('gtpCapoRange');
 const capoLabel = document.getElementById('gtpCapoLabel');
 const capoUniformVal = document.getElementById('gtpCapoUniformVal');
 const tabsEl = document.getElementById('gtpTuneCapoTabs');
 const uniformPane = document.getElementById('gtpTuneUniformPane');
 const spiderPane = document.getElementById('gtpTuneSpiderPane');
 const swatchesEl = document.getElementById('gtpTrackSwatches');
 if(!rowsEl) return;

 const spiderEditor = bindSpiderCapoEditor('gtpTune', {
  en,
  getTuning: () => draftTuning,
  getCapos: () => draftCapos,
  setCapos: next => {
   draftCapos = normCapos(next).map(v => uClamp(v, 0, 14));
   lastSpiderCapos = [...draftCapos];
   syncCapoReadout();
  },
  onAudition: s => auditionPreviewPitch(host, p, s, draftTuning, draftCapos),
 });

 function renderStringRows(){
  rowsEl.innerHTML = draftTuning.map((midi, s) => {
   const c = draftCapos[s] || 0;
   const eff = midi + c;
   return `<div class="gtp-tune-row" data-s="${s}">
    <span>${en ? 'S' + (s + 1) : (s + 1) + ' 弦'}</span>
    <span class="gtp-tune-note">${uNoteOct(midi)}${c ? ` <small style="opacity:.75">→ ${uNoteOct(eff)} (C${c})</small>` : ''}</span>
    <button type="button" class="gtp-pill" data-shift="-1" title="${en ? 'Semitone down' : '降半音'}">−</button>
    <button type="button" class="gtp-pill" data-shift="1" title="${en ? 'Semitone up' : '升半音'}">+</button>
    <button type="button" class="gtp-pill" data-try="${s}" title="${en ? 'Audition open string' : '试听此弦空弦音'}">${en ? 'Play' : '试听'}</button>
   </div>`;
  }).join('');
  const mIdx = presets.findIndex(pr => pr.tuning.join(',') === draftTuning.join(','));
  if(presetEl) presetEl.value = String(mIdx);
 }

 function syncCapoReadout(){
  if(capoLabel) capoLabel.textContent = fmtCapoLabel(draftCapos, { en, showNone: true });
  if(capoMode === 'uniform'){
   const u = draftCapos[0] || 0;
   if(capoRange) capoRange.value = String(u);
   if(capoUniformVal) capoUniformVal.textContent = u ? (en ? 'Fret ' + u : u + ' 品') : (en ? 'Off' : '无');
  }
  renderStringRows();
 }

 function setUniformFret(v){
  const u = uClamp(Math.round(v), 0, 14);
  draftCapos = Array(6).fill(u);
  syncCapoReadout();
 }

 function setMode(nextMode){
  if(nextMode === capoMode) return;
  if(capoMode === 'spider' && !checkUniformCapo(draftCapos)){
   lastSpiderCapos = [...draftCapos];
  }
  capoMode = nextMode;
  tabsEl?.querySelectorAll('[data-capo-mode]').forEach(btn => {
   const on = btn.dataset.capoMode === capoMode;
   btn.classList.toggle('on', on);
   btn.setAttribute('aria-selected', String(on));
  });
  if(uniformPane) uniformPane.hidden = capoMode !== 'uniform';
  if(spiderPane) spiderPane.hidden = capoMode !== 'spider';
  if(capoMode === 'uniform'){
   const u = checkUniformCapo(draftCapos) ? draftCapos[0] : (draftCapos.find(v => v > 0) || 0);
   setUniformFret(u);
  }else{
   if(lastSpiderCapos && !checkUniformCapo(lastSpiderCapos) && checkUniformCapo(draftCapos) && draftCapos[0] === (lastSpiderCapos.find(v => v > 0) || 0)){
    draftCapos = [...lastSpiderCapos];
   }
   spiderEditor.setSpiderFret(draftCapos.find(v => v > 0) || 2);
   spiderEditor.sync();
   syncCapoReadout();
  }
 }

 tabsEl?.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-capo-mode]');
  if(btn) setMode(btn.dataset.capoMode);
 });

 rowsEl.addEventListener('click', ev => {
  const row = ev.target.closest('[data-s]');
  if(!row) return;
  const s = Number(row.dataset.s);
  const shiftBtn = ev.target.closest('[data-shift]');
  if(shiftBtn){
   draftTuning[s] = uClamp(draftTuning[s] + Number(shiftBtn.dataset.shift), 24, 88);
   renderStringRows();
   spiderEditor.sync();
   auditionPreviewPitch(host, p, s, draftTuning, draftCapos);
   return;
  }
  if(ev.target.closest('[data-try]')){
   auditionPreviewPitch(host, p, s, draftTuning, draftCapos);
  }
 });

 presetEl?.addEventListener('change', () => {
  const idx = Number(presetEl.value);
  if(idx >= 0 && presets[idx]){
   draftTuning = [...presets[idx].tuning];
   renderStringRows();
   spiderEditor.sync();
  }
 });

 capoRange?.addEventListener('input', () => setUniformFret(Number(capoRange.value)));
 document.getElementById('gtpCapoDec')?.addEventListener('click', () => setUniformFret((draftCapos[0] || 0) - 1));
 document.getElementById('gtpCapoInc')?.addEventListener('click', () => setUniformFret((draftCapos[0] || 0) + 1));

 swatchesEl?.addEventListener('click', ev => {
  const sw = ev.target.closest('[data-color]');
  if(!sw) return;
  draftColor = sw.dataset.color;
  swatchesEl.querySelectorAll('.gtp-swatch').forEach(el => el.classList.toggle('on', el === sw));
 });
 document.getElementById('gtpTuneAbsFrets')?.addEventListener('change', ev => {
  host.setView({ absoluteFrets: !!ev.target.checked });
 });

 renderStringRows();
}

function auditionPreviewPitch(host, p, s, tuning, capos){
 // Temporarily swap tuning/capo/bar.capo during synchronous audition scheduling
 const arr = normCapos(capos);
 const cur = host.getPos();
 const curBar = p?.bars?.[cur?.i];
 const savedT = p.tuning, savedC = p.capo, savedCs = p.capos;
 const hadBarCapo = !!(curBar && Object.prototype.hasOwnProperty.call(curBar, 'capo'));
 const savedBarCapo = curBar?.capo;
 try{
  p.tuning = tuning;
  if(checkUniformCapo(arr)){
   p.capo = arr[0];
   delete p.capos;
  }else{
   p.capo = 0;
   p.capos = [...arr];
  }
  if(curBar) curBar.capo = getCapoSpec(arr);
  host.previewNote(s, 0);
 }finally{
  p.tuning = savedT;
  p.capo = savedC;
  if(savedCs !== undefined) p.capos = savedCs; else delete p.capos;
  if(curBar){
   if(hadBarCapo) curBar.capo = savedBarCapo; else delete curBar.capo;
  }
 }
}

// ---- 6.4 Mid-Song Bar Capo & Spider Capo Change Dialog ----
function openBarCapoDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const tr = getActiveTrack(p) || p;
 if(tr.kind === 'percussion'){
  host.notify(en ? 'Switch to a guitar track to set mid-song capo.' : '当前为琴箱打击轨，请切换到吉他轨再设置中途换夹');
  return;
 }
 const bars = tr.bars || p.bars || [];
 const barIdx = uClamp(cur.i || 0, 0, Math.max(0, bars.length - 1));
 const b = bars[barIdx];
 if(!b) return;
 const curTick = uClamp(Math.round(cur.x || 0), 0, Math.max(0, (b.len || 3840) - 1));
 const beatUnit = 3840 / (b.d || 4);
 const fmtBeatPos = tx => {
  const bv = Math.round(((tx / beatUnit) + 1) * 100) / 100;
  return en ? `Beat ${bv}` : `第 ${bv} 拍`;
 };
 const tuning = [...(tr.tuning || p.tuning || STD_TUNING)];

 let scope = (curTick > 0 && (b.capoChanges?.some(([tx]) => tx === curTick) || b.capo == null)) ? 'beat' : 'bar';

 function getInherited(forScope = scope){
  if(forScope === 'beat' && curTick > 0){
   return getEffectiveCapoAt(tr, barIdx, Math.max(0, curTick - 1));
  }
  if(barIdx === 0) return getBaseCapos(tr);
  const prevLen = Math.max(1, bars[barIdx - 1]?.len || 3840);
  return getEffectiveCapoAt(tr, barIdx - 1, prevLen - 1);
 }

 function getExplicitAtScope(forScope = scope){
  if(forScope === 'beat' && curTick > 0){
   const hit = (b.capoChanges || []).find(([tx]) => tx === curTick);
   return hit ? normCapos(hit[1]).map(v => uClamp(v, 0, 14)) : null;
  }
  return b.capo != null ? normCapos(b.capo).map(v => uClamp(v, 0, 14)) : null;
 }

 const initInherited = getInherited(scope);
 const initExplicit = getExplicitAtScope(scope);
 const initHasExplicit = initExplicit != null;

 let mode = !initHasExplicit ? 'inherit' : (checkUniformCapo(initExplicit) ? 'uniform' : 'spider');
 let uniformFret = initHasExplicit && checkUniformCapo(initExplicit)
  ? initExplicit[0]
  : uClamp(initInherited.find(v => v > 0) || 0, 0, 14);
 let spiderCapos = initHasExplicit && !checkUniformCapo(initExplicit)
  ? [...initExplicit]
  : initInherited.map(v => uClamp(v, 0, 14));

 function findSegmentEnd(){
  let end = barIdx;
  for(let bi = barIdx + 1; bi < bars.length; bi++){
   if(bars[bi]?.capo != null) break;
   end = bi;
  }
  return end;
 }

 const title = en ? `Mid-Song Capo · Bar ${barIdx + 1}` : `中途换变调夹 · 第 ${barIdx + 1} 小节`;

 const html = `<div class="gtp-modal gtp-capo-modal" id="gtpBarCapoModal">
  <div class="gtp-capo-context" id="gtpBarCapoContext"></div>
  ${curTick > 0 ? `<div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Change Position' : '生效位置'}</span>
   <div class="gtp-seg" id="gtpBarCapoScope" role="tablist">
    <button type="button" role="tab" data-capo-scope="bar" aria-selected="${scope === 'bar'}" class="${scope === 'bar' ? 'on' : ''}">${en ? `Bar ${barIdx + 1} Start` : `第 ${barIdx + 1} 小节开头`}</button>
    <button type="button" role="tab" data-capo-scope="beat" aria-selected="${scope === 'beat'}" class="${scope === 'beat' ? 'on' : ''}">${en ? `Current ${fmtBeatPos(curTick)} (Mid-Bar)` : `当前拍点（${fmtBeatPos(curTick)} · 节中换夹）`}</button>
   </div>
  </div>` : ''}
  <div class="gtp-modal-sec">
   <div class="gtp-seg" id="gtpBarCapoTabs" role="tablist">
    <button type="button" role="tab" data-bar-mode="inherit" aria-selected="${mode === 'inherit'}" class="${mode === 'inherit' ? 'on' : ''}">${en ? 'Inherit Previous' : '沿用前位'}</button>
    <button type="button" role="tab" data-bar-mode="uniform" aria-selected="${mode === 'uniform'}" class="${mode === 'uniform' ? 'on' : ''}">${en ? 'Full / Capo Off' : '整夹 / 撤夹'}</button>
    <button type="button" role="tab" data-bar-mode="spider" aria-selected="${mode === 'spider'}" class="${mode === 'spider' ? 'on' : ''}">${en ? 'Spider / Partial' : '蜘蛛 / 部分夹'}</button>
   </div>
  </div>
  <div class="gtp-modal-sec" id="gtpBarInheritPane"${mode !== 'inherit' ? ' hidden' : ''}>
   <div class="gtp-capo-note" id="gtpBarInheritText"></div>
  </div>
  <div class="gtp-modal-sec" id="gtpBarUniformPane"${mode !== 'uniform' ? ' hidden' : ''}>
   <div class="gtp-capo-head-row">
    <span class="gtp-modal-label">${en ? 'Capo Fret (0 = Capo Off):' : '整夹品位（0 品 = 撤夹）：'} <strong id="gtpBarUniLabel" class="gold"></strong></span>
    <button type="button" class="gtp-pill gtp-capo-clear" id="gtpBarCapoOffBtn">${en ? 'Capo Off' : '撤夹'}</button>
   </div>
   <div class="gtp-row">
    <button type="button" class="gtp-pill" id="gtpBarUniDec">−</button>
    <input type="range" id="gtpBarUniRange" min="0" max="14" value="${uniformFret}" style="flex:1"/>
    <button type="button" class="gtp-pill" id="gtpBarUniInc">+</button>
   </div>
   <div class="gtp-capo-preview-strip" id="gtpBarUniPitches"></div>
  </div>
  <div class="gtp-modal-sec" id="gtpBarSpiderPane"${mode !== 'spider' ? ' hidden' : ''}>
   ${renderSpiderCapoMarkup('gtpBar', en)}
  </div>
  <div class="gtp-modal-sec gtp-capo-keep-wrap">
   <label class="gtp-capo-keep" id="gtpCapoKeepRow"><input type="checkbox" id="gtpCapoKeepPitch"/> <span>${en ? 'Keep original sounding pitch (auto-convert frets in this segment)' : '保持原实音音高（自动换算本段已有品位）'}</span></label>
   <small class="gtp-capo-keep-hint" id="gtpBarKeepHint"></small>
   <label class="gtp-capo-keep" style="margin-top:2px"><input type="checkbox" id="gtpBarAbsFrets"${host.getView()?.absoluteFrets ? ' checked' : ''}/> <span>${en ? 'Display physical (absolute) fret numbers on TAB' : '六线谱显示真实指板绝对品数（蜘蛛夹推荐）'}</span></label>
  </div>
  <div class="gtp-modal-sec gtp-capo-list-sec">
   <div class="gtp-capo-list-head">
    <span class="gtp-modal-label">${en ? 'Active Mid-Song Capo Changes' : '当前轨道中途换夹列表'}</span>
    <span class="gtp-capo-count mono" id="gtpBarCapoCount">0</span>
   </div>
   <div class="gtp-capo-list" id="gtpBarCapoList"></div>
  </div>
 </div>`;

 host.dialog(title, html, en ? 'Apply' : '应用换夹', () => {
  const inheritedNow = getInherited(scope);
  const nextCapos = mode === 'inherit'
   ? [...inheritedNow]
   : mode === 'uniform'
    ? Array(6).fill(uniformFret)
    : [...spiderCapos];

  const isBeatScope = scope === 'beat' && curTick > 0;
  const keepPitch = !isBeatScope && !!document.getElementById('gtpCapoKeepPitch')?.checked;

  const applyCapoMutationOnBars = targetBars => {
   const tb = targetBars[barIdx];
   if(!tb) return;
   if(isBeatScope){
    const prevList = Array.isArray(tb.capoChanges) ? tb.capoChanges.filter(([tx]) => tx !== curTick) : [];
    if(mode !== 'inherit') prevList.push([curTick, getCapoSpec(nextCapos)]);
    prevList.sort((a, z) => a[0] - z[0]);
    if(prevList.length) tb.capoChanges = prevList;
    else delete tb.capoChanges;
   }else{
    if(mode === 'inherit') delete tb.capo;
    else tb.capo = getCapoSpec(nextCapos);
   }
  };

  const shiftPlan = [];
  if(keepPitch){
   const simTr = { capo: tr.capo, ...(Array.isArray(tr.capos) ? { capos: [...tr.capos] } : {}), bars: bars.map(bb => ({ len: bb.len, capo: bb.capo, capoChanges: Array.isArray(bb.capoChanges) ? bb.capoChanges.map(e => [e[0], Array.isArray(e[1]) ? [...e[1]] : e[1]]) : undefined })) };
   applyCapoMutationOnBars(simTr.bars);
   const startTick = isBeatScope ? curTick : 0;
   for(let bi = barIdx; bi < bars.length; bi++){
    const barObj = bars[bi];
    if(!barObj?.cols) continue;
    for(const [xKey, c] of Object.entries(barObj.cols)){
     const x = +xKey;
     if(bi === barIdx && x < startTick) continue;
     if(!c?.f) continue;
     const oldC = getEffectiveCapoAt(tr, bi, x);
     const newC = getEffectiveCapoAt(simTr, bi, x);
     for(let s = 0; s < 6; s++){
      const d = (oldC[s] || 0) - (newC[s] || 0);
      if(d === 0 || c.f[s] == null || c.fx?.[s]?.dead) continue;
      const nf = c.f[s] + d;
      if(nf < 0 || nf > 24){
       host.notify(en
        ? `Cannot keep pitch: Bar ${bi + 1} string ${s + 1} would become fret ${nf} (out of 0–24). Change aborted.`
        : `无法保持原实音：第 ${bi + 1} 小节 ${s + 1} 弦换算后为 ${nf} 品（超出 0–24 品），已取消换夹。`);
       return;
      }
      const fx = c.fx?.[s];
      if(fx?.pitch != null && fx.harmonicType === 2){
       const off = (fx.touch != null && fx.touch > c.f[s]) ? Math.round(fx.touch - c.f[s]) : 12;
       if(nf + off > 36){
        host.notify(en
         ? `Cannot keep pitch: Bar ${bi + 1} string ${s + 1} harmonic touch exceeds fret 36. Change aborted.`
         : `无法保持原实音：第 ${bi + 1} 小节 ${s + 1} 弦泛音触点超出 36 品，已取消换夹。`);
        return;
       }
      }
      if(fx?.grace && Number.isInteger(fx.grace.fret)){
       const ngf = fx.grace.fret + d;
       if(ngf < 0 || ngf > 36){
        host.notify(en
         ? `Cannot keep pitch: Bar ${bi + 1} string ${s + 1} grace fret would become ${ngf} (out of 0–36). Change aborted.`
         : `无法保持原实音：第 ${bi + 1} 小节 ${s + 1} 弦倚音品位换算后为 ${ngf} 品（超出 0–36 品），已取消换夹。`);
        return;
       }
      }
      shiftPlan.push({ bi, x, s, d });
     }
    }
   }
  }

  let shiftedCount = 0;
  host.change(() => {
   const harmSnap = typeof snapshotSettledHarmonics === 'function' ? snapshotSettledHarmonics(tr) : null;
   applyCapoMutationOnBars(bars);

   if(shiftPlan.length){
    const shiftedKeys = new Set();
    for(const item of shiftPlan){
     const c = bars[item.bi]?.cols?.[item.x];
     if(!c || c.f[item.s] == null) continue;
     const oldF = c.f[item.s];
     c.f[item.s] = oldF + item.d;
     const fx = c.fx?.[item.s];
     if(fx?.pitch != null && fx.harmonicType === 2 && fx.touch != null && fx.touch > oldF){
      fx.touch = c.f[item.s] + Math.round(fx.touch - oldF);
     }
     if(fx?.grace && Number.isInteger(fx.grace.fret)){
      fx.grace.fret = uClamp(fx.grace.fret + item.d, 0, 36);
     }
     shiftedKeys.add(`${item.bi}:${item.x}:${item.s}`);
     shiftedCount++;
    }
    for(const item of shiftPlan){
     const c = bars[item.bi]?.cols?.[item.x];
     const fx = c?.fx?.[item.s];
     if(fx?.slide && !fx.exit){
      const next = getNearby(p, { i: item.bi, x: item.x, s: item.s }, 1);
      if(next && !shiftedKeys.has(`${next.i}:${next.x}:${next.s}`)){
       fx.slide = next.f - c.f[item.s];
       if(fx.slide === 0) doDropLink(getNoteAt(p, item.bi, item.x, item.s), next);
      }
     }
     const prev = getNearby(p, { i: item.bi, x: item.x, s: item.s }, -1);
     if(prev && prev.fx.slide && !prev.fx.exit && !shiftedKeys.has(`${prev.i}:${prev.x}:${prev.s}`)){
      prev.fx.slide = c.f[item.s] - prev.f;
      if(prev.fx.slide === 0) doDropLink(prev, getNoteAt(p, item.bi, item.x, item.s));
     }
    }
   }
   if(!shiftPlan.length && harmSnap && harmSnap.size && typeof reconcileTrackHarmonics === 'function') reconcileTrackHarmonics(tr, harmSnap);
   syncProjectTracks(p);
  }, false);

  if(typeof paintNeck === 'function') paintNeck();
  host.redraw();

  if(isBeatScope){
   if(mode === 'inherit'){
    host.notify(en ? `Removed mid-bar capo change at Bar ${barIdx + 1} ${fmtBeatPos(curTick)}` : `已移除第 ${barIdx + 1} 小节 ${fmtBeatPos(curTick)} 换夹`);
   }else{
    const lbl = fmtCapoLabel(nextCapos, { en, compact: true, isMidChange: true });
    host.notify(en ? `Bar ${barIdx + 1} ${fmtBeatPos(curTick)}: ${lbl}` + (shiftedCount ? ` (${shiftedCount} notes converted)` : '') : `第 ${barIdx + 1} 小节 ${fmtBeatPos(curTick)}：${lbl}` + (shiftedCount ? `（换算 ${shiftedCount} 音）` : ''));
   }
   return;
  }
  if(mode === 'inherit'){
   host.notify(en
    ? `Bar ${barIdx + 1}: reverted to inherited capo` + (shiftedCount ? ` (${shiftedCount} notes converted)` : '')
    : `第 ${barIdx + 1} 小节已沿用前节变调夹` + (shiftedCount ? `（换算 ${shiftedCount} 音）` : ''));
  }else{
   const lbl = fmtCapoLabel(nextCapos, { en, compact: true, isMidChange: true });
   host.notify(en
    ? `Bar ${barIdx + 1}: ${lbl}` + (shiftedCount ? ` (${shiftedCount} notes converted)` : '')
    : `第 ${barIdx + 1} 小节：${lbl}` + (shiftedCount ? `（保持实音换算 ${shiftedCount} 音）` : ''));
  }
 });

 const modal = document.getElementById('gtpBarCapoModal');
 if(!modal) return;
 const ctxEl = document.getElementById('gtpBarCapoContext');
 const scopeEl = document.getElementById('gtpBarCapoScope');
 const tabsEl = document.getElementById('gtpBarCapoTabs');
 const inheritPane = document.getElementById('gtpBarInheritPane');
 const inheritText = document.getElementById('gtpBarInheritText');
 const uniformPane = document.getElementById('gtpBarUniformPane');
 const spiderPane = document.getElementById('gtpBarSpiderPane');
 const uniLabel = document.getElementById('gtpBarUniLabel');
 const uniRange = document.getElementById('gtpBarUniRange');
 const uniOffBtn = document.getElementById('gtpBarCapoOffBtn');
 const uniPitches = document.getElementById('gtpBarUniPitches');
 const keepRow = document.getElementById('gtpCapoKeepRow');
 const keepHint = document.getElementById('gtpBarKeepHint');
 const listEl = document.getElementById('gtpBarCapoList');
 const countEl = document.getElementById('gtpBarCapoCount');

 const spiderEditor = bindSpiderCapoEditor('gtpBar', {
  en,
  getTuning: () => tuning,
  getCapos: () => spiderCapos,
  setCapos: next => {
   spiderCapos = normCapos(next).map(v => uClamp(v, 0, 14));
  },
  onAudition: s => auditionPreviewPitch(host, p, s, tuning, spiderCapos),
 });

 function syncContextAndInherit(){
  const inh = getInherited(scope);
  const inhLbl = fmtCapoLabel(inh, { en, showNone: true });
  const expNow = getExplicitAtScope(scope);
  const curHas = expNow != null;
  const curLbl = curHas ? fmtCapoLabel(expNow, { en, compact: true, isMidChange: true }) : '';
  const whereLbl = scope === 'beat' && curTick > 0
   ? (en ? `Bar ${barIdx + 1} ${fmtBeatPos(curTick)}` : `第 ${barIdx + 1} 小节 ${fmtBeatPos(curTick)}`)
   : (en ? `Bar ${barIdx + 1}` : `第 ${barIdx + 1} 小节`);
  if(ctxEl){
   ctxEl.innerHTML = `<span class="gtp-capo-ctx-item"><span>${en ? 'Active before here:' : '当前生效：'}</span><strong class="mono">${uEsc(inhLbl)}</strong></span>`
    + (curHas ? `<span class="gtp-capo-ctx-badge mono">${en ? 'Set here: ' : '此处已设：'}${uEsc(curLbl)}</span>` : '');
  }
  if(inheritText){
   inheritText.textContent = en
    ? `Removes any explicit capo change at ${whereLbl} and inherits: ${inhLbl}.`
    : `移除 ${whereLbl} 的独立换夹标记，沿用前位把位：${inhLbl}。`;
  }
  if(keepRow) keepRow.hidden = scope === 'beat' && curTick > 0;
  const segEnd = findSegmentEnd();
  if(keepHint){
   keepHint.textContent = scope === 'beat' && curTick > 0
    ? (en
      ? `Mid-bar rolling capo takes effect from ${fmtBeatPos(curTick)} onward; existing relative frets remain intact and harmonics auto-sync.`
      : `节中滚夹从 ${fmtBeatPos(curTick)} 起生效，保留已有相对品位并自动同步泛音音高。`)
    : (en
      ? `Affects Bar ${barIdx + 1}${segEnd > barIdx ? '–' + (segEnd + 1) : ''} (until next capo change). Aborts safely if any fret leaves 0–36.`
      : `影响范围：第 ${barIdx + 1}${segEnd > barIdx ? '–' + (segEnd + 1) : ''} 小节（至下一处换夹前）；超出 0–36 品将自动中止。`);
  }
 }

 function syncUniform(){
  uniformFret = uClamp(Math.round(uniformFret), 0, 14);
  if(uniRange) uniRange.value = String(uniformFret);
  if(uniLabel){
   uniLabel.textContent = uniformFret === 0
    ? (en ? '0 · Capo Off' : '0 品 · 撤夹')
    : (en ? `Capo ${uniformFret}` : `Capo ${uniformFret}（${uniformFret} 品）`);
  }
  if(uniOffBtn) uniOffBtn.disabled = uniformFret === 0;
  if(uniPitches){
   uniPitches.innerHTML = [5, 4, 3, 2, 1, 0].map(s =>
    `<button type="button" class="gtp-capo-pitch-chip mono" data-uni-try="${s}" title="${en ? 'Audition open string' : '试听空弦音'}"><small>${s + 1}</small>${uNoteOct(tuning[s] + uniformFret)}</button>`
   ).join('');
  }
 }

 function renderActiveList(){
  if(!listEl) return;
  const changes = [];
  for(let bi = 0; bi < bars.length; bi++){
   if(bars[bi]?.capo != null) changes.push({ bi, tick: -1, capos: normCapos(bars[bi].capo) });
   if(Array.isArray(bars[bi]?.capoChanges)){
    for(const [tx, cs] of bars[bi].capoChanges){
     changes.push({ bi, tick: tx, capos: normCapos(cs) });
    }
   }
  }
  if(countEl) countEl.textContent = String(changes.length);
  if(!changes.length){
   listEl.innerHTML = `<div class="gtp-capo-empty">${en ? 'No mid-song capo changes on this track.' : '当前轨道尚无中途换夹标记'}</div>`;
   return;
  }
  listEl.innerHTML = changes.map(({ bi, tick, capos }) => {
   const lbl = fmtCapoLabel(capos, { en, compact: true, isMidChange: true });
   const isCur = bi === barIdx && (tick < 0 ? curTick === 0 : tick === curTick);
   const barObj = bars[bi];
   const bUnit = 3840 / (barObj?.d || 4);
   const beatTag = tick >= 0 ? (en ? ` · B${Math.round(((tick / bUnit) + 1) * 100) / 100}` : ` · ${Math.round(((tick / bUnit) + 1) * 100) / 100}拍`) : '';
   return `<div class="gtp-capo-item${isCur ? ' current' : ''}">
    <span class="gtp-capo-item-bar mono">${en ? 'Bar ' + (bi + 1) : '第 ' + (bi + 1) + ' 小节'}${beatTag}</span>
    <span class="gtp-capo-item-lbl mono">${uEsc(lbl)}</span>
    ${isCur ? `<span class="gtp-capo-item-tag">${en ? 'Here' : '当前'}</span>` : ''}
    <div class="gtp-capo-item-act">
     <button type="button" class="gtp-pill" data-jump-bar="${bi}" data-jump-tick="${tick >= 0 ? tick : 0}">${en ? 'Jump' : '跳转'}</button>
     <button type="button" class="gtp-pill gtp-capo-del" data-del-bar="${bi}" data-del-tick="${tick}">${en ? 'Remove' : '移除'}</button>
    </div>
   </div>`;
  }).join('');
 }

 function setBarMode(nextMode){
  mode = nextMode;
  tabsEl?.querySelectorAll('[data-bar-mode]').forEach(btn => {
   const on = btn.dataset.barMode === mode;
   btn.classList.toggle('on', on);
   btn.setAttribute('aria-selected', String(on));
  });
  if(inheritPane) inheritPane.hidden = mode !== 'inherit';
  if(uniformPane) uniformPane.hidden = mode !== 'uniform';
  if(spiderPane) spiderPane.hidden = mode !== 'spider';
  if(mode === 'uniform') syncUniform();
  if(mode === 'spider') spiderEditor.sync();
 }

 scopeEl?.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-capo-scope]');
  if(!btn) return;
  scope = btn.dataset.capoScope === 'beat' ? 'beat' : 'bar';
  scopeEl.querySelectorAll('[data-capo-scope]').forEach(el => {
   const on = el.dataset.capoScope === scope;
   el.classList.toggle('on', on);
   el.setAttribute('aria-selected', String(on));
  });
  const exp = getExplicitAtScope(scope);
  const inh = getInherited(scope);
  if(exp){
   if(checkUniformCapo(exp)){ uniformFret = exp[0]; setBarMode('uniform'); }
   else{ spiderCapos = [...exp]; setBarMode('spider'); }
  }else{
   uniformFret = uClamp(inh.find(v => v > 0) || 0, 0, 14);
   spiderCapos = inh.map(v => uClamp(v, 0, 14));
   setBarMode('inherit');
  }
  syncContextAndInherit();
 });

 tabsEl?.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-bar-mode]');
  if(btn) setBarMode(btn.dataset.barMode);
 });

 uniRange?.addEventListener('input', () => { uniformFret = Number(uniRange.value); syncUniform(); });
 document.getElementById('gtpBarUniDec')?.addEventListener('click', () => { uniformFret = uClamp(uniformFret - 1, 0, 14); syncUniform(); });
 document.getElementById('gtpBarUniInc')?.addEventListener('click', () => { uniformFret = uClamp(uniformFret + 1, 0, 14); syncUniform(); });
 uniOffBtn?.addEventListener('click', () => { uniformFret = 0; syncUniform(); });
 uniPitches?.addEventListener('click', ev => {
  const chip = ev.target.closest('[data-uni-try]');
  if(chip) auditionPreviewPitch(host, p, Number(chip.dataset.uniTry), tuning, Array(6).fill(uniformFret));
 });
 document.getElementById('gtpBarAbsFrets')?.addEventListener('change', ev => {
  host.setView({ absoluteFrets: !!ev.target.checked });
 });

 listEl?.addEventListener('click', ev => {
  const jumpBtn = ev.target.closest('[data-jump-bar]');
  if(jumpBtn){
   const targetBi = Number(jumpBtn.dataset.jumpBar);
   const targetTick = Number(jumpBtn.dataset.jumpTick) || 0;
   document.getElementById('popup')?.close();
   host.selectCell(targetBi, targetTick, cur.s);
   if(typeof paintNeck === 'function') paintNeck();
   return;
  }
  const delBtn = ev.target.closest('[data-del-bar]');
  if(delBtn){
   const targetBi = Number(delBtn.dataset.delBar);
   const targetTick = Number(delBtn.dataset.delTick);
   if(!bars[targetBi]) return;
   host.change(() => {
    const harmSnap = typeof snapshotSettledHarmonics === 'function' ? snapshotSettledHarmonics(tr) : null;
    if(targetTick >= 0){
     bars[targetBi].capoChanges = (bars[targetBi].capoChanges || []).filter(([tx]) => tx !== targetTick);
     if(!bars[targetBi].capoChanges.length) delete bars[targetBi].capoChanges;
    }else{
     delete bars[targetBi].capo;
    }
    if(harmSnap && harmSnap.size && typeof reconcileTrackHarmonics === 'function') reconcileTrackHarmonics(tr, harmSnap);
    syncProjectTracks(p);
   }, false);
   if(typeof paintNeck === 'function') paintNeck();
   if(targetBi === barIdx && ((targetTick < 0 && scope === 'bar') || (targetTick === curTick && scope === 'beat'))) setBarMode('inherit');
   syncContextAndInherit();
   renderActiveList();
   host.notify(en ? `Removed capo change on Bar ${targetBi + 1}` : `已移除第 ${targetBi + 1} 小节的换夹标记`);
  }
 });

 syncContextAndInherit();
 syncUniform();
 spiderEditor.sync();
 renderActiveList();
}

// ---- 6.4b Mid-Song Peg Detuning / Keith Banjo Tuners Dialog ----
function openPegDetuneDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const tr = getActiveTrack(p) || p;
 if(tr.kind === 'percussion'){
  host.notify(en ? 'Switch to a guitar track to configure peg detuning.' : '当前为琴箱打击轨，请切换到吉他轨再设置动态拧弦');
  return;
 }
 const bars = tr.bars || p.bars || [];
 const barIdx = uClamp(cur.i || 0, 0, Math.max(0, bars.length - 1));
 const b = bars[barIdx];
 if(!b) return;
 const tick = uClamp(Math.round(cur.x || 0), 0, Math.max(0, (b.len || 3840) - 1));
 const incomingExact = getEffectiveTuningAt(tr, barIdx, tick, { excludeAt: true, exact: true });
 const incoming = incomingExact.map(v => Math.round(v));
 const existingList = Array.isArray(b.tuningChanges) ? b.tuningChanges.filter(e => e[0] === tick) : [];
 const initEntry = existingList.find(e => e[1] === cur.s) || existingList[0] || null;

 let selS = initEntry ? initEntry[1] : uClamp(cur.s ?? 5, 0, 5);
 let targetMidi = initEntry ? initEntry[2] : uClamp(incoming[selS] - 2, 15, 95);
 let rampTicks = initEntry ? (initEntry[3] || 0) : 960;

 const presets = [
  { id: 's6_d', zh: '6弦 E2↘D2', en: 'S6 E2↘D2', s: 5, midi: 38, ramp: 960 },
  { id: 's6_e', zh: '6弦 D2↗E2', en: 'S6 D2↗E2', s: 5, midi: 40, ramp: 960 },
  { id: 's5_g', zh: '5弦 A2↘G2', en: 'S5 A2↘G2', s: 4, midi: 43, ramp: 960 },
  { id: 's2_a', zh: '2弦 B3↘A3', en: 'S2 B3↘A3', s: 1, midi: 57, ramp: 480 },
  { id: 's1_d', zh: '1弦 E4↘D4', en: 'S1 E4↘D4', s: 0, midi: 62, ramp: 480 },
 ];
 const speedPresets = [
  { ticks: 0,    zh: '瞬时 0',     en: 'Instant 0' },
  { ticks: 240,  zh: '十六分 240', en: '16th (240)' },
  { ticks: 480,  zh: '八分 480',   en: '8th (480)' },
  { ticks: 960,  zh: '四分 960',   en: 'Quarter (960)' },
  { ticks: 1920, zh: '二分 1920',  en: 'Half (1920)' },
 ];

 const beatNo = (tick / 960 + 1).toFixed(2).replace(/\.00$/, '');
 const title = en ? `Peg Detuning · Bar ${barIdx + 1} Beat ${beatNo}` : `曲中动态拧弦 · 第 ${barIdx + 1} 小节 第 ${beatNo} 拍`;

 const html = `<div class="gtp-modal gtp-capo-modal" id="gtpPegDetuneModal">
  <div class="gtp-capo-context" id="gtpPegContext">
   <span class="gtp-capo-ctx-item"><span>${en ? 'Incoming tuning:' : '当前生效调弦：'}</span><strong class="mono">${incoming.map(uNoteOct).reverse().join(' ')}</strong></span>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Quick Keith-Tuner Presets' : '常用指弹拧弦预设'}</span>
   <div class="gtp-pills" id="gtpPegPresets">
    ${presets.map(pr => `<button type="button" class="gtp-pill" data-peg-preset="${pr.id}">${uEsc(en ? pr.en : pr.zh)}</button>`).join('')}
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Target String (6th Low → 1st High)' : '选择拧动琴弦（6 弦低音 → 1 弦高音）'}</span>
   <div class="gtp-pills" id="gtpPegStrings">
    ${[5, 4, 3, 2, 1, 0].map(s => `<button type="button" class="gtp-pill${s === selS ? ' on' : ''}" data-peg-s="${s}">${en ? 'S' + (s + 1) : (s + 1) + ' 弦'} ${uNoteOct(incoming[s])}</button>`).join('')}
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Target Open Pitch' : '目标空弦音高'}</span>
   <div class="gtp-row">
    <button type="button" class="gtp-pill" id="gtpPegDec">−</button>
    <strong class="gtp-tune-note mono" id="gtpPegPitchReadout" style="min-width:140px"></strong>
    <button type="button" class="gtp-pill" id="gtpPegInc">+</button>
    <button type="button" class="gtp-pill" id="gtpPegAudition">${en ? 'Audition Glide' : '试听拧弦滑音'}</button>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Glide Speed (0 = Instant Retune, > 0 = Continuous Peg Glissando)' : '拧弦滑变时长（0 = 瞬时换调，> 0 = 延音中连续滑变）'}</span>
   <div class="gtp-pills" id="gtpPegSpeeds">
    ${speedPresets.map(sp => `<button type="button" class="gtp-pill${sp.ticks === rampTicks ? ' on' : ''}" data-peg-ramp="${sp.ticks}">${uEsc(en ? sp.en : sp.zh)}</button>`).join('')}
   </div>
   <div class="gtp-row">
    <label class="gtp-modal-label" for="gtpPegRampInput">${en ? 'Custom ticks:' : '自定义 ticks：'}</label>
    <input type="number" id="gtpPegRampInput" class="gtp-input" min="0" max="15360" step="60" value="${rampTicks}" style="width:110px"/>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <label class="gtp-capo-keep"><input type="checkbox" id="gtpPegSyncHarm" checked/> <span>${en ? 'Sync downstream harmonic sounding pitches on this string' : '同步更新该弦后续泛音实音音高'}</span></label>
  </div>
  <div class="gtp-modal-sec gtp-capo-list-sec">
   <div class="gtp-capo-list-head">
    <span class="gtp-modal-label">${en ? 'Active Mid-Song Peg Changes' : '当前轨道动态拧弦列表'}</span>
    <span class="gtp-capo-count mono" id="gtpPegCount">0</span>
   </div>
   <div class="gtp-capo-list" id="gtpPegList"></div>
  </div>
 </div>`;

 host.dialog(title, html, en ? 'Apply Peg Change' : '应用拧弦', () => {
  const syncHarm = !!document.getElementById('gtpPegSyncHarm')?.checked;
  const finalRamp = uClamp(Math.round(Number(document.getElementById('gtpPegRampInput')?.value ?? rampTicks) || 0), 0, 15360);
  const curList = Array.isArray(b.tuningChanges) ? b.tuningChanges : [];
  const isReplace = curList.some(e => e[0] === tick && e[1] === selS);
  if(!isReplace && curList.length >= 64){
   host.notify(en ? 'Max 64 peg detune changes per bar reached.' : '本小节动态拧弦已达上限（64 条），请先移除旧标记。');
   return;
  }

  host.change(() => {
   const harmSnap = syncHarm && typeof snapshotSettledHarmonics === 'function'
    ? snapshotSettledHarmonics(tr, [selS])
    : null;
   b.tuningChanges = (b.tuningChanges || []).filter(e => !(e[0] === tick && e[1] === selS));
   b.tuningChanges.push([tick, selS, targetMidi, finalRamp]);
   b.tuningChanges.sort((a, z) => (a[0] - z[0]) || (a[1] - z[1]));
   if(harmSnap && typeof reconcileSettledHarmonics === 'function'){
    reconcileSettledHarmonics(tr, harmSnap);
   }
   syncProjectTracks(p);
  }, false);
  if(typeof paintNeck === 'function') paintNeck();
  host.redraw();
  const lbl = typeof formatTuningChangeLabel === 'function'
   ? formatTuningChangeLabel([tick, selS, targetMidi, finalRamp], incoming[selS])
   : `${selS + 1}→${uNoteOct(targetMidi)}`;
  host.notify(en ? `Peg detune set: ${lbl}` : `已设置动态拧弦：${lbl}`);
 });

 const modal = document.getElementById('gtpPegDetuneModal');
 if(!modal) return;
 const readoutEl = document.getElementById('gtpPegPitchReadout');
 const rampInput = document.getElementById('gtpPegRampInput');
 const listEl = document.getElementById('gtpPegList');
 const countEl = document.getElementById('gtpPegCount');

 function syncPegUI(){
  const fromM = incoming[selS];
  const d = targetMidi - fromM;
  const dStr = d === 0 ? '±0' : (d > 0 ? `+${d}` : String(d));
  if(readoutEl) readoutEl.textContent = `${uNoteOct(fromM)} → ${uNoteOct(targetMidi)} (${dStr})`;
  if(rampInput && document.activeElement !== rampInput) rampInput.value = String(rampTicks);
  modal.querySelectorAll('[data-peg-s]').forEach(btn => btn.classList.toggle('on', Number(btn.dataset.pegS) === selS));
  modal.querySelectorAll('[data-peg-ramp]').forEach(btn => btn.classList.toggle('on', Number(btn.dataset.pegRamp) === rampTicks));
 }

 function renderPegList(){
  if(!listEl) return;
  const rows = [];
  for(let bi = 0; bi < bars.length; bi++){
   const list = bars[bi]?.tuningChanges || [];
   for(let ei = 0; ei < list.length; ei++){
    rows.push({ bi, ei, entry: list[ei] });
   }
  }
  if(countEl) countEl.textContent = String(rows.length);
  if(!rows.length){
   listEl.innerHTML = `<div class="gtp-capo-empty">${en ? 'No mid-song peg detuning events on this track.' : '当前轨道尚无动态拧弦标记'}</div>`;
   return;
  }
  listEl.innerHTML = rows.map(({ bi, entry }) => {
   const [tx, s, tmVal, rT] = entry;
   const prevM = getEffectiveTuningAt(tr, bi, tx, { excludeAt: true })[s];
   const lbl = typeof formatTuningChangeLabel === 'function' ? formatTuningChangeLabel(entry, prevM) : `S${s + 1}→${uNoteOct(tmVal)}`;
   return `<div class="gtp-capo-item${bi === barIdx && tx === tick ? ' current' : ''}">
    <span class="gtp-capo-item-bar mono">${en ? `Bar ${bi + 1} @${tx}` : `第 ${bi + 1} 节 @${tx}`}</span>
    <span class="gtp-capo-item-lbl mono">${uEsc(lbl)}${rT > 0 ? ` (${rT}t)` : ''}</span>
    <div class="gtp-capo-item-act">
     <button type="button" class="gtp-pill" data-peg-jump="${bi}:${tx}:${s}">${en ? 'Jump' : '跳转'}</button>
     <button type="button" class="gtp-pill gtp-capo-del" data-peg-del="${bi}:${tx}:${s}">${en ? 'Remove' : '移除'}</button>
    </div>
   </div>`;
  }).join('');
 }

 modal.addEventListener('click', ev => {
  const preBtn = ev.target.closest('[data-peg-preset]');
  if(preBtn){
   const pr = presets.find(x => x.id === preBtn.dataset.pegPreset);
   if(pr){ selS = pr.s; targetMidi = pr.midi; rampTicks = pr.ramp; syncPegUI(); }
   return;
  }
  const sBtn = ev.target.closest('[data-peg-s]');
  if(sBtn){
   selS = Number(sBtn.dataset.pegS);
   const match = (b.tuningChanges || []).find(e => e[0] === tick && e[1] === selS);
   targetMidi = match ? match[2] : uClamp(incoming[selS] - 2, 15, 95);
   rampTicks = match ? (match[3] || 0) : 960;
   if(rampInput) rampInput.value = String(rampTicks);
   syncPegUI();
   return;
  }
  const rBtn = ev.target.closest('[data-peg-ramp]');
  if(rBtn){
   rampTicks = Number(rBtn.dataset.pegRamp);
   syncPegUI();
   return;
  }
  if(ev.target.closest('#gtpPegDec')){
   targetMidi = uClamp(targetMidi - 1, 15, 95); syncPegUI(); return;
  }
  if(ev.target.closest('#gtpPegInc')){
   targetMidi = uClamp(targetMidi + 1, 15, 95); syncPegUI(); return;
  }
  if(ev.target.closest('#gtpPegAudition')){
   const demoCol = makeColumn('pick', 84);
   demoCol.f[selS] = 0;
   demoCol.fx = { [selS]: { len: Math.max(960, rampTicks + 480) } };
   demoCol._pegPreview = { tuning: [...incomingExact], s: selS, targetMidi, rampTicks };
   host.audition(demoCol, false);
   return;
  }
  const jBtn = ev.target.closest('[data-peg-jump]');
  if(jBtn){
   const [bi, tx, s] = jBtn.dataset.pegJump.split(':').map(Number);
   document.getElementById('popup')?.close();
   host.selectCell(bi, tx, s);
   if(typeof paintNeck === 'function') paintNeck();
   return;
  }
  const dBtn = ev.target.closest('[data-peg-del]');
  if(dBtn){
   const [bi, tx, s] = dBtn.dataset.pegDel.split(':').map(Number);
   if(!bars[bi]?.tuningChanges) return;
   const syncHarm = !!document.getElementById('gtpPegSyncHarm')?.checked;
   host.change(() => {
    const harmSnap = syncHarm && typeof snapshotSettledHarmonics === 'function'
     ? snapshotSettledHarmonics(tr, [s])
     : null;
    bars[bi].tuningChanges = bars[bi].tuningChanges.filter(e => !(e[0] === tx && e[1] === s));
    if(!bars[bi].tuningChanges.length) delete bars[bi].tuningChanges;
    if(harmSnap && typeof reconcileSettledHarmonics === 'function'){
     reconcileSettledHarmonics(tr, harmSnap);
    }
    syncProjectTracks(p);
   }, false);
   if(typeof paintNeck === 'function') paintNeck();
   renderPegList();
  }
 });

 rampInput?.addEventListener('input', () => {
  rampTicks = uClamp(Math.round(Number(rampInput.value) || 0), 0, 15360);
  modal.querySelectorAll('[data-peg-ramp]').forEach(btn => btn.classList.toggle('on', Number(btn.dataset.pegRamp) === rampTicks));
 });

 syncPegUI();
 renderPegList();
}

// ---- 6.3 Section, Repeat, Ending & Bar Tempo Dialog ----
function openSectionDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const b = p.bars[cur.i];
 const curTick = uClamp(Math.round(cur.x || 0), 0, Math.max(0, (b.len || 3840) - 1));
 const beatUnit = 3840 / (b.d || 4);
 const fmtBeat = tx => Math.round(((tx / beatUnit) + 1) * 100) / 100;
 const barTempo0 = b.tempo?.find(([t]) => Math.round(t) === 0)?.[1] ?? null;
 const beatTempo = curTick > 0 ? (b.tempo?.find(([t]) => Math.round(t) === curTick)?.[1] ?? null) : null;
 let midTemposDraft = (b.tempo || [])
  .filter(([t]) => Math.round(t) > 0 && Math.round(t) !== curTick)
  .map(([t, v]) => [Math.round(t), Number(v)]);
 const quickSections = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Solo', 'Outro'];
 const quickEndings = ['', '1', '2', '1,2'];

 const renderMidTempoChips = () => {
  if(!midTemposDraft.length) return '';
  return `<div class="gtp-pills" id="gtpMidTempoList" style="margin-top:4px">${midTemposDraft.map(([tx, tv]) =>
   `<button type="button" class="gtp-pill on" data-del-mid-tempo="${tx}" title="${en ? 'Click to remove' : '点击移除此节中变速'}">${en ? `Beat ${fmtBeat(tx)}` : `第 ${fmtBeat(tx)} 拍`}: ♩=${tv} ×</button>`
  ).join('')}</div>`;
 };

 const html = `<div class="gtp-modal" id="gtpSectionModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? `Section Marker (Bar ${cur.i + 1})` : `段落标记（第 ${cur.i + 1} 小节）`}</span>
   <input type="text" id="gtpSecName" class="gtp-input" maxlength="40" value="${uEsc(b.section || '')}" placeholder="${en ? 'e.g. Intro, A, Chorus…' : '如 Intro、A、Chorus…'}"/>
   <div class="gtp-pills">${quickSections.map(lbl => `<button type="button" class="gtp-pill${b.section === lbl ? ' on' : ''}" data-sec="${lbl}">${lbl}</button>`).join('')}<button type="button" class="gtp-pill" data-sec="">${en ? 'Clear' : '清除'}</button></div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Repeat Signs' : '反复记号'}</span>
   <div class="gtp-row">
    <label class="gtp-row"><input type="checkbox" id="gtpRepStart"${b.repeatStart ? ' checked' : ''}/> ${en ? 'Repeat Start (|:)' : '反复起点 (|:)'}</label>
    <label class="gtp-row" style="margin-left:10px">${en ? 'Repeat End Count (:|)' : '反复结束次数 (:|)'}
     <input type="number" id="gtpRepEnd" class="gtp-input" min="0" max="16" value="${b.repeatEnd || 0}" style="width:64px"/>
    </label>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Volta / Alternate Endings' : '反复跳房子'}</span>
   <div class="gtp-row">
    <div class="gtp-pills">${quickEndings.map(e => `<button type="button" class="gtp-pill${(b.ending || '') === e ? ' on' : ''}" data-end="${e}">${e || (en ? 'None' : '无')}</button>`).join('')}</div>
    <input type="text" id="gtpEnding" class="gtp-input" maxlength="12" value="${uEsc(b.ending || '')}" placeholder="${en ? 'e.g. 1,2' : '如 1,2'}" style="width:78px"/>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Tempo Markers (Bar Start & Mid-Bar)' : '速度标记（小节开头 / 节中变速）'}</span>
   <div class="gtp-row">
    <label class="gtp-row"><input type="checkbox" id="gtpTempoOn"${barTempo0 != null ? ' checked' : ''}/> ${en ? 'At bar start' : '在本小节开头改变速度'}</label>
    <input type="number" id="gtpTempoVal" class="gtp-input" min="20" max="400" step="any" value="${barTempo0 ?? p.base ?? p.bpm}" style="width:76px"${barTempo0 == null ? ' disabled' : ''}/>
    <small>BPM</small>
   </div>
   ${curTick > 0 ? `<div class="gtp-row">
    <label class="gtp-row"><input type="checkbox" id="gtpBeatTempoOn"${beatTempo != null ? ' checked' : ''}/> ${en ? `At current Beat ${fmtBeat(curTick)}` : `在当前拍点（第 ${fmtBeat(curTick)} 拍）变速`}</label>
    <input type="number" id="gtpBeatTempoVal" class="gtp-input" min="20" max="400" step="any" value="${beatTempo ?? barTempo0 ?? p.base ?? p.bpm}" style="width:76px"${beatTempo == null ? ' disabled' : ''}/>
    <small>BPM</small>
   </div>` : ''}
   <div id="gtpMidTempoWrap">${renderMidTempoChips()}</div>
  </div>
 </div>`;

 host.dialog(en ? `Section & Repeats · Bar ${cur.i + 1}` : `段落与反复 · 第 ${cur.i + 1} 小节`, html, en ? 'Save Markers' : '保存标记', () => {
  const secVal = (document.getElementById('gtpSecName')?.value || '').trim();
  const repStart = !!document.getElementById('gtpRepStart')?.checked;
  const repEnd = uClamp(Math.round(Number(document.getElementById('gtpRepEnd')?.value || 0)), 0, 16);
  const endingVal = (document.getElementById('gtpEnding')?.value || '').trim();
  const tempoOn = !!document.getElementById('gtpTempoOn')?.checked;
  const rawTempoVal = Number(document.getElementById('gtpTempoVal')?.value);
  const tempoVal = uClamp(Number.isFinite(rawTempoVal) && rawTempoVal > 0 ? rawTempoVal : (p.base || 86), 20, 400);
  const beatTempoOn = curTick > 0 && !!document.getElementById('gtpBeatTempoOn')?.checked;
  const rawBeatTempoVal = Number(document.getElementById('gtpBeatTempoVal')?.value);
  const beatTempoVal = uClamp(Number.isFinite(rawBeatTempoVal) && rawBeatTempoVal > 0 ? rawBeatTempoVal : (tempoVal || p.base || 86), 20, 400);

  host.change(() => {
   if(secVal) b.section = secVal; else delete b.section;
   if(repStart) b.repeatStart = true; else delete b.repeatStart;
   if(repEnd >= 2) b.repeatEnd = repEnd; else delete b.repeatEnd;
   if(endingVal) b.ending = endingVal; else delete b.ending;
   const nextTempo = [...midTemposDraft];
   if(tempoOn) nextTempo.push([0, tempoVal]);
   if(beatTempoOn) nextTempo.push([curTick, beatTempoVal]);
   nextTempo.sort((a, z) => a[0] - z[0]);
   b.tempo = nextTempo;
   syncProjectTracks(p);
  }, false);
  host.notify(en ? `Updated markers on Bar ${cur.i + 1}` : `已更新第 ${cur.i + 1} 小节结构标记`);
 });

 const modal = document.getElementById('gtpSectionModal');
 if(!modal) return;
 const secIn = document.getElementById('gtpSecName');
 const endIn = document.getElementById('gtpEnding');
 const tOn = document.getElementById('gtpTempoOn');
 const tVal = document.getElementById('gtpTempoVal');
 const btOn = document.getElementById('gtpBeatTempoOn');
 const btVal = document.getElementById('gtpBeatTempoVal');
 const midWrap = document.getElementById('gtpMidTempoWrap');

 modal.addEventListener('click', ev => {
  const sb = ev.target.closest('[data-sec]');
  if(sb && secIn){
   secIn.value = sb.dataset.sec;
   modal.querySelectorAll('[data-sec]').forEach(el => el.classList.toggle('on', el === sb && sb.dataset.sec !== ''));
  }
  const eb = ev.target.closest('[data-end]');
  if(eb && endIn){
   endIn.value = eb.dataset.end;
   modal.querySelectorAll('[data-end]').forEach(el => el.classList.toggle('on', el === eb));
  }
  const delMt = ev.target.closest('[data-del-mid-tempo]');
  if(delMt){
   const tx = Number(delMt.dataset.delMidTempo);
   midTemposDraft = midTemposDraft.filter(([t]) => t !== tx);
   if(midWrap) midWrap.innerHTML = renderMidTempoChips();
  }
 });
 tOn?.addEventListener('change', () => { if(tVal) tVal.disabled = !tOn.checked; });
 btOn?.addEventListener('change', () => { if(btVal) btVal.disabled = !btOn.checked; });
}

// ---- 6.4 Visual SVG Fretboard Chord Picker Dialog (All 28 Chords) ----
function renderChordSVG(name, pat){
 // pat is string 6 -> string 1 (e.g. 'x32010')
 const vals = [...pat].map(ch => ch === 'x' || ch === 'X' ? null : Number(ch));
 const fretted = vals.filter(v => v != null && v > 0);
 const maxF = fretted.length ? Math.max(...fretted) : 4;
 const minF = fretted.length ? Math.min(...fretted) : 1;
 const baseFret = maxF > 4 ? minF : 1;
 const w = 78, h = 76;
 const x0 = 14, y0 = 16, dx = 10, dy = 13;
 let svg = `<svg viewBox="0 0 ${w} ${h}" width="78" height="76" aria-hidden="true">`;
 // Nut or base fret label
 if(baseFret === 1){
  svg += `<line x1="${x0 - 1}" y1="${y0}" x2="${x0 + 5 * dx + 1}" y2="${y0}" stroke="currentColor" stroke-width="2.6"/>`;
 }else{
  svg += `<text x="2" y="${y0 + 10}" font-size="9" font-family="Consolas,monospace" fill="var(--ui-accent,var(--gold,#ffbe6d))">${baseFret}fr</text>`;
  svg += `<line x1="${x0}" y1="${y0}" x2="${x0 + 5 * dx}" y2="${y0}" stroke="currentColor" stroke-opacity=".45" stroke-width="1"/>`;
 }
 // Horizontal fret wires (4 frets)
 for(let r = 1; r <= 4; r++){
  svg += `<line x1="${x0}" y1="${y0 + r * dy}" x2="${x0 + 5 * dx}" y2="${y0 + r * dy}" stroke="currentColor" stroke-opacity=".35" stroke-width="1"/>`;
 }
 // Vertical strings (6 -> 1)
 for(let i = 0; i < 6; i++){
  const sx = x0 + i * dx;
  svg += `<line x1="${sx}" y1="${y0}" x2="${sx}" y2="${y0 + 4 * dy}" stroke="currentColor" stroke-opacity="${.58 - i * .05}" stroke-width="${1.35 - i * .1}"/>`;
  const f = vals[i];
  if(f == null){
   svg += `<text x="${sx}" y="${y0 - 4}" text-anchor="middle" font-size="9" font-family="Consolas,monospace" fill="currentColor" opacity=".6">×</text>`;
  }else if(f === 0){
   svg += `<circle cx="${sx}" cy="${y0 - 7}" r="2.7" fill="none" stroke="currentColor" stroke-opacity=".75" stroke-width="1.1"/>`;
  }else{
   const rel = f - baseFret + 1;
   if(rel >= 1 && rel <= 4){
    const cy = y0 + (rel - 0.5) * dy;
    svg += `<circle cx="${sx}" cy="${cy}" r="3.9" fill="var(--ui-accent,var(--gold,#ffbe6d))"/>`;
   }
  }
 }
 svg += '</svg>';
 return svg;
}

function classifyChord(name){
 if(/sus|add/.test(name)) return 'ext';
 if(/7/.test(name)) return 'sev';
 if(/m(?!aj)/.test(name)) return 'min';
 return 'maj';
}

function openChordDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const map = getShapesMap();
 const allNames = Object.keys(map);
 let selected = allNames[0] || 'C';
 let strokeMode = 'down';
 let cat = 'all';

 const nonStd = p.tuning.join(',') !== STD_TUNING.join(',');

 function insertChord(name){
  const frets = shapeToFrets(name);
  const b = p.bars[cur.i];
  if(!b) return;
  host.change(() => {
   const old = b.cols[cur.x];
   for(let s = 0; s < 6; s++) doUnlinkAt(p, cur.i, cur.x, s);
   if(old) doClearRoll(b, cur.x, old);
   const col = makeColumn(strokeMode, old?.v || 78);
   col.f = frets;
   b.cols[cur.x] = col;
   if(cur.x === 0) b.name = name;
  });
  host.audition(b.cols[cur.x], false);
  host.notify(en ? `Inserted chord ${name}` : `已填入和弦 ${name}`);
 }

 const html = `<div class="gtp-modal" id="gtpChordModal">
  ${nonStd ? `<small style="color:var(--ui-accent,var(--gold,#ffbe6d))">${en ? 'Note: Alternate tuning active; diagrams insert standard fret shapes' : '提示：当前为特殊调弦，指法图按标准品位填入'}</small>` : ''}
  <div class="gtp-row">
   <input type="search" id="gtpChordSearch" class="gtp-input" placeholder="${en ? 'Search chords, e.g. Cmaj7, Am, G/B, F♯m…' : '搜索和弦，如 Cmaj7、Am、G/B、F♯m…'}" style="flex:1" aria-label="${en ? 'Search chords' : '搜索和弦'}"/>
   <select id="gtpChordMode" class="gtp-input" style="width:94px;margin:0" aria-label="${en ? 'Stroke mode' : '填入奏法'}">
    <option value="down">${en ? 'Down ↓' : '下扫 ↓'}</option>
    <option value="pick">${en ? 'Pick' : '齐拨'}</option>
    <option value="up">${en ? 'Up ↑' : '上扫 ↑'}</option>
   </select>
  </div>
  <div class="gtp-pills" id="gtpChordCats">
   <button type="button" class="gtp-pill on" data-cat="all">${en ? `All (${allNames.length})` : `全部 (${allNames.length})`}</button>
   <button type="button" class="gtp-pill" data-cat="maj">${en ? 'Major' : '大调'}</button>
   <button type="button" class="gtp-pill" data-cat="min">${en ? 'Minor' : '小调'}</button>
   <button type="button" class="gtp-pill" data-cat="sev">${en ? '7th' : '七和弦'}</button>
   <button type="button" class="gtp-pill" data-cat="ext">${en ? 'Sus / Add' : '挂留/加九'}</button>
  </div>
  <div class="gtp-chord-grid" id="gtpChordGrid"></div>
  <div class="gtp-row" style="justify-content:space-between;padding-top:4px;border-top:1px solid var(--ui-border,var(--line,#323840))">
   <span id="gtpChordPicked">${en ? 'Selected: ' : '已选：'}<strong class="gold">${uEsc(selected)}</strong></span>
   <button type="button" class="gtp-pill" id="gtpChordTry">${en ? 'Audition Chord' : '试听和弦'}</button>
  </div>
 </div>`;

 host.dialog(en ? 'Chord Library' : '和弦指法库', html, en ? 'Insert at Beat' : '填入当前拍', () => insertChord(selected));

 const grid = document.getElementById('gtpChordGrid');
 const searchEl = document.getElementById('gtpChordSearch');
 const catsEl = document.getElementById('gtpChordCats');
 const modeEl = document.getElementById('gtpChordMode');
 const pickedEl = document.getElementById('gtpChordPicked');
 const tryBtn = document.getElementById('gtpChordTry');
 if(!grid) return;

 function auditionSelected(){
  const col = makeColumn(strokeMode, 80);
  col.f = shapeToFrets(selected);
  host.audition(col, false);
 }

 function renderGrid(){
  const q = (searchEl?.value || '').trim().toLowerCase().replace(/#/g, '♯').replace(/b/g, '♭');
  const list = allNames.filter(n => {
   if(cat !== 'all' && classifyChord(n) !== cat) return false;
   if(q && !n.toLowerCase().includes(q) && !n.toLowerCase().replace(/♯/g, '#').includes(q.replace(/♯/g, '#'))) return false;
   return true;
  });
  grid.innerHTML = list.map(name => `<button type="button" class="gtp-chord-card${name === selected ? ' on' : ''}" data-chord="${uEsc(name)}"><strong>${uEsc(name)}</strong>${renderChordSVG(name, map[name])}</button>`).join('') || `<small style="grid-column:1/-1;text-align:center;padding:18px">${en ? 'No matching chords' : '未找到匹配和弦'}</small>`;
 }

 grid.addEventListener('click', ev => {
  const card = ev.target.closest('[data-chord]');
  if(!card) return;
  selected = card.dataset.chord;
  if(pickedEl) pickedEl.innerHTML = `${en ? 'Selected: ' : '已选：'}<strong class="gold">${uEsc(selected)}</strong>`;
  grid.querySelectorAll('.gtp-chord-card').forEach(el => el.classList.toggle('on', el === card));
  auditionSelected();
 });
 grid.addEventListener('dblclick', ev => {
  const card = ev.target.closest('[data-chord]');
  if(!card) return;
  selected = card.dataset.chord;
  document.getElementById('popup')?.close();
  insertChord(selected);
 });
 searchEl?.addEventListener('input', renderGrid);
 modeEl?.addEventListener('change', () => { strokeMode = modeEl.value; });
 catsEl?.addEventListener('click', ev => {
  const b = ev.target.closest('[data-cat]');
  if(!b) return;
  cat = b.dataset.cat;
  catsEl.querySelectorAll('[data-cat]').forEach(el => el.classList.toggle('on', el === b));
  renderGrid();
 });
 tryBtn?.addEventListener('click', auditionSelected);
 renderGrid();
}

// ---- 6.5 Interactive Bend Curve Editor Modal ----
const BEND_PRESETS = [
 { id: 'quarter', zh: '¼ 音', en: '¼ Step', pts: [[0, 0], [0.35, 50], [1, 50]] },
 { id: 'half',    zh: '½ 音', en: '½ Step', pts: [[0, 0], [0.4, 100], [1, 100]] },
 { id: 'full',    zh: '全音 Full', en: 'Full (1)', pts: [[0, 0], [0.45, 200], [1, 200]] },
 { id: 'step15',  zh: '1½ 音', en: '1½ Step', pts: [[0, 0], [0.5, 300], [1, 300]] },
 { id: 'bendRel', zh: '推+回落', en: 'Bend+Rel', pts: [[0, 0], [0.35, 200], [0.55, 200], [0.88, 0], [1, 0]] },
 { id: 'prebend', zh: '预推 Pre', en: 'Pre-Bend', pts: [[0, 200], [1, 200]] },
 { id: 'preRel',  zh: '预推回落', en: 'Pre+Rel', pts: [[0, 200], [0.2, 200], [0.7, 0], [1, 0]] },
];

const BEND_SVG_GEOM = { w: 384, h: 168, padL: 36, padR: 14, padT: 14, padB: 22 };

function computeBendYBounds(pts, opts = {}){
 if(Number.isFinite(opts.lockedYMin) && Number.isFinite(opts.lockedYMax)){
  return { yMin: opts.lockedYMin, yMax: opts.lockedYMax };
 }
 const minCents = Math.min(0, ...pts.map(p => Number(p[1]) || 0));
 const maxCents = Math.max(200, ...pts.map(p => Number(p[1]) || 0));
 const yMin = Math.floor(minCents / 100) * 100;
 const yMax = Math.max(200, Math.ceil(maxCents / 100) * 100);
 return { yMin, yMax };
}

function formatBendStepLabel(cents){
 const abs = Math.abs(cents);
 const sign = cents < 0 ? '-' : cents > 0 ? '+' : '';
 if(abs === 0) return '0';
 if(abs === 50) return sign + '¼';
 if(abs === 100) return sign + '½';
 if(abs === 150) return sign + '¾';
 if(abs === 200) return sign + '1';
 if(abs === 300) return sign + '1½';
 if(abs === 400) return sign + '2';
 return sign + (abs / 200).toFixed(2).replace(/\.?0+$/, '');
}

function renderBendCurveSVG(pts, opts = {}){
 const { w, h, padL, padR, padT, padB } = BEND_SVG_GEOM;
 const iw = w - padL - padR, ih = h - padT - padB;
 const { yMin, yMax } = computeBendYBounds(pts, opts);
 const span = Math.max(100, yMax - yMin);
 const activeIdx = Number.isInteger(opts.activeIdx) ? opts.activeIdx : -1;
 const dragging = !!opts.dragging;
 const en = !!opts.en;
 const px = x => padL + uClamp(Number(x) || 0, 0, 1) * iw;
 const py = c => padT + (1 - (uClamp(Number(c) || 0, yMin, yMax) - yMin) / span) * ih;

 let svg = `<svg class="gtp-bend-svg" id="gtpBendSvg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" data-ymin="${yMin}" data-ymax="${yMax}" role="application" aria-label="${en ? 'Interactive 2D Bend Curve Editor' : '交互式二维推弦曲线编辑器'}">`;
 svg += `<defs><linearGradient id="gtpBendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--ui-accent,#ffbe6d)" stop-opacity="0.24"/><stop offset="100%" stop-color="var(--ui-accent,#ffbe6d)" stop-opacity="0.02"/></linearGradient></defs>`;

 // Vertical time gridlines (0%, 25%, 50%, 75%, 100%)
 for(let pct = 0; pct <= 100; pct += 25){
  const xx = px(pct / 100).toFixed(1);
  svg += `<line x1="${xx}" y1="${padT}" x2="${xx}" y2="${h - padB}" stroke="currentColor" stroke-opacity="${pct === 0 || pct === 100 ? '.24' : '.10'}" stroke-dasharray="${pct === 0 || pct === 100 ? '' : '2 3'}"/>`;
  svg += `<text x="${xx}" y="${h - 6}" text-anchor="middle" font-size="9" font-family="Consolas,monospace" fill="currentColor" opacity=".58">${pct}%</text>`;
 }

 // Horizontal pitch gridlines (50c minor dashed, 100c major labeled)
 const stepMinor = span <= 600 ? 50 : 100;
 for(let c = yMin; c <= yMax; c += stepMinor){
  const yy = py(c).toFixed(1);
  const isMajor = c % 100 === 0;
  const isZero = c === 0;
  svg += `<line x1="${padL}" y1="${yy}" x2="${w - padR}" y2="${yy}" stroke="currentColor" stroke-opacity="${isZero ? '.42' : isMajor ? '.18' : '.08'}" stroke-dasharray="${isZero ? '' : isMajor ? '3 3' : '1.5 3'}"/>`;
  if(isMajor){
   const lbl = c === 0 ? '0' : formatBendStepLabel(c);
   svg += `<text x="${padL - 6}" y="${(+yy + 3).toFixed(1)}" text-anchor="end" font-size="9.5" font-family="Consolas,monospace" fill="currentColor" opacity="${isZero ? '.85' : '.65'}">${lbl}</text>`;
  }
 }

 const zeroY = py(0).toFixed(1);
 if(pts.length >= 2){
  const coords = pts.map(pt => [px(pt[0]), py(pt[1])]);
  const lineD = coords.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const areaD = `${lineD} L ${coords[coords.length - 1][0].toFixed(1)} ${zeroY} L ${coords[0][0].toFixed(1)} ${zeroY} Z`;
  svg += `<path d="${areaD}" fill="url(#gtpBendFill)" pointer-events="none"/>`;
  svg += `<path d="${lineD}" fill="none" stroke="var(--ui-accent,#ffbe6d)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" pointer-events="none"/>`;
 }

 for(let idx = 0; idx < pts.length; idx++){
  const pt = pts[idx];
  const cx = px(pt[0]).toFixed(1), cy = py(pt[1]).toFixed(1);
  const isEnd = idx === 0 || idx === pts.length - 1;
  const isAct = idx === activeIdx;
  const pctVal = Math.round((Number(pt[0]) || 0) * 100);
  const stVal = ((Number(pt[1]) || 0) / 100).toFixed(2).replace(/\.?0+$/, '');
  const aria = en
   ? `Point ${idx + 1}: ${pctVal}%, ${stVal} semitones`
   : `控制点 ${idx + 1}：${pctVal}%，${stVal} 半音`;
  svg += `<g class="gtp-bend-pt${isAct ? ' active' : ''}${isAct && dragging ? ' dragging' : ''}" data-bend-pt="${idx}" tabindex="0" role="slider" aria-label="${uEsc(aria)}" aria-valuenow="${Math.round(pt[1] || 0)}" aria-valuemin="-1200" aria-valuemax="1200">`;
  svg += `<circle cx="${cx}" cy="${cy}" r="11" fill="transparent"/>`;
  svg += `<circle class="gtp-bend-ring" cx="${cx}" cy="${cy}" r="8.5"/>`;
  if(isEnd){
   svg += `<rect x="${(+cx - 4.8).toFixed(1)}" y="${(+cy - 4.8).toFixed(1)}" width="9.6" height="9.6" rx="2.4" fill="var(--ui-accent,#ffbe6d)" stroke="var(--ui-bg,#111418)" stroke-width="1.6"/>`;
  }else{
   svg += `<circle cx="${cx}" cy="${cy}" r="5.3" fill="var(--ui-accent,#ffbe6d)" stroke="var(--ui-bg,#111418)" stroke-width="1.6"/>`;
  }
  svg += '</g>';
 }
 svg += '</svg>';
 return svg;
}

function openBendDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars[cur.i];
 const c = b?.cols?.[cur.x];
 if(!c || !colHasPitch(c)) return host.notify(isEn() ? 'Select a note first to edit bend' : '请先选中一个音符再编辑推弦');
 const targetS = c.f[cur.s] != null ? cur.s : c.f.findIndex(v => v != null);
 if(targetS < 0) return;
 const en = isEn();
 const hasExisting = Array.isArray(c.fx?.[targetS]?.bend) && c.fx[targetS].bend.length >= 2;
 const existing = hasExisting
  ? c.fx[targetS].bend.map(pt => [Number(pt[0]), Number(pt[1])])
  : BEND_PRESETS[2].pts.map(pt => [...pt]);
 let draftPts = existing.map(pt => [...pt]).sort((a, z) => a[0] - z[0]);
 let bendEdited = !hasExisting;
 let activeIdx = -1;
 let dragState = null;

 const html = `<div class="gtp-modal" id="gtpBendModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? `Presets (String ${targetS + 1}, Fret ${c.f[targetS]})` : `常用推弦预设（${targetS + 1} 弦 ${c.f[targetS]} 品）`}</span>
   <div class="gtp-pills" id="gtpBendPresets">
    ${BEND_PRESETS.map(pr => `<button type="button" class="gtp-pill" data-bend-preset="${pr.id}">${uEsc(en ? pr.en : pr.zh)}</button>`).join('')}
   </div>
  </div>
  <div class="gtp-modal-sec">
   <div class="gtp-bend-head">
    <span class="gtp-modal-label">${en ? 'Interactive Pitch Curve (Drag Points)' : '交互式推弦曲线（可直接拖点）'}</span>
    <span class="gtp-bend-readout" id="gtpBendReadout">${en ? 'Drag nodes · Shift fine' : '拖动节点 · Shift 微调'}</span>
   </div>
   <div id="gtpBendSvgWrap">${renderBendCurveSVG(draftPts, { activeIdx, en })}</div>
   <span class="gtp-bend-hint">${en ? 'Drag points (¼-step / 5% snap, Shift = fine) · Click blank area to add (max 8) · Double-click / right-click interior point to delete' : '拖动节点（默认 ¼ 音 / 5% 吸附，按住 Shift 精细微调）· 点击空白加点（最多 8 点）· 双击或右键删除中间点'}</span>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Control Points (Time % · Semitones)' : '控制点（时间位置 % · 推弦半音数）'}</span>
   <div id="gtpBendPoints" style="display:flex;flex-direction:column;gap:5px;max-height:132px;overflow-y:auto"></div>
   <div class="gtp-row" style="justify-content:space-between;margin-top:4px">
    <button type="button" class="gtp-pill" id="gtpBendAddPt">${en ? '+ Add Point' : '+ 添加控制点'}</button>
    <div class="gtp-row">
     <button type="button" class="gtp-pill" id="gtpBendTry">${en ? 'Audition' : '试听推弦'}</button>
     <button type="button" class="gtp-pill" id="gtpBendRemove">${en ? 'Remove Bend' : '移除推弦'}</button>
    </div>
   </div>
  </div>
 </div>`;

 const pctOf = x => Math.round(uClamp(Number(x) || 0, 0, 1) * 100);
 const clampInteriorX = (idx, rawX) => {
  if(idx <= 0) return 0;
  if(idx >= draftPts.length - 1) return 1;
  const loPct = pctOf(draftPts[idx - 1][0]) + 1;
  const hiPct = pctOf(draftPts[idx + 1][0]) - 1;
  if(loPct > hiPct) return draftPts[idx][0];
  return uClamp(Math.round(uClamp(Number(rawX) || 0, 0, 1) * 100), loPct, hiPct) / 100;
 };
 const findAddPointInterval = () => {
  if(draftPts.length >= 8) return null;
  const lastIdx = draftPts.length - 1;
  const lastLo = pctOf(draftPts[lastIdx - 1][0]) + 1;
  const lastHi = pctOf(draftPts[lastIdx][0]) - 1;
  if(lastHi >= lastLo) return { insIdx: lastIdx, loPct: lastLo, hiPct: lastHi };
  let best = null, bestSpan = -1;
  for(let k = 1; k < draftPts.length; k++){
   const loPct = pctOf(draftPts[k - 1][0]) + 1;
   const hiPct = pctOf(draftPts[k][0]) - 1;
   if(hiPct >= loPct && (hiPct - loPct) > bestSpan){
    bestSpan = hiPct - loPct;
    best = { insIdx: k, loPct, hiPct };
   }
  }
  return best;
 };

 const normalizeBendDraft = () => {
  if(!bendEdited && hasExisting) return existing.map(pt => [...pt]);
  const clean = [...draftPts]
   .map(pt => [uClamp(Number(pt[0]) || 0, 0, 1), uClamp(Math.round(Number(pt[1]) || 0), -1200, 1200)])
   .sort((a, z) => a[0] - z[0]);
  if(clean.length >= 2){
   clean[0][0] = 0;
   clean[clean.length - 1][0] = 1;
   for(let i = 1; i < clean.length - 1; i++){
    const lo = Math.min(99, pctOf(clean[i - 1][0]) + 1);
    const hi = Math.max(lo, 99 - (clean.length - 2 - i));
    clean[i][0] = uClamp(pctOf(clean[i][0]), lo, hi) / 100;
   }
  }
  return clean;
 };

 host.dialog(en ? 'Bend Curve Editor' : '推弦编辑', html, en ? 'Apply Bend' : '应用推弦', () => {
  const clean = normalizeBendDraft();
  if(clean.length < 2) return;
  host.change(() => {
   c.fx ??= {}; c.fx[targetS] ??= {};
   c.fx[targetS].bend = clean;
   if(c.fx[targetS].zone === 'capo' || c.fx[targetS].zone === 'nut') delete c.fx[targetS].zone;
  }, false);
  host.audition(c, false);
  host.notify(en ? 'Bend applied' : '已应用推弦曲线');
 });

 const modal = document.getElementById('gtpBendModal');
 if(!modal) return;
 const svgWrap = document.getElementById('gtpBendSvgWrap');
 const ptsWrap = document.getElementById('gtpBendPoints');
 const readoutEl = document.getElementById('gtpBendReadout');

 function updateReadout(idx){
  if(!readoutEl) return;
  if(idx >= 0 && idx < draftPts.length){
   const pt = draftPts[idx];
   const pct = Math.round((Number(pt[0]) || 0) * 100);
   const st = ((Number(pt[1]) || 0) / 100).toFixed(2).replace(/\.?0+$/, '');
   const stepStr = formatBendStepLabel(Math.round(pt[1] || 0));
   readoutEl.textContent = en
    ? `#${idx + 1} · ${pct}% · ${Number(st) > 0 ? '+' : ''}${st} st (${stepStr})`
    : `#${idx + 1} · ${pct}% · ${Number(st) > 0 ? '+' : ''}${st} 半音 (${stepStr} 全音)`;
  }else{
   readoutEl.textContent = en ? 'Drag nodes · Shift fine' : '拖动节点 · Shift 微调';
  }
 }

 function syncPresetHighlight(){
  modal.querySelectorAll('[data-bend-preset]').forEach(btn => {
   const pr = BEND_PRESETS.find(x => x.id === btn.dataset.bendPreset);
   const match = pr && pr.pts.length === draftPts.length && pr.pts.every((p0, i) =>
    Math.abs(p0[0] - draftPts[i][0]) < 0.005 && Math.abs(p0[1] - draftPts[i][1]) < 1
   );
   btn.classList.toggle('on', !!match);
  });
 }

 function syncPointRowValues(idx){
  if(!ptsWrap) return;
  const xIn = ptsWrap.querySelector(`[data-pt-x="${idx}"]`);
  const sIn = ptsWrap.querySelector(`[data-pt-st="${idx}"]`);
  const pt = draftPts[idx];
  if(!pt) return;
  if(xIn) xIn.value = String(Math.round((Number(pt[0]) || 0) * 100));
  if(sIn) sIn.value = (pt[1] / 100).toFixed(2).replace(/\.?0+$/, '');
 }

 function clientToBendCoords(svgEl, clientX, clientY, yMin, yMax){
  const rect = svgEl.getBoundingClientRect();
  if(!rect.width || !rect.height) return { x: 0.5, cents: 0 };
  const { w, h, padL, padR, padT, padB } = BEND_SVG_GEOM;
  const iw = w - padL - padR, ih = h - padT - padB;
  const sx = ((clientX - rect.left) / rect.width) * w;
  const sy = ((clientY - rect.top) / rect.height) * h;
  const x = uClamp((sx - padL) / iw, 0, 1);
  const normY = 1 - (sy - padT) / ih;
  const cents = uClamp(yMin + normY * Math.max(100, yMax - yMin), -1200, 1200);
  return { x, cents };
 }

 function redrawSvgOnly(restoreFocusIdx = -1){
  if(!svgWrap) return;
  svgWrap.innerHTML = renderBendCurveSVG(draftPts, {
   activeIdx,
   dragging: !!dragState,
   lockedYMin: dragState?.yMin,
   lockedYMax: dragState?.yMax,
   en,
  });
  updateReadout(activeIdx);
  syncPresetHighlight();
  if(restoreFocusIdx >= 0){
   svgWrap.querySelector(`[data-bend-pt="${restoreFocusIdx}"]`)?.focus({ preventScroll: true });
  }
 }

 function syncBendUI(restoreFocusIdx = -1){
  redrawSvgOnly(restoreFocusIdx);
  const addBtn = document.getElementById('gtpBendAddPt');
  if(addBtn) addBtn.disabled = !findAddPointInterval();
  if(!ptsWrap) return;
  ptsWrap.innerHTML = draftPts.map((pt, idx) => {
   const isEnd = idx === 0 || idx === draftPts.length - 1;
   return `
   <div class="gtp-row" data-pt-row="${idx}">
    <span style="font-size:11px;opacity:.7;width:24px">#${idx + 1}</span>
    <input type="number" class="gtp-input" data-pt-x="${idx}" min="0" max="100" step="5" value="${pctOf(pt[0])}"${isEnd ? ' readonly disabled' : ''} style="width:68px" aria-label="${en ? 'Time percent' : '时间百分比'}"/>
    <span style="font-size:11px;opacity:.7">%</span>
    <input type="number" class="gtp-input" data-pt-st="${idx}" min="-12" max="12" step="0.25" value="${(pt[1] / 100).toFixed(2).replace(/\.?0+$/, '')}" style="width:74px" aria-label="${en ? 'Semitones' : '半音数'}"/>
    <span style="font-size:11px;opacity:.7">${en ? 'st' : '半音'}</span>
    ${!isEnd && draftPts.length > 2 ? `<button type="button" class="gtp-pill" data-pt-del="${idx}" aria-label="${en ? 'Delete point' : '删除控制点'}">×</button>` : ''}
   </div>`;
  }).join('');
 }

 function applyDragAt(clientX, clientY, shiftKey){
  if(!dragState) return;
  const svgEl = svgWrap?.querySelector('#gtpBendSvg');
  if(!svgEl) return;
  const idx = dragState.idx;
  const { x, cents } = clientToBendCoords(svgEl, clientX, clientY, dragState.yMin, dragState.yMax);
  const yStep = shiftKey ? 1 : 25;
  const snappedCents = uClamp(Math.round(cents / yStep) * yStep, -1200, 1200);
  const xStep = shiftKey ? 0.01 : 0.05;
  const snappedX = (idx === 0 || idx === draftPts.length - 1) ? (idx === 0 ? 0 : 1) : clampInteriorX(idx, Math.round(x / xStep) * xStep);
  draftPts[idx][0] = snappedX;
  draftPts[idx][1] = snappedCents;
  bendEdited = true;
  redrawSvgOnly();
  syncPointRowValues(idx);
  const addBtn = document.getElementById('gtpBendAddPt');
  if(addBtn) addBtn.disabled = !findAddPointInterval();
 }

 let lastTap = { idx: -1, time: 0, x: 0, y: 0 };

 if(svgWrap){
  svgWrap.addEventListener('pointerdown', ev => {
   if(ev.button !== 0) return;
   const svgEl = svgWrap.querySelector('#gtpBendSvg');
   if(!svgEl) return;
   const ptEl = ev.target.closest('[data-bend-pt]');
   const bounds = computeBendYBounds(draftPts);
   if(ptEl){
    ev.preventDefault();
    const idx = Number(ptEl.dataset.bendPt);
    const now = performance.now();
    if(idx > 0 && idx < draftPts.length - 1 && draftPts.length > 2 &&
       lastTap.idx === idx && (now - lastTap.time) < 450 &&
       Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) <= 12){
     lastTap = { idx: -1, time: 0, x: 0, y: 0 };
     dragState = null;
     draftPts.splice(idx, 1);
     bendEdited = true;
     activeIdx = Math.min(idx, draftPts.length - 1);
     syncBendUI();
     return;
    }
    activeIdx = idx;
    dragState = { idx, pointerId: ev.pointerId, yMin: bounds.yMin, yMax: bounds.yMax, moved: false, downX: ev.clientX, downY: ev.clientY };
    try{ svgWrap.setPointerCapture(ev.pointerId); }catch{}
    svgWrap.querySelectorAll('[data-bend-pt]').forEach(el => {
     el.classList.toggle('is-active', Number(el.dataset.bendPt) === idx);
    });
    updateReadout(idx);
    return;
   }
   // Click empty plot area -> insert new control point (max 8) and begin dragging immediately
   lastTap = { idx: -1, time: 0, x: 0, y: 0 };
   if(draftPts.length >= 8) return;
   ev.preventDefault();
   const { x, cents } = clientToBendCoords(svgEl, ev.clientX, ev.clientY, bounds.yMin, bounds.yMax);
   const stepPct = ev.shiftKey ? 1 : 5;
   const yStep = ev.shiftKey ? 1 : 25;
   const rawPct = uClamp(Math.round(x * 100), 1, 99);
   const snappedY = uClamp(Math.round(cents / yStep) * yStep, -1200, 1200);
   let insIdx = draftPts.findIndex((p0, k) => k > 0 && p0[0] > x);
   if(insIdx <= 0) insIdx = Math.max(1, draftPts.length - 1);
   const loPct = pctOf(draftPts[insIdx - 1][0]) + 1;
   const hiPct = pctOf(draftPts[insIdx][0]) - 1;
   if(loPct > hiPct) return;
   const snappedPct = Math.round(rawPct / stepPct) * stepPct;
   const clampedPct = uClamp(snappedPct, loPct, hiPct);
   draftPts.splice(insIdx, 0, [clampedPct / 100, snappedY]);
   bendEdited = true;
   activeIdx = insIdx;
   dragState = { idx: insIdx, pointerId: ev.pointerId, yMin: bounds.yMin, yMax: bounds.yMax, moved: true, downX: ev.clientX, downY: ev.clientY };
   try{ svgWrap.setPointerCapture(ev.pointerId); }catch{}
   syncBendUI();
  });

  svgWrap.addEventListener('pointermove', ev => {
   if(dragState && ev.pointerId === dragState.pointerId){
    ev.preventDefault();
    if(!dragState.moved){
     if(Math.hypot(ev.clientX - dragState.downX, ev.clientY - dragState.downY) < 2) return;
     dragState.moved = true;
     lastTap = { idx: -1, time: 0, x: 0, y: 0 };
    }
    applyDragAt(ev.clientX, ev.clientY, !!ev.shiftKey);
    return;
   }
   const ptEl = ev.target.closest('[data-bend-pt]');
   if(ptEl){
    const idx = Number(ptEl.dataset.bendPt);
    if(idx !== activeIdx){ activeIdx = idx; updateReadout(idx); }
   }
  });

  const endDrag = ev => {
   if(!dragState || ev.pointerId !== dragState.pointerId) return;
   const keepIdx = dragState.idx;
   const wasMoved = dragState.moved;
   dragState = null;
   try{ svgWrap.releasePointerCapture(ev.pointerId); }catch{}
   activeIdx = keepIdx;
   if(wasMoved){
    redrawSvgOnly();
   }else{
    lastTap = { idx: keepIdx, time: performance.now(), x: ev.clientX, y: ev.clientY };
    updateReadout(keepIdx);
   }
  };
  svgWrap.addEventListener('pointerup', endDrag);
  svgWrap.addEventListener('pointercancel', endDrag);

  const deleteInteriorHandle = ev => {
   const ptEl = ev.target.closest('[data-bend-pt]');
   if(!ptEl) return;
   const idx = Number(ptEl.dataset.bendPt);
   if(idx > 0 && idx < draftPts.length - 1 && draftPts.length > 2){
    ev.preventDefault();
    lastTap = { idx: -1, time: 0, x: 0, y: 0 };
    draftPts.splice(idx, 1);
    bendEdited = true;
    activeIdx = Math.min(idx, draftPts.length - 1);
    syncBendUI();
   }
  };
  svgWrap.addEventListener('dblclick', ev => {
   if(lastTap.idx === -1) return;
   deleteInteriorHandle(ev);
  });
  svgWrap.addEventListener('contextmenu', ev => {
   if(ev.target.closest('[data-bend-pt]')) deleteInteriorHandle(ev);
  });

  svgWrap.addEventListener('keydown', ev => {
   const ptEl = ev.target.closest('[data-bend-pt]');
   if(!ptEl) return;
   const idx = Number(ptEl.dataset.bendPt);
   if(idx < 0 || idx >= draftPts.length) return;
   const isEnd = idx === 0 || idx === draftPts.length - 1;
   if((ev.key === 'Delete' || ev.key === 'Backspace') && !isEnd && draftPts.length > 2){
    ev.preventDefault();
    draftPts.splice(idx, 1);
    bendEdited = true;
    activeIdx = Math.min(idx, draftPts.length - 1);
    syncBendUI(activeIdx);
    return;
   }
   const xStep = ev.shiftKey ? 0.01 : 0.05;
   const yStep = ev.shiftKey ? 5 : 25;
   let changed = false;
   if(ev.key === 'ArrowUp'){ draftPts[idx][1] = uClamp(draftPts[idx][1] + yStep, -1200, 1200); changed = true; }
   else if(ev.key === 'ArrowDown'){ draftPts[idx][1] = uClamp(draftPts[idx][1] - yStep, -1200, 1200); changed = true; }
   else if(ev.key === 'ArrowLeft' && !isEnd){
    draftPts[idx][0] = clampInteriorX(idx, draftPts[idx][0] - xStep);
    changed = true;
   }else if(ev.key === 'ArrowRight' && !isEnd){
    draftPts[idx][0] = clampInteriorX(idx, draftPts[idx][0] + xStep);
    changed = true;
   }
   if(changed){
    ev.preventDefault();
    bendEdited = true;
    activeIdx = idx;
    syncPointRowValues(idx);
    redrawSvgOnly(idx);
    const addBtn = document.getElementById('gtpBendAddPt');
    if(addBtn) addBtn.disabled = !findAddPointInterval();
   }
  });
 }

 modal.addEventListener('click', ev => {
  const pb = ev.target.closest('[data-bend-preset]');
  if(pb){
   const pr = BEND_PRESETS.find(x => x.id === pb.dataset.bendPreset);
   if(pr){ draftPts = pr.pts.map(pt => [...pt]); bendEdited = true; activeIdx = -1; lastTap = { idx: -1, time: 0, x: 0, y: 0 }; syncBendUI(); }
   return;
  }
  const del = ev.target.closest('[data-pt-del]');
  if(del && draftPts.length > 2){
   const delIdx = Number(del.dataset.ptDel);
   if(delIdx > 0 && delIdx < draftPts.length - 1){
    draftPts.splice(delIdx, 1);
    bendEdited = true;
    activeIdx = -1;
    syncBendUI();
   }
  }
 });
 ptsWrap?.addEventListener('input', ev => {
  const xIn = ev.target.closest('[data-pt-x]');
  if(xIn){
   const idx = Number(xIn.dataset.ptX);
   if(idx <= 0 || idx >= draftPts.length - 1){ syncPointRowValues(idx); return; }
   draftPts[idx][0] = clampInteriorX(idx, Number(xIn.value) / 100);
   bendEdited = true;
   activeIdx = idx;
   redrawSvgOnly();
   const addBtn = document.getElementById('gtpBendAddPt');
   if(addBtn) addBtn.disabled = !findAddPointInterval();
   return;
  }
  const sIn = ev.target.closest('[data-pt-st]');
  if(sIn){
   const idx = Number(sIn.dataset.ptSt);
   draftPts[idx][1] = uClamp(Math.round(Number(sIn.value) * 100), -1200, 1200);
   bendEdited = true;
   activeIdx = idx;
   redrawSvgOnly();
  }
 });
 ptsWrap?.addEventListener('change', ev => {
  const xIn = ev.target.closest('[data-pt-x]');
  if(xIn){
   const idx = Number(xIn.dataset.ptX);
   if(idx > 0 && idx < draftPts.length - 1){
    draftPts[idx][0] = clampInteriorX(idx, Number(xIn.value) / 100);
   }
   syncPointRowValues(idx);
   redrawSvgOnly();
   const addBtn = document.getElementById('gtpBendAddPt');
   if(addBtn) addBtn.disabled = !findAddPointInterval();
  }
 });
 document.getElementById('gtpBendAddPt')?.addEventListener('click', () => {
  const gap = findAddPointInterval();
  if(!gap) return;
  const { insIdx, loPct, hiPct } = gap;
  const prev = draftPts[insIdx - 1];
  const next = draftPts[insIdx];
  const midPct = uClamp(Math.round((pctOf(prev[0]) + pctOf(next[0])) / 2), loPct, hiPct);
  const midY = uClamp(Math.round((prev[1] + next[1]) / 2), -1200, 1200);
  draftPts.splice(insIdx, 0, [midPct / 100, midY]);
  bendEdited = true;
  activeIdx = insIdx;
  syncBendUI();
 });
 document.getElementById('gtpBendTry')?.addEventListener('click', () => {
  const clone = uClone(c);
  clone.fx ??= {}; clone.fx[targetS] ??= {};
  clone.fx[targetS].bend = normalizeBendDraft();
  host.audition(clone, false);
 });
 document.getElementById('gtpBendRemove')?.addEventListener('click', () => {
  document.getElementById('popup')?.close();
  host.change(() => { if(c.fx?.[targetS]) delete c.fx[targetS].bend; }, false);
  host.notify(en ? 'Bend removed' : '已移除推弦');
 });
 syncBendUI();
}

// ---- 6.6 Grace Note Editor Modal ----
function openGraceDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars[cur.i];
 const c = b?.cols?.[cur.x];
 if(!c || !colHasPitch(c)) return host.notify(isEn() ? 'Select a note first to edit grace note' : '请先选中一个音符再设置倚音');
 const targetS = c.f[cur.s] != null ? cur.s : c.f.findIndex(v => v != null);
 if(targetS < 0) return;
 const en = isEn();
 const mainFret = c.f[targetS];
 const strCapoG = getEffectiveCapoAt(p, cur.i, cur.x)[targetS] || 0;
 const absNoteHint = host.getView?.()?.absoluteFrets && strCapoG > 0
  ? (en ? ` · Relative to Capo ${strCapoG} (Board ${mainFret + strCapoG})` : ` · 相对 Capo ${strCapoG} 品（指板 ${mainFret + strCapoG} 品）`)
  : '';
 const origG = c.fx?.[targetS]?.grace || null;
 const curG = origG ? { ...origG } : { fret: Math.max(0, mainFret - 2), kind: 'hp', durTicks: 120 };
 const rawOrigDur = curG.durTicks != null && Number.isFinite(Number(curG.durTicks)) ? uClamp(Number(curG.durTicks), 30, 480) : 120;
 const curDur = Math.round(rawOrigDur);
 let graceEdited = !origG;
 const durChoices = [
  { val: 80, lbl: en ? 'Fast (80 ticks)' : '快速 (80 tick)' },
  { val: 120, lbl: en ? 'Standard (120 ticks)' : '标准 (120 tick)' },
  { val: 180, lbl: en ? 'Broad (180 ticks)' : '舒展 (180 tick)' },
 ];
 if(![80, 120, 180].includes(rawOrigDur)){
  durChoices.push({ val: rawOrigDur, lbl: en ? `Custom (${rawOrigDur} ticks)` : `原有时值 (${rawOrigDur} tick)` });
 }

 const html = `<div class="gtp-modal" id="gtpGraceModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? `Grace Fret (Target: String ${targetS + 1}, Rel Fret ${mainFret}${absNoteHint})` : `倚音品位（目标音：${targetS + 1} 弦 ${mainFret} 品${absNoteHint}）`}</span>
   <input type="number" id="gtpGraceFret" class="gtp-input" min="0" max="36" value="${uClamp(curG.fret ?? Math.max(0, mainFret - 2), 0, 36)}" style="width:90px"/>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Transition Style' : '衔接方式'}</span>
   <div class="gtp-row">
    <label class="gtp-row"><input type="radio" name="gtpGraceKind" value="hp"${(curG.kind || 'hp') === 'hp' ? ' checked' : ''}/> ${en ? 'Hammer / Pull' : '击勾弦 (H/P)'}</label>
    <label class="gtp-row"><input type="radio" name="gtpGraceKind" value="slide"${curG.kind === 'slide' ? ' checked' : ''}/> ${en ? 'Grace Slide' : '倚滑 (Slide)'}</label>
    <label class="gtp-row"><input type="radio" name="gtpGraceKind" value="pluck"${curG.kind === 'pluck' ? ' checked' : ''}/> ${en ? 'Pluck' : '轻拨重弹'}</label>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Beat Placement' : '占拍方式'}</span>
   <div class="gtp-row">
    <label class="gtp-row"><input type="radio" name="gtpGracePlace" value="beforeBeat"${curG.placement !== 'onBeat' ? ' checked' : ''}/> ${en ? 'Before Beat (slashed, main note on beat)' : '拍前短倚音（带斜线 · 主音准点落拍）'}</label>
    <label class="gtp-row"><input type="radio" name="gtpGracePlace" value="onBeat"${curG.placement === 'onBeat' ? ' checked' : ''}/> ${en ? 'On Beat (unslashed, takes beat onset)' : '占拍长倚音（无斜线 · 倚音先落拍）'}</label>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Grace Playback Preset' : '倚音演奏速度'}</span>
   <select id="gtpGraceDur" class="gtp-input" style="width:180px">
    ${durChoices.map(opt => `<option value="${opt.val}"${opt.val === rawOrigDur ? ' selected' : ''}>${uEsc(opt.lbl)}</option>`).join('')}
   </select>
  </div>
  <div class="gtp-row" style="justify-content:flex-end">
   <button type="button" class="gtp-pill" id="gtpGraceTry">${en ? 'Audition' : '试听倚音'}</button>
   <button type="button" class="gtp-pill" id="gtpGraceRemove">${en ? 'Remove Grace' : '移除倚音'}</button>
  </div>
 </div>`;

 const readDraft = () => {
  if(!graceEdited && origG) return { ...origG };
  const rawSelDur = Number(document.getElementById('gtpGraceDur')?.value ?? curDur);
  const placeVal = document.querySelector('input[name="gtpGracePlace"]:checked')?.value || 'beforeBeat';
  const out = {
   fret: uClamp(Math.round(Number(document.getElementById('gtpGraceFret')?.value ?? 0)), 0, 36),
   kind: document.querySelector('input[name="gtpGraceKind"]:checked')?.value || 'hp',
   durTicks: uClamp(Number.isFinite(rawSelDur) ? rawSelDur : curDur, 30, 480),
  };
  if(placeVal === 'onBeat') out.placement = 'onBeat';
  return out;
 };

 host.dialog(en ? 'Grace Note' : '倚音设置', html, en ? 'Apply Grace' : '应用倚音', () => {
  const g = readDraft();
  host.change(() => {
   const curNode = getNoteAt(p, cur.i, cur.x, targetS);
   if(curNode){
    const prevNode = getNearby(p, curNode, -1);
    if(prevNode && !prevNode.fx.exit && getLinkKind(prevNode, curNode)) doDropLink(prevNode, curNode);
   }
   c.fx ??= {}; c.fx[targetS] ??= {};
   delete c.fx[targetS].glideIn;
   if(c.fx[targetS].link === 'hammer' || c.fx[targetS].link === 'pull'){
    delete c.fx[targetS].link; delete c.fx[targetS].legato;
   }
   c.fx[targetS].grace = g;
  }, false);
  host.audition(c, false);
  host.notify(en ? `Grace note fret ${g.fret} applied` : `已添加 ${g.fret} 品倚音`);
 });

 document.getElementById('gtpGraceModal')?.addEventListener('input', () => { graceEdited = true; });
 document.getElementById('gtpGraceModal')?.addEventListener('change', () => { graceEdited = true; });

 document.getElementById('gtpGraceTry')?.addEventListener('click', () => {
  const clone = uClone(c);
  clone.fx ??= {}; clone.fx[targetS] ??= {};
  clone.fx[targetS].grace = readDraft();
  host.audition(clone, false);
 });
 document.getElementById('gtpGraceRemove')?.addEventListener('click', () => {
  document.getElementById('popup')?.close();
  host.change(() => { if(c.fx?.[targetS]) delete c.fx[targetS].grace; }, false);
  host.notify(en ? 'Grace note removed' : '已移除倚音');
 });
}

// ---- 6.7 AM Acoustic Modifiers Modal ----
function openAmModDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars[cur.i];
 const c = b?.cols?.[cur.x];
 if(!c || !colHasPitch(c)) return host.notify(isEn() ? 'Write notes first for AM modifiers' : '请先在当前列写入音符再设置 AM 修饰');
 const en = isEn();
 let draftMode = c.am ? (c.mode === 'down' ? 'down' : c.mode === 'up' ? 'up' : 'pick') : 'down';

 const html = `<div class="gtp-modal" id="gtpAmModModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'AM Stroke Direction' : 'AM 击弦方向'}</span>
   <div class="gtp-pills" id="gtpAmDirPills">
    <button type="button" class="gtp-pill${draftMode === 'pick' ? ' on' : ''}" data-am-dir="pick">${en ? 'AM (Strike)' : 'AM 同击'}</button>
    <button type="button" class="gtp-pill${draftMode === 'down' ? ' on' : ''}" data-am-dir="down">AM↓</button>
    <button type="button" class="gtp-pill${draftMode === 'up' ? ' on' : ''}" data-am-dir="up">AM↑</button>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Acoustic Modifiers' : '声学触弦修饰'}</span>
   <label class="gtp-row"><input type="checkbox" id="gtpAmGlance"${c.glance ? ' checked' : ''}/> ${en ? 'Glance (lighter nail touch, shorter treble)' : '轻触 (Glance) · 指甲掠过，高音收短'}</label>
   <label class="gtp-row"><input type="checkbox" id="gtpAmBridge"${c.nearBridge ? ' checked' : ''}/> ${en ? 'Near Bridge (crisper metallic contact)' : '靠近琴桥 (Near Bridge) · 更清脆偏亮'}</label>
   <label class="gtp-row"><input type="checkbox" id="gtpAmMuteHigh"${c.muteHigh ? ' checked' : ''}/> ${en ? 'Mute High Strings (choke strings 1–3, keep bass)' : '闷住高音 (Mute High) · 收短 1–3 弦突出低音'}</label>
  </div>
  <div class="gtp-row" style="justify-content:flex-end">
   <button type="button" class="gtp-pill" id="gtpAmTry">${en ? 'Audition AM' : '试听 AM'}</button>
   <button type="button" class="gtp-pill" id="gtpAmRemove">${en ? 'Remove AM' : '取消 AM'}</button>
  </div>
 </div>`;

 const readDraft = () => ({
  mode: draftMode,
  glance: !!document.getElementById('gtpAmGlance')?.checked,
  nearBridge: !!document.getElementById('gtpAmBridge')?.checked,
  muteHigh: !!document.getElementById('gtpAmMuteHigh')?.checked,
 });

 host.dialog(en ? 'AM Nail Attack Modifiers' : 'AM 声学修饰设置', html, en ? 'Apply AM' : '应用 AM', () => {
  const d = readDraft();
  host.change(() => {
   if(c.mode === 'mute'){
    c.fx ??= {};
    for(let j = 0; j < 6; j++){
     if(c.f[j] != null && !c.fx[j]?.dead){ c.fx[j] ??= {}; c.fx[j].mute = true; }
    }
   }
   c.am = true;
   c.mode = d.mode;
   c.slap = false; c.thumb = false; delete c.tambora; delete c.boardSlap; delete c.returnStyle; delete c.arpeggio; delete c.spread; delete c.brushTicks;
   doClearRoll(b, cur.x, c);
   if(d.glance) c.glance = true; else delete c.glance;
   if(d.nearBridge) c.nearBridge = true; else delete c.nearBridge;
   if(d.muteHigh) c.muteHigh = true; else delete c.muteHigh;
  }, false);
  host.audition(c, true);
  host.notify(en ? 'AM modifiers applied' : '已更新 AM 声学修饰');
 });

 document.getElementById('gtpAmDirPills')?.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-am-dir]');
  if(!btn) return;
  draftMode = btn.dataset.amDir;
  document.querySelectorAll('#gtpAmDirPills [data-am-dir]').forEach(el => el.classList.toggle('on', el === btn));
 });
 document.getElementById('gtpAmTry')?.addEventListener('click', () => {
  const d = readDraft();
  const clone = uClone(c);
  if(clone.mode === 'mute'){
   clone.fx ??= {};
   for(let j = 0; j < 6; j++){
    if(clone.f[j] != null && !clone.fx[j]?.dead){ clone.fx[j] ??= {}; clone.fx[j].mute = true; }
   }
  }
  clone.am = true; clone.mode = d.mode;
  clone.slap = false; clone.thumb = false;
  delete clone.boardSlap; delete clone.returnStyle; delete clone.arpeggio; delete clone.spread; delete clone.brushTicks; delete clone.roll;
  if(d.glance) clone.glance = true; else delete clone.glance;
  if(d.nearBridge) clone.nearBridge = true; else delete clone.nearBridge;
  if(d.muteHigh) clone.muteHigh = true; else delete clone.muteHigh;
  host.audition(clone, true);
 });
 document.getElementById('gtpAmRemove')?.addEventListener('click', () => {
  document.getElementById('popup')?.close();
  host.change(() => {
   c.am = false; c.mode = 'pick';
   delete c.glance; delete c.nearBridge; delete c.muteHigh;
  }, false);
  host.notify(en ? 'AM removed' : '已取消 AM');
 });
}

// ---- 6.8 Beat Text Annotation Dialog (b.annotations[x]) ----
function openBeatTextDialog(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars?.[cur.i];
 if(!b) return;
 const en = isEn();
 const x = cur.x;
 const curRaw = String(b.annotations?.[x] || '').replace(/(?:^|\s*·?\s*)小轮扫[2345](?=\s|$|·)/g, '').trim();
 const beatUnit = 3840 / (b.d || 4);
 const beatNum = Math.round(((x / beatUnit) + 1) * 100) / 100;
 const presets = en
  ? ['dolce', 'cresc.', 'dim.', 'rit.', 'a tempo', 'rubato', 'let ring', 'sul tasto']
  : ['柔和 dolce', '渐强 cresc.', '渐弱 dim.', '渐慢 rit.', '原速 a tempo', '自由 rubato', '保持延音', '轻柔指腹'];

 const html = `<div class="gtp-modal" id="gtpBeatTextModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? `Text Annotation · Bar ${cur.i + 1}, Beat ${beatNum}` : `拍点文字标注 · 第 ${cur.i + 1} 小节 第 ${beatNum} 拍`}</span>
   <input type="text" id="gtpBeatTextInput" class="gtp-input" maxlength="200" value="${uEsc(curRaw)}" placeholder="${en ? 'Expression, fingering note, lyric cue…' : '输入表情术语、奏法提示或歌词提示…'}"/>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Quick Expression Presets' : '常用演奏表情提示'}</span>
   <div class="gtp-pills">${presets.map(lbl => `<button type="button" class="gtp-pill${curRaw === lbl ? ' on' : ''}" data-bt-preset="${uEsc(lbl)}">${uEsc(lbl)}</button>`).join('')}</div>
  </div>
  <div class="gtp-row" style="justify-content:flex-end">
   <button type="button" class="gtp-pill" id="gtpBeatTextClear">${en ? 'Clear Annotation' : '清除标注'}</button>
  </div>
 </div>`;

 host.dialog(en ? 'Beat Text Annotation' : '拍点文字标注', html, en ? 'Save Text' : '保存标注', () => {
  const val = (document.getElementById('gtpBeatTextInput')?.value || '').trim().slice(0, 200);
  host.change(() => {
   if(val){
    b.annotations ??= {};
    b.annotations[x] = val;
   }else if(b.annotations){
    delete b.annotations[x];
    if(!Object.keys(b.annotations).length) delete b.annotations;
   }
  }, false);
  host.notify(val ? (en ? `Annotation saved: "${val}"` : `已保存拍点标注：「${val}」`) : (en ? 'Beat annotation cleared' : '已清除当前拍标注'));
 });

 const modal = document.getElementById('gtpBeatTextModal');
 const inp = document.getElementById('gtpBeatTextInput');
 modal?.addEventListener('click', ev => {
  const pb = ev.target.closest('[data-bt-preset]');
  if(pb && inp){
   inp.value = pb.dataset.btPreset;
   modal.querySelectorAll('[data-bt-preset]').forEach(el => el.classList.toggle('on', el === pb));
   inp.focus();
  }
 });
 document.getElementById('gtpBeatTextClear')?.addEventListener('click', () => {
  document.getElementById('popup')?.close();
  host.change(() => {
   if(b.annotations){
    delete b.annotations[x];
    if(!Object.keys(b.annotations).length) delete b.annotations;
   }
  }, false);
  host.notify(en ? 'Beat annotation cleared' : '已清除当前拍标注');
 });
 setTimeout(() => inp?.focus(), 0);
}


Object.assign(G, {
 openTimeSigDialog,
 renderSpiderCapoMarkup,
 bindSpiderCapoEditor,
 openTuningDialog,
 auditionPreviewPitch,
 openBarCapoDialog,
 openPegDetuneDialog,
 openSectionDialog,
 renderChordSVG,
 classifyChord,
 openChordDialog,
 computeBendYBounds,
 formatBendStepLabel,
 renderBendCurveSVG,
 openBendDialog,
 openGraceDialog,
 openAmModDialog,
 openBeatTextDialog,
});
})(typeof window !== 'undefined' ? window : globalThis);
