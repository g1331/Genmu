/* Genmu GTP Editor — Variant Popover Menu, Collapsible Palette & Mobile Touch Fret Pad */
;(function(global){
'use strict';

const G = (global.__genmuEditor = global.__genmuEditor || {});
const S = G.state;
const {
 STD_TUNING, DURATIONS, DOTTED_LENS, DOUBLE_DOTTED_LENS, TRIPLET_REV, QUINT_REV,
 DYNAMICS, PRIMARY_NH_FRETS, PALETTE_GROUPS, VARIANT_SPECS,
 AUTO_SHIFT_KEY, PAL_LABEL_KEY, PAL_FOLDED_KEY, DEFAULT_FOLDED_GROUPS, PALETTE_GROUP_IDS, TOUCH_PAD_KEY,
 uClamp, uClone, uEsc, isEn, renderPaletteIcon,
 getEffectiveCapoAt, getEffectiveTuningAt, makeColumn,
 colHasPitch, colIsDeadStroke, colIsBoardStroke, colIsOctaveHarmonic,
 getBeatAt, inferDenDots, getNoteAt, getNearby, getLinkKind, nearestDynamic,
 normalizeHost,
} = G;

function getPendingGridSpec(){
 return { ...S._pendingGridSpec };
}

function getCursorStateKey(host){
 const p = host?.getProject?.();
 const cur = host?.getPos?.();
 if(!p || !cur) return '';
 return `${p.activeTrack || 0}:${cur.i}:${cur.x}:${cur.s}:${p.bars?.length || 0}`;
}

function closeVariantMenu(restoreFocus = false){
 if(S._variantMenuAC){ S._variantMenuAC.abort(); S._variantMenuAC = null; }
 if(S._variantMenuEl){ S._variantMenuEl.remove(); S._variantMenuEl = null; }
 const prevAnchor = S._variantMenuAnchor;
 S._variantMenuAnchor = null;
 S._variantMenuStateKey = '';
 if(restoreFocus && prevAnchor && prevAnchor.isConnected && typeof prevAnchor.focus === 'function'){
  prevAnchor.focus();
 }
}

function getActiveVariantValue(host, act){
 const p = host.getProject(), cur = host.getPos();
 const b = p?.bars?.[cur?.i];
 if(!b) return null;
 const c = b.cols?.[cur.x] || null;
 const r = getBeatAt(b, cur.x);
 const f = c?.f?.[cur.s] ?? null;
 const fx = c?.fx?.[cur.s] || {};
 const rawLen = (r?.rest || r?.tie || (S.autoShift && r?.len)) ? r.len : (fx.len ?? (r?.len || host.getStep()));
 if(act === 'dot'){
  if(r?.dots === 2 || DOUBLE_DOTTED_LENS.includes(rawLen)) return 2;
  if(r?.dots === 1 || DOTTED_LENS.includes(rawLen)) return 1;
  return null;
 }
 if(act === 'triplet'){
  if(r?.tuplet === 6 || (!r && S._pendingGridSpec.len === rawLen && S._pendingGridSpec.tuplet === 6)) return 6;
  if(r?.tuplet === 5 || QUINT_REV[rawLen]) return 5;
  if(r?.tuplet === 3 || TRIPLET_REV[rawLen]) return 3;
  return null;
 }
 if(act === 'slideIn') return fx.entry || null;
 if(act === 'slideOut'){
  if(!fx.exit) return null;
  return (fx.slide || 0) > 0 ? 'outUp' : 'outDown';
 }
 if(act === 'vibrato'){
  if(c?.neckVib || fx.neckVib) return 'neck';
  if(fx.wideVib) return 'wide';
  if(fx.vib) return 'std';
  return null;
 }
 if(act === 'buzz') return (fx.buzzMode && fx.buzzMode !== 'off') ? fx.buzzMode : null;
 if(act === 'ah'){
  if(f == null || fx.tapH) return null;
  const open = (getEffectiveTuningAt(p, cur.i, cur.x, { settled: true })[cur.s] ?? STD_TUNING[cur.s]) + getEffectiveCapoAt(p, cur.i, cur.x)[cur.s];
  if(!(fx.harmonicType === 2 || colIsOctaveHarmonic(fx, open, f))) return null;
  if(typeof harmonicNodeOffset === 'function') return harmonicNodeOffset(fx, f, open);
  return fx.touch != null && fx.touch > f ? (fx.touch - f) : 12;
 }
 if(act === 'th'){
  if(!fx.tapH) return null;
  if(fx.beforeTH?.fret === 0) return f;
  if(fx.harmonicType === 2){
   const open = (getEffectiveTuningAt(p, cur.i, cur.x, { settled: true })[cur.s] ?? STD_TUNING[cur.s]) + getEffectiveCapoAt(p, cur.i, cur.x)[cur.s];
   return typeof harmonicNodeOffset === 'function' ? harmonicNodeOffset(fx, f, open) : (fx.touch != null && fx.touch > f ? (fx.touch - f) : 12);
  }
  return PRIMARY_NH_FRETS.includes(f) ? f : 12;
 }
 if(act === 'ras') return c?.roll || null;
 if(act === 'arpeggio') return (c?.arpeggio === 'down' || c?.arpeggio === 'up') ? c.arpeggio : null;
 if(act === 'golpe'){
  const hit = (b.sfx || []).find(se => se[0] === cur.x && se[1] === 'golpe');
  return hit ? (hit[3] === 1 ? 1 : 0) : null;
 }
 if(act === 'scrape'){
  const hit = (b.sfx || []).find(se => se[0] === cur.x && se[1] === 'scrape');
  return hit ? (hit[3] === 1 ? 1 : 0) : null;
 }
 if(act === 'accent'){
  const acc = fx.accent || 0;
  return acc >= 20 ? 'heavy' : acc > 5 ? 'normal' : null;
 }
 if(act === 'tremolo') return fx.tremolo || null;
 if(act === 'zone') return fx.zone || null;
 if(act === 'am'){
  if(!c?.am) return null;
  return c.mode === 'up' ? 'up' : c.mode === 'pick' ? 'pick' : 'down';
 }
 return null;
}

function openVariantMenu(anchorEl, rawHost, act){
 const spec = VARIANT_SPECS[act];
 if(!spec || typeof document === 'undefined') return false;
 closeVariantMenu();
 const host = normalizeHost(rawHost);
 const en = isEn();
 const curVal = getActiveVariantValue(host, act);
 const p = host.getProject(), cur = host.getPos();
 const curCol = p?.bars?.[cur?.i]?.cols?.[cur?.x] || null;
 const curFret = curCol?.f?.[cur?.s] ?? null;
 const curFx = curCol?.fx?.[cur?.s] || {};
 const isNatHarm = !!(curFx.pitch != null && curFx.harmonicType !== 2);

 const menu = document.createElement('div');
 menu.id = 'gtpVariantMenu';
 menu.className = 'gtp-var-menu';
 menu.setAttribute('role', 'menu');
 menu.setAttribute('aria-label', en ? spec.en : spec.zh);

 const head = document.createElement('div');
 head.className = 'gtp-var-head';
 head.innerHTML = `<span>${uEsc(en ? spec.en : spec.zh)}</span><small>${en ? 'Choose variant' : '选择变体'}</small>`;
 menu.append(head);

 const list = document.createElement('div');
 list.className = 'gtp-var-list';
 const amModTags = [];
 if(act === 'am' && curCol?.am){
  if(curCol.glance) amModTags.push(en ? 'Gl' : '轻');
  if(curCol.nearBridge) amModTags.push(en ? 'Br' : '桥');
  if(curCol.muteHigh) amModTags.push(en ? 'MH' : '闷高');
 }
 const optBtns = [];
 for(const opt of spec.options){
  const btn = document.createElement('button');
  btn.type = 'button';
  const isAmModOpt = act === 'am' && opt.v === 'mod';
  const isOptOn = isAmModOpt ? amModTags.length > 0 : (curVal === opt.v);
  btn.className = 'gtp-var-opt' + (isOptOn ? ' on' : '');
  if(isAmModOpt){
   btn.setAttribute('role', 'menuitem');
   if(amModTags.length) btn.dataset.amModActive = 'true';
  }else{
   btn.setAttribute('role', 'menuitemradio');
   btn.setAttribute('aria-checked', String(curVal === opt.v));
  }
  btn.dataset.varIdx = String(spec.options.indexOf(opt));
  let isDisabled = false;
  if(act === 'slideOut' && curFret != null){
   if(opt.v === 'outDown' && curFret <= 0) isDisabled = true;
   if(opt.v === 'outUp' && curFret >= 36) isDisabled = true;
  }else if(act === 'vibrato'){
   if((opt.v === 'std' || opt.v === 'wide') && (curFret == null || curFret <= 0 || isNatHarm)) isDisabled = true;
   if(opt.v === 'neck' && !(curCol && colHasPitch(curCol))) isDisabled = true;
  }
  btn.disabled = isDisabled;
  const subTagHtml = isAmModOpt && amModTags.length ? `<span class="gtp-var-sub">${uEsc(amModTags.join('/'))}</span>` : '';
  btn.innerHTML = `<span class="sym">${uEsc(opt.sym)}</span><span>${uEsc(en ? opt.en : opt.zh)}</span>${subTagHtml}`;
  btn.addEventListener('click', ev => {
   ev.stopPropagation();
   if(btn.disabled) return;
   S._lpConsumedBtn = null;
   closeVariantMenu();
   dispatchPaletteAction(host, act, { variant: opt.v });
   syncPalette(host);
  });
  list.append(btn);
  if(!isDisabled) optBtns.push(btn);
 }
 if(curVal != null){
  const offBtn = document.createElement('button');
  offBtn.type = 'button';
  offBtn.className = 'gtp-var-opt off-opt';
  offBtn.setAttribute('role', 'menuitem');
  offBtn.innerHTML = `<span class="sym">✕</span><span>${en ? 'Turn Off / Remove' : '关闭 / 取消'}</span>`;
  offBtn.addEventListener('click', ev => {
   ev.stopPropagation();
   S._lpConsumedBtn = null;
   closeVariantMenu();
   dispatchPaletteAction(host, act, { forceOff: true });
   syncPalette(host);
  });
  list.append(offBtn);
  optBtns.push(offBtn);
 }
 menu.append(list);
 document.body.append(menu);
 S._variantMenuEl = menu;
 S._variantMenuAnchor = anchorEl;
 S._variantMenuStateKey = getCursorStateKey(host);

 const rect = anchorEl.getBoundingClientRect();
 const mw = menu.offsetWidth || 190;
 const mh = menu.offsetHeight || 160;
 const vw = window.innerWidth || 1024;
 const vh = window.innerHeight || 768;
 const inBottomPad = !!(anchorEl.closest?.('#gtpTouchPad') || (!anchorEl.closest?.('#gtpPalette') && rect.bottom > vh * 0.72));
 let left, top;
 if(inBottomPad){
  left = uClamp(rect.left + rect.width / 2 - mw / 2, 8, Math.max(8, vw - mw - 8));
  top = rect.top - mh - 8;
  if(top < 8) top = Math.min(vh - mh - 8, rect.bottom + 8);
 }else{
  const palRect = anchorEl.closest?.('#gtpPalette')?.getBoundingClientRect();
  left = (palRect ? palRect.right : rect.right) + 6;
  if(left + mw > vw - 8) left = (palRect ? palRect.left : rect.left) - mw - 6;
  if(left < 8) left = uClamp(rect.left, 8, Math.max(8, vw - mw - 8));
  top = rect.top - 4;
  if(top + mh > vh - 10) top = Math.max(8, vh - mh - 10);
 }
 if(top < 8) top = 8;
 menu.style.left = `${Math.round(left)}px`;
 menu.style.top = `${Math.round(top)}px`;

 const openedAt = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
 const ac = new AbortController();
 S._variantMenuAC = ac;
 const sig = { signal: ac.signal };

 document.addEventListener('pointerdown', ev => {
  const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  if((now - openedAt) < 24 && anchorEl.contains(ev.target)) return;
  if(!menu.contains(ev.target)) closeVariantMenu();
 }, { capture: true, signal: ac.signal });

 document.addEventListener('keydown', ev => {
  if(!S._variantMenuEl || S._variantMenuEl !== menu) return;
  if(ev.key === 'Escape'){
   ev.preventDefault();
   ev.stopPropagation();
   closeVariantMenu(true);
   return;
  }
  if(!optBtns.length) return;
  const curIdx = optBtns.indexOf(document.activeElement);
  if(ev.key === 'ArrowDown'){
   ev.preventDefault();
   ev.stopPropagation();
   optBtns[(curIdx + 1) % optBtns.length].focus();
  }else if(ev.key === 'ArrowUp'){
   ev.preventDefault();
   ev.stopPropagation();
   optBtns[(curIdx <= 0 ? optBtns.length : curIdx) - 1].focus();
  }else if(ev.key === 'Home'){
   ev.preventDefault();
   ev.stopPropagation();
   optBtns[0].focus();
  }else if(ev.key === 'End'){
   ev.preventDefault();
   ev.stopPropagation();
   optBtns[optBtns.length - 1].focus();
  }
 }, { capture: true, signal: ac.signal });

 window.addEventListener('resize', () => closeVariantMenu(), sig);
 window.addEventListener('blur', () => closeVariantMenu(), sig);

 const initFocus = optBtns.find(b => b.getAttribute('aria-checked') === 'true') || optBtns.find(b => b.classList.contains('on')) || optBtns[0];
 if(initFocus && typeof initFocus.focus === 'function') initFocus.focus({ preventScroll: true });
 return true;
}


function loadFoldedGroups(){
 if(typeof localStorage !== 'undefined'){
  try{
   const raw = localStorage.getItem(PAL_FOLDED_KEY);
   if(raw != null){
    const parsed = JSON.parse(raw);
    if(Array.isArray(parsed)){
     return new Set(parsed.filter(id => typeof id === 'string' && PALETTE_GROUP_IDS.has(id)));
    }
   }
  }catch{}
 }
 return new Set(DEFAULT_FOLDED_GROUPS);
}

function saveFoldedGroups(set){
 if(typeof localStorage === 'undefined') return;
 try{
  localStorage.setItem(PAL_FOLDED_KEY, JSON.stringify([...set]));
 }catch{}
}

function getFoldedGroupSet(){
 if(!S._foldedGroups) S._foldedGroups = loadFoldedGroups();
 return S._foldedGroups;
}

function applyGroupFoldDOM(sec, folded){
 if(!sec) return;
 sec.classList.toggle('folded', folded);
 const gh = sec.querySelector('.gtp-pal-ghead');
 if(gh){
  gh.setAttribute('aria-expanded', String(!folded));
  const en = isEn();
  gh.title = folded ? (en ? 'Expand category' : '展开此分类') : (en ? 'Collapse category' : '折叠此分类');
  const chev = gh.querySelector('.gtp-pal-chev');
  if(chev) chev.textContent = folded ? '▸' : '▾';
 }
}

function setGroupFolded(groupId, folded){
 if(!PALETTE_GROUP_IDS.has(groupId)) return false;
 const set = getFoldedGroupSet();
 const next = !!folded;
 if(next) set.add(groupId);
 else set.delete(groupId);
 saveFoldedGroups(set);
 if(S._paletteEl){
  const sec = S._paletteEl.querySelector(`.gtp-pal-group[data-group="${groupId}"]`);
  applyGroupFoldDOM(sec, next);
 }
 return next;
}

function toggleGroupFolded(groupId){
 if(!PALETTE_GROUP_IDS.has(groupId)) return false;
 return setGroupFolded(groupId, !getFoldedGroupSet().has(groupId));
}

function getFoldedGroups(){
 return [...getFoldedGroupSet()];
}

function syncPaletteLabelModeDOM(){
 if(!S._paletteEl) return;
 const en = isEn();
 S._paletteEl.classList.toggle('icon-only', !S._paletteLabeled);
 S._paletteEl.classList.toggle('lang-en', en);
 const modeBtn = S._paletteEl.querySelector('[data-gtp-label-mode]');
 if(modeBtn){
  modeBtn.textContent = en ? (S._paletteLabeled ? 'Text' : 'Icon') : (S._paletteLabeled ? '图文' : '图标');
  modeBtn.setAttribute('aria-pressed', String(S._paletteLabeled));
  const tip = en
   ? (S._paletteLabeled ? 'Showing icon + label (click for compact icons only)' : 'Showing icons only (click to show technique labels)')
   : (S._paletteLabeled ? '当前：图标+文字（点击切换纯图标紧凑模式）' : '当前：纯图标（点击显示技巧短签）');
  modeBtn.title = tip;
  modeBtn.setAttribute('aria-label', tip);
 }
 S._paletteEl.querySelectorAll('.gtp-pal-grid').forEach(grid => {
  const cols = Number(S._paletteLabeled ? grid.dataset.labeledCols : grid.dataset.iconCols) || 4;
  grid.classList.toggle('cols-3', cols === 3);
  grid.classList.toggle('cols-4', cols !== 3);
 });
}

function setPaletteLabeled(labeled, persist = true){
 S._paletteLabeled = !!labeled;
 if(persist && typeof localStorage !== 'undefined'){
  try{ localStorage.setItem(PAL_LABEL_KEY, S._paletteLabeled ? 'labeled' : 'icons'); }catch{}
 }
 syncPaletteLabelModeDOM();
 return S._paletteLabeled;
}

function isPaletteLabeled(){
 return S._paletteLabeled;
}

function mountPalette(el, rawHost){
 if(!el) return null;
 S._defaultHost = rawHost || S._defaultHost;
 S._paletteEl = el;
 S._paletteButtons.clear();
 S._lastPaletteLang = null;
 S._foldedGroups = loadFoldedGroups();
 try{ S._paletteLabeled = localStorage.getItem(PAL_LABEL_KEY) !== 'icons'; }catch{}
 const en = isEn();

 el.classList.add('gtp-palette');
 el.classList.toggle('collapsed', S._paletteCollapsed);
 el.classList.toggle('icon-only', !S._paletteLabeled);
 el.classList.toggle('lang-en', en);

 const frag = document.createDocumentFragment();
 const head = document.createElement('div');
 head.className = 'gtp-pal-head';
 const collapseTip = S._paletteCollapsed
  ? (en ? 'Expand palette' : '展开技巧面板')
  : (en ? 'Collapse palette to icon rail' : '收起技巧面板，给乐谱留白');
 const modeTip = en
  ? (S._paletteLabeled ? 'Showing icon + label (click for compact icons only)' : 'Showing icons only (click to show technique labels)')
  : (S._paletteLabeled ? '当前：图标+文字（点击切换纯图标紧凑模式）' : '当前：纯图标（点击显示技巧短签）');
 const modeTxt = en ? (S._paletteLabeled ? 'Text' : 'Icon') : (S._paletteLabeled ? '图文' : '图标');
 head.innerHTML = `<span class="gtp-pal-title">${en ? 'Notation' : '记号面板'}</span><span class="gtp-pal-head-actions"><button type="button" class="gtp-pal-mode" data-gtp-label-mode aria-pressed="${S._paletteLabeled}" title="${uEsc(modeTip)}" aria-label="${uEsc(modeTip)}">${modeTxt}</button><button type="button" class="gtp-pal-toggle" data-gtp-collapse aria-expanded="${!S._paletteCollapsed}" title="${uEsc(collapseTip)}">${S._paletteCollapsed ? '»' : '«'}</button></span>`;
 frag.append(head);

 const body = document.createElement('div');
 body.className = 'gtp-pal-body';

 for(const grp of PALETTE_GROUPS){
  const folded = S._foldedGroups.has(grp.id);
  const sec = document.createElement('section');
  sec.className = 'gtp-pal-group' + (folded ? ' folded' : '');
  sec.dataset.group = grp.id;

  const gh = document.createElement('button');
  gh.type = 'button';
  gh.className = 'gtp-pal-ghead';
  gh.dataset.gtpGroupToggle = grp.id;
  gh.setAttribute('aria-expanded', String(!folded));
  gh.setAttribute('aria-controls', `gtp-pal-grid-${grp.id}`);
  gh.title = folded ? (en ? 'Expand category' : '展开此分类') : (en ? 'Collapse category' : '折叠此分类');
  gh.innerHTML = `<span class="gtp-pal-gtitle">${uEsc(en ? (grp.enTitle || grp.title) : grp.title)}</span><span class="gtp-pal-chev" aria-hidden="true">${folded ? '▸' : '▾'}</span>`;
  sec.append(gh);

  const grid = document.createElement('div');
  grid.id = `gtp-pal-grid-${grp.id}`;
  const labeledCols = grp.cols || 4;
  const iconCols = grp.iconCols || labeledCols;
  const effCols = S._paletteLabeled ? labeledCols : iconCols;
  grid.dataset.labeledCols = String(labeledCols);
  grid.dataset.iconCols = String(iconCols);
  grid.className = 'gtp-pal-grid' + (effCols === 3 ? ' cols-3' : ' cols-4');

  const sections = Array.isArray(grp.sections) && grp.sections.length
   ? grp.sections
   : [{ id: grp.id, title: '', enTitle: '', pureSymbol: !!grp.pureSymbol, isDyn: !!grp.isDyn, items: grp.items }];

  for(const sub of sections){
   if(sub.title){
    const sh = document.createElement('div');
    sh.className = 'gtp-pal-subhead';
    sh.dataset.subhead = sub.id;
    sh.dataset.zh = sub.title;
    sh.dataset.en = sub.enTitle || sub.title;
    sh.textContent = en ? (sub.enTitle || sub.title) : sub.title;
    grid.append(sh);
   }
   const isPure = sub.pureSymbol != null ? !!sub.pureSymbol : !!grp.pureSymbol;
   const isDyn = sub.isDyn != null ? !!sub.isDyn : !!grp.isDyn;
   for(const item of sub.items){
    const btn = document.createElement('button');
    btn.type = 'button';
    const showLbl = !isPure && !!item.lbl;
    const hasVar = !!VARIANT_SPECS[item.id];
    btn.className = 'gtp-pal-btn' + (isDyn ? ' dyn' : '') + (showLbl ? ' has-lbl' : '') + (hasVar ? ' has-variants' : '');
    btn.dataset.gtpAct = item.id;
    btn.dataset.gtpTip = item.tip;
    btn.dataset.gtpTipEn = item.enTip || item.tip;
    if(sub.id) btn.dataset.gtpSub = sub.id;
    const initTip = en ? (item.enTip || item.tip) : item.tip;
    btn.title = initTip;
    btn.setAttribute('aria-label', initTip);
    const badgeHtml = hasVar ? '<span class="gtp-var-badge" hidden></span>' : '';
    if(showLbl){
     btn.dataset.gtpLbl = item.lbl;
     btn.dataset.gtpLblEn = item.enLbl || item.lbl;
     btn.innerHTML = `${renderPaletteIcon(item.id)}<span class="lbl">${uEsc(en ? (item.enLbl || item.lbl) : item.lbl)}</span>${badgeHtml}`;
    }else{
     btn.innerHTML = `${renderPaletteIcon(item.id)}${badgeHtml}`;
    }
    S._paletteButtons.set(item.id, btn);
    grid.append(btn);
   }
  }
  sec.append(grid);
  body.append(sec);
 }
 frag.append(body);
 el.replaceChildren(frag);

 // Long-press (360ms, touch or mouse) on any multi-variant button opens #gtpVariantMenu
 if(el._gtpLongPressDown) el.removeEventListener('pointerdown', el._gtpLongPressDown);
 if(el._gtpLongPressMove) el.removeEventListener('pointermove', el._gtpLongPressMove);
 if(el._gtpLongPressUp) el.removeEventListener('pointerup', el._gtpLongPressUp);
 if(el._gtpLongPressCancel) el.removeEventListener('pointercancel', el._gtpLongPressCancel);
 let _lpTimer = null, _lpBtn = null, _lpX = 0, _lpY = 0;
 const cancelPalLp = () => { if(_lpTimer){ clearTimeout(_lpTimer); _lpTimer = null; } _lpBtn = null; };
 el._gtpLongPressDown = ev => {
  cancelPalLp();
  S._lpConsumedBtn = null;
  if(ev.button && ev.button !== 0) return;
  const btn = ev.target.closest('[data-gtp-act]');
  if(!btn || !VARIANT_SPECS[btn.dataset.gtpAct]) return;
  _lpBtn = btn; _lpX = ev.clientX; _lpY = ev.clientY;
  _lpTimer = setTimeout(() => {
   const target = _lpBtn;
   _lpTimer = null; _lpBtn = null;
   if(!target) return;
   S._lpConsumedBtn = target;
   openVariantMenu(target, rawHost, target.dataset.gtpAct);
  }, 360);
 };
 el._gtpLongPressMove = ev => {
  if(!_lpTimer) return;
  if(Math.hypot(ev.clientX - _lpX, ev.clientY - _lpY) > 8) cancelPalLp();
 };
 el._gtpLongPressUp = cancelPalLp;
 el._gtpLongPressCancel = cancelPalLp;
 el.addEventListener('pointerdown', el._gtpLongPressDown);
 el.addEventListener('pointermove', el._gtpLongPressMove);
 el.addEventListener('pointerup', el._gtpLongPressUp);
 el.addEventListener('pointercancel', el._gtpLongPressCancel);

 // Single delegated click handler (replace previous if remounted)
 if(el._gtpClickHandler) el.removeEventListener('click', el._gtpClickHandler);
 el._gtpClickHandler = ev => {
  if(S._lpConsumedBtn && S._lpConsumedBtn.contains(ev.target)){
   S._lpConsumedBtn = null;
   return;
  }
  S._lpConsumedBtn = null;
  const modeBtn = ev.target.closest('[data-gtp-label-mode]');
  if(modeBtn){
   if(ev.detail > 0) modeBtn.blur();
   setPaletteLabeled(!S._paletteLabeled, true);
   return;
  }
  const collapseBtn = ev.target.closest('[data-gtp-collapse]');
  if(collapseBtn){
   if(ev.detail > 0) collapseBtn.blur();
   setPaletteCollapsed(!S._paletteCollapsed);
   return;
  }
  const groupBtn = ev.target.closest('[data-gtp-group-toggle]');
  if(groupBtn){
   groupBtn.blur();
   toggleGroupFolded(groupBtn.dataset.gtpGroupToggle);
   return;
  }
  const btn = ev.target.closest('[data-gtp-act]');
  if(!btn) return;
  btn.blur(); // Return keyboard flow immediately to the score
  const act = btn.dataset.gtpAct;
  if(ev.altKey && VARIANT_SPECS[act]){
   openVariantMenu(btn, rawHost, act);
   return;
  }
  const host = normalizeHost(rawHost);
  dispatchPaletteAction(host, act, { shiftKey: !!ev.shiftKey });
 };
 el.addEventListener('click', el._gtpClickHandler);

 // Right-click opens variant menu for multi-variant buttons, or removes non-variant techniques
 if(el._gtpContextHandler) el.removeEventListener('contextmenu', el._gtpContextHandler);
 el._gtpContextHandler = ev => {
  if(S._lpConsumedBtn && S._lpConsumedBtn.contains(ev.target)){ ev.preventDefault(); return; }
  const btn = ev.target.closest('[data-gtp-act]');
  if(!btn) return;
  const act = btn.dataset.gtpAct;
  if(VARIANT_SPECS[act]){
   ev.preventDefault();
   btn.blur();
   openVariantMenu(btn, rawHost, act);
   return;
  }
  if(act === 'bar:text'){
   ev.preventDefault();
   btn.blur();
   dispatchPaletteAction(normalizeHost(rawHost), 'bar:text', { forceOff: true });
   return;
  }
  if(act.startsWith('dur:') || act.startsWith('dyn:') || act.startsWith('bar:') || act === 'clearFx') return;
  ev.preventDefault();
  btn.blur();
  const host = normalizeHost(rawHost);
  dispatchPaletteAction(host, act, { forceOff: true });
 };
 el.addEventListener('contextmenu', el._gtpContextHandler);

 syncPalette(rawHost);
 return el;
}

function setPaletteCollapsed(collapsed){
 S._paletteCollapsed = !!collapsed;
 if(!S._paletteEl) return;
 S._paletteEl.classList.toggle('collapsed', S._paletteCollapsed);
 const btn = S._paletteEl.querySelector('[data-gtp-collapse]');
 if(btn){
  const en = isEn();
  btn.textContent = S._paletteCollapsed ? '»' : '«';
  btn.setAttribute('aria-expanded', String(!S._paletteCollapsed));
  btn.title = S._paletteCollapsed
   ? (en ? 'Expand palette' : '展开技巧面板')
   : (en ? 'Collapse palette to icon rail' : '收起技巧面板，给乐谱留白');
 }
}

function dispatchPaletteAction(host, act, opts){
 if(act === 'autoShift'){
  S.autoShift = !opts.forceOff && !S.autoShift;
  try{ localStorage.setItem(AUTO_SHIFT_KEY, S.autoShift ? 'on' : 'off'); }catch{}
  host.redraw();
  syncPalette(host);
  host.notify(isEn() ? (S.autoShift ? 'Auto shift on' : 'Auto shift off') : (S.autoShift ? '自动顺延已开启' : '自动顺延已关闭'));
 }else if(act.startsWith('dur:')){
  G.setDuration(host, Number(act.slice(4)));
 }else if(act.startsWith('dyn:')){
  G.setDynamic(host, Number(act.slice(4)));
 }else if(act === 'bar:add'){
  host.addBar();
 }else if(act === 'bar:copy'){
  host.copyBar();
 }else if(act === 'bar:delete'){
  host.deleteBar();
 }else if(act === 'bar:timeSig'){
  G.openTimeSigDialog(host);
 }else if(act === 'bar:section'){
  G.openSectionDialog(host);
 }else if(act === 'bar:tuning'){
  G.openTuningDialog(host);
 }else if(act === 'bar:capo'){
  G.openBarCapoDialog(host);
 }else if(act === 'bar:detune'){
  G.openPegDetuneDialog(host);
 }else if(act === 'bar:chord'){
  G.openChordDialog(host);
 }else if(act === 'bar:text'){
  if(opts?.forceOff){
   const p = host.getProject(), cur = host.getPos();
   const b = p?.bars?.[cur?.i];
   if(b?.annotations?.[cur.x]){
    host.change(() => {
     delete b.annotations[cur.x];
     if(!Object.keys(b.annotations).length) delete b.annotations;
    }, false);
    host.notify(isEn() ? 'Beat annotation cleared' : '已清除当前拍标注');
   }
  }else{
   G.openBeatTextDialog(host);
  }
 }else{
  host.applyTechnique(act, opts);
 }
}

function syncPalette(rawHost){
 if(!S._paletteEl || !S._paletteButtons.size) return;
 const host = normalizeHost(rawHost);
 if(S._variantMenuEl && S._variantMenuStateKey && getCursorStateKey(host) !== S._variantMenuStateKey){
  closeVariantMenu();
 }
 const p = host.getProject();
 const cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars[cur.i];
 if(!b) return;
 const c = b.cols?.[cur.x] || null;
 const r = getBeatAt(b, cur.x);
 const f = c?.f?.[cur.s] ?? null;
 const fx = c?.fx?.[cur.s] || {};
 const barCapos = getEffectiveCapoAt(p, cur.i, cur.x);
 const barTuning = getEffectiveTuningAt(p, cur.i, cur.x, { settled: true });
 const open = (barTuning[cur.s] ?? STD_TUNING[cur.s]) + barCapos[cur.s];
 const isRest = !!(r?.rest && !colHasPitch(c));
 const isTie = !!(r?.tie && !colHasPitch(c));

 // Effective duration
 const rawLen = (isRest || isTie || (S.autoShift && r?.len)) ? r.len : (fx.len ?? (r?.len || host.getStep()));
 const activeTuplet = (r?.tuplet && r.tuplet > 1) ? r.tuplet : ((!r && S._pendingGridSpec.len === rawLen && S._pendingGridSpec.tuplet) ? S._pendingGridSpec.tuplet : (QUINT_REV[rawLen] ? 5 : TRIPLET_REV[rawLen] ? 3 : 0));
 const isTriplet = activeTuplet > 1;
 const activeDots = r?.dots > 0 ? r.dots : (DOUBLE_DOTTED_LENS.includes(rawLen) ? 2 : DOTTED_LENS.includes(rawLen) ? 1 : 0);
 const isDot = activeDots > 0;
 let baseLen = rawLen;
 if(QUINT_REV[baseLen]) baseLen = QUINT_REV[baseLen];
 else if(TRIPLET_REV[baseLen]) baseLen = TRIPLET_REV[baseLen];
 else if(activeDots === 2) baseLen = Math.round(baseLen * 4 / 7);
 else if(activeDots === 1) baseLen = Math.round(baseLen * 2 / 3);
 // Snap baseLen to nearest canonical duration
 let activeDur = DURATIONS.reduce((best, d) => Math.abs(d - baseLen) < Math.abs(best - baseLen) ? d : best, 480);

 const n = getNoteAt(p, cur.i, cur.x, cur.s);
 const next = getNearby(p, n, 1);
 const prev = getNearby(p, n, -1);
 const lKind = getLinkKind(n, next);
 const prevKind = prev && !prev.fx.exit ? getLinkKind(prev, n) : '';
 const dyn = nearestDynamic(c?.v ?? (typeof defaultV !== 'undefined' ? defaultV : 76));
 const hasColTapH = !!(c?.tapH || Object.values(c?.fx || {}).some(v => v?.tapH));
 const isPmHit = h => typeof _normGpHitKind === 'function'
  ? _normGpHitKind(h, p.pmBass) === 'pm'
  : (h[2] === 'pm' || (p.pmBass && (!h[2] || h[2] === 'body') && h[3] == null));
 const hasPmHit = !!b.hits?.some(h => h[0] === cur.x && isPmHit(h));
 const hasBodyHit = !!b.hits?.some(h => h[0] === cur.x && !isPmHit(h));
 const curSfx = (b.sfx || []).filter(se => se[0] === cur.x);
 const chordCount = c ? c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length : 0;

 const activeMap = {
  autoShift: S.autoShift,
  ['dur:' + activeDur]: true,
  dot: isDot,
  triplet: isTriplet,
  rest: isRest,
  letRing: !!(isTie || fx.naturalLength || fx.hold === 'hold'),
  ['dyn:' + dyn.v]: true,
  hp: lKind === 'hammer' || lKind === 'pull' || prevKind === 'hammer' || prevKind === 'pull' || fx.link === 'hammer' || fx.link === 'pull',
  slideLegato: lKind === 'slide' || prevKind === 'slide',
  slideShift: lKind === 'shift' || prevKind === 'shift',
  slideIn: !!fx.entry,
  slideOut: !!fx.exit,
  vibrato: !!(fx.vib || fx.wideVib || fx.neckVib || c?.neckVib),
  bend: !!(Array.isArray(fx.bend) && fx.bend.length >= 2),
  grace: !!(fx.grace && Number.isInteger(fx.grace.fret)),
  lht: fx.link === 'tap',
  dead: !!fx.dead,
  palmMute: !!(c && f != null && !fx.dead && (fx.mute || c.mode === 'mute')),
  buzz: !!(fx.buzzMode && fx.buzzMode !== 'off'),
  nh: !!(fx.pitch != null && !fx.tapH && fx.harmonicType !== 2),
  ah: !!(f != null && !fx.tapH && (fx.harmonicType === 2 || colIsOctaveHarmonic(fx, open, f))),
  th: f != null ? (typeof isStringTapH === 'function' ? isStringTapH(c, cur.s) : !!fx.tapH) : hasColTapH,
  ras: !!c?.roll,
  down: !!(c && !c.am && !c.arpeggio && c.mode === 'down'),
  up: !!(c && !c.am && !c.arpeggio && c.mode === 'up'),
  arpeggio: !!(c && chordCount >= 2 && (c.arpeggio === 'down' || c.arpeggio === 'up')),
  am: !!c?.am,
  amDown: !!(c?.am && c.mode === 'down'),
  amUp: !!(c?.am && c.mode === 'up'),
  amMod: !!(c?.am && (c.glance || c.nearBridge || c.muteHigh)),
  tambora: !!c?.tambora,
  rht: f != null
   ? (typeof isStringRightTap === 'function' ? isStringRightTap(c, cur.s) : !!(fx.rightTap || c?.rightTap))
   : (typeof hasAnyRightTap === 'function' ? hasAnyRightTap(c) : !!c?.rightTap),
  ta: !!c?.thumb,
  boardSlap: colIsBoardStroke(c),
  pm: hasPmHit,
  hitDialog: hasBodyHit,
  lightMute: !!(c && c.returnStyle === 'light' && colIsDeadStroke(c)),
  golpe: curSfx.some(se => se[1] === 'golpe'),
  bodyBrush: curSfx.some(se => se[1] === 'brush'),
  scrape: curSfx.some(se => se[1] === 'scrape'),
  choke: curSfx.some(se => se[1] === 'choke'),
  muteStop: !colHasPitch(c) && !!(Array.isArray(b.stops) && b.stops.includes(cur.x)),
  staccato: !!fx.short,
  accent: !!(fx.accent > 5),
  ghost: !!(fx.accent < -5),
  tremolo: !!(fx.tremolo >= 1 || (f == null && c && Object.values(c.fx || {}).some(v => v?.tremolo >= 1))),
  wideVib: !!fx.wideVib,
  neckVib: !!(c?.neckVib || fx.neckVib),
  catchBrush: !!c?.catchBrush,
  clearTop: !!c?.clearTop,
  snap: !!fx.snap,
  nailClick: !!fx.nailClick,
  zone: !!fx.zone,
  'bar:capo': b.capo != null || !!(Array.isArray(b.capoChanges) && b.capoChanges.length),
  'bar:detune': !!(Array.isArray(b.tuningChanges) && b.tuningChanges.length),
  'bar:text': !!(b.annotations?.[cur.x] && String(b.annotations[cur.x]).replace(/(?:^|\s*·?\s*)小轮扫[2345](?=\s|$|·)/g, '').trim()),
 };

 const toggleClearable = new Set([
  'dot', 'triplet', 'rest', 'letRing',
  'hp', 'slideLegato', 'slideShift', 'slideIn', 'slideOut', 'vibrato', 'lht', 'dead', 'palmMute', 'buzz',
  'nh', 'ah', 'th', 'ras', 'down', 'up', 'arpeggio', 'am', 'amDown', 'amUp', 'tambora', 'rht', 'ta', 'boardSlap', 'pm', 'lightMute',
  'golpe', 'bodyBrush', 'scrape', 'choke', 'muteStop',
  'staccato', 'accent', 'ghost', 'tremolo', 'wideVib', 'neckVib', 'catchBrush', 'clearTop', 'snap', 'nailClick', 'zone',
 ]);
 const hasAnyFx = [
  'letRing', 'hp', 'slideLegato', 'slideShift', 'slideIn', 'slideOut', 'vibrato', 'bend', 'grace', 'lht', 'dead', 'palmMute', 'buzz',
  'nh', 'ah', 'th', 'ras', 'down', 'up', 'arpeggio', 'am', 'amDown', 'amUp', 'amMod', 'tambora', 'rht', 'ta', 'boardSlap', 'pm', 'hitDialog', 'lightMute',
  'golpe', 'bodyBrush', 'scrape', 'choke', 'muteStop',
  'staccato', 'accent', 'ghost', 'tremolo', 'wideVib', 'neckVib', 'catchBrush', 'clearTop', 'snap', 'nailClick', 'zone',
 ].some(k => activeMap[k]);
 const needsNote = new Set(['hp', 'slideLegato', 'slideShift', 'slideIn', 'slideOut', 'vibrato', 'bend', 'grace', 'lht', 'dead', 'palmMute', 'buzz', 'nh', 'ah', 'staccato', 'accent', 'ghost', 'tremolo', 'wideVib', 'snap', 'nailClick', 'zone']);
 const en = isEn();
 const langChanged = S._lastPaletteLang !== en;
 if(langChanged){
  S._lastPaletteLang = en;
  const palTitle = S._paletteEl.querySelector('.gtp-pal-title');
  if(palTitle) palTitle.textContent = en ? 'Notation' : '记号面板';
  syncPaletteLabelModeDOM();
  const foldedSet = getFoldedGroupSet();
  S._paletteEl.querySelectorAll('.gtp-pal-ghead[data-gtp-group-toggle]').forEach(gh => {
   const gid = gh.dataset.gtpGroupToggle;
   const isFolded = foldedSet.has(gid);
   const grp = PALETTE_GROUPS.find(g => g.id === gid);
   const gtitle = gh.querySelector('.gtp-pal-gtitle');
   if(grp && gtitle) gtitle.textContent = en ? (grp.enTitle || grp.title) : grp.title;
   gh.title = isFolded ? (en ? 'Expand category' : '展开此分类') : (en ? 'Collapse category' : '折叠此分类');
  });
  S._paletteEl.querySelectorAll('.gtp-pal-subhead[data-zh]').forEach(sh => {
   sh.textContent = en ? (sh.dataset.en || sh.dataset.zh) : sh.dataset.zh;
  });
  const collapseBtn = S._paletteEl.querySelector('[data-gtp-collapse]');
  if(collapseBtn){
   collapseBtn.title = S._paletteCollapsed
    ? (en ? 'Expand palette' : '展开技巧面板')
    : (en ? 'Collapse palette to icon rail' : '收起技巧面板，给乐谱留白');
  }
 }
 for(const [id, btn] of S._paletteButtons){
  const on = !!activeMap[id];
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', String(on));
  if(langChanged){
   const lblEl = btn.querySelector('.lbl');
   if(lblEl && btn.dataset.gtpLbl){
    lblEl.textContent = en ? (btn.dataset.gtpLblEn || btn.dataset.gtpLbl) : btn.dataset.gtpLbl;
   }
  }
  if(id === 'clearFx'){
   btn.classList.toggle('dimmed', !hasAnyFx);
  }else if(id === 'muteStop'){
   btn.classList.toggle('dimmed', colHasPitch(c));
  }else{
   btn.classList.toggle('dimmed', f == null && needsNote.has(id) && !on);
  }
  const vSpec = VARIANT_SPECS[id];
  if(vSpec){
   const badgeEl = btn.querySelector('.gtp-var-badge');
   if(badgeEl){
    const curV = on ? getActiveVariantValue(host, id) : null;
    const matchOpt = curV != null ? vSpec.options.find(o => o.v === curV) : null;
    let badgeTxt = matchOpt ? (en ? (matchOpt.enBadge ?? matchOpt.badge ?? '') : (matchOpt.badge || '')) : '';
    if(id === 'am' && on && c && (c.glance || c.nearBridge || c.muteHigh)){
     badgeTxt = (badgeTxt || '↓') + '+';
    }
    badgeEl.textContent = badgeTxt;
    badgeEl.hidden = !badgeTxt;
   }
  }
  const baseTip = en ? (btn.dataset.gtpTipEn || btn.dataset.gtpTip || '') : (btn.dataset.gtpTip || '');
  let finalTip = baseTip;
  if(vSpec && !/长按|Alt\+|Hold|右键|Right-Click/i.test(finalTip)){
   finalTip += en ? ' · Hold, Right-Click or Alt+Click for variants' : ' · 长按、右键或 Alt+点击选择变体';
  }
  if(toggleClearable.has(id) && on){
   finalTip += (en ? ' · Click again to remove' : ' · 再次点击取消');
  }else if(id === 'hitDialog' && on){
   finalTip += (en ? ' · Right-click to remove' : ' · 右键直接移除');
  }
  if(finalTip){
   btn.title = finalTip;
   btn.setAttribute('aria-label', finalTip);
  }
 }
 if(S._touchPadEl) syncTouchPad(host, activeMap);
}


function isCoarseTouchEnv(){
 try{
  return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
 }catch(_){
  return false;
 }
}

S._touchRepeatPointerId = null;

function stopTouchRepeat(){
 if(S._touchRepeatDelay){ clearTimeout(S._touchRepeatDelay); S._touchRepeatDelay = null; }
 if(S._touchRepeatInterval){ clearInterval(S._touchRepeatInterval); S._touchRepeatInterval = null; }
 S._touchRepeatPointerId = null;
}

function setTouchRangeMode(on){
 S._touchRangeLatch = !!on;
 global.__genmuTouchRangeLatch = S._touchRangeLatch;
 const btn = S._touchPadEl?.querySelector('[data-tp-act="range"]');
 if(btn){
  btn.classList.toggle('on', S._touchRangeLatch);
  btn.setAttribute('aria-pressed', String(S._touchRangeLatch));
 }
 return S._touchRangeLatch;
}

function isTouchRangeMode(){
 return S._touchRangeLatch;
}

function isTouchPadSuppressed(){
 if(typeof document === 'undefined' || !document.body) return true;
 const cl = document.body.classList;
 return cl.contains('homing') || cl.contains('showcasing') || cl.contains('scoreReading') || cl.contains('reading') || cl.contains('standLocked');
}

function applyTouchPadVisibility(){
 const visible = S._touchPadOpen && !isTouchPadSuppressed();
 if(!visible){
  stopTouchRepeat();
  if(S._touchRangeLatch) setTouchRangeMode(false);
 }
 if(S._touchPadEl){
  S._touchPadEl.hidden = !visible;
 }
 if(typeof document !== 'undefined' && document.body){
  document.body.classList.toggle('touchPadOpen', visible);
  const toggleBtn = document.getElementById('toggleTouchPad');
  if(toggleBtn){
   toggleBtn.classList.toggle('on', S._touchPadOpen);
   toggleBtn.setAttribute('aria-pressed', String(S._touchPadOpen));
  }
 }
}

function toggleDeadAtCursor(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return false;
 const tr = typeof activeTrackOf === 'function' ? activeTrackOf(p) : null;
 if(tr && tr.kind === 'percussion'){
  host.notify(isEn() ? 'Dead note × applies to guitar tracks' : '闷音 × 仅适用于吉他音轨');
  return false;
 }
 const b = p.bars?.[cur.i];
 if(!b) return false;
 const col = b.cols?.[cur.x];
 if(col && col.f?.[cur.s] != null){
  host.applyTechnique('dead', {});
  return true;
 }
 // Atomic single-undo dead-note insertion on empty cell (no open-string pitch audition)
 host.change(() => {
  const c = b.cols[cur.x] ??= makeColumn('pick', 76);
  c.f[cur.s] = 0;
  c.fx ??= {};
  c.fx[cur.s] = { ...(c.fx[cur.s] || {}), dead: true };
 }, true);
 host.audition(b.cols[cur.x], false);
 return true;
}

function setTouchPadOpen(open, persist = true){
 S._touchPadOpen = !!open;
 if(persist){
  try{ localStorage.setItem(TOUCH_PAD_KEY, S._touchPadOpen ? 'open' : 'closed'); }catch(_){}
 }
 applyTouchPadVisibility();
 if(S._touchPadOpen && S._defaultHost) syncTouchPad(S._defaultHost);
 return S._touchPadOpen;
}

function isTouchPadOpen(){
 return S._touchPadOpen;
}

function syncTouchPad(rawHost, activeMap){
 if(!S._touchPadEl) return;
 applyTouchPadVisibility();
 const host = normalizeHost(rawHost);
 if(!activeMap && S._paletteEl && S._paletteButtons.size){
  syncPalette(host);
  return;
 }
 const p = host.getProject();
 const cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const b = p.bars?.[cur.i];
 const tr = typeof activeTrackOf === 'function' ? activeTrackOf(p) : null;
 const isPerc = !!(tr && tr.kind === 'percussion');
 const c = b?.cols?.[cur.x] || null;
 const f = c?.f?.[cur.s] ?? null;
 const fx = c?.fx?.[cur.s] || {};
 const pending = isPerc ? '' : (typeof global.genmuFretInput?.getPendingDigits === 'function' ? global.genmuFretInput.getPendingDigits() : '');

 const locEl = S._touchPadEl.querySelector('[data-tp-loc]');
 if(locEl){
  if(isPerc){
   locEl.textContent = en
    ? `Bar ${cur.i + 1} · Lane ${cur.s + 1} (Perc)`
    : `第 ${cur.i + 1} 小节 · 通道 ${cur.s + 1}（打击乐）`;
  }else{
   let shownFret = f;
   if(f != null && !fx.dead && host.getView?.()?.absoluteFrets){
    const capos = getEffectiveCapoAt(p, cur.i, cur.x);
    if(capos[cur.s] > 0) shownFret = f + capos[cur.s];
   }
   const fretTxt = fx.dead ? '×' : (shownFret != null ? (en ? `F${shownFret}` : `${shownFret}品`) : '—');
   const pendTxt = pending ? ` [${pending}_]` : '';
   locEl.textContent = en
    ? `Bar ${cur.i + 1} · S${cur.s + 1} ${fretTxt}${pendTxt}`
    : `第 ${cur.i + 1} 小节 · ${cur.s + 1}弦 ${fretTxt}${pendTxt}`;
  }
 }
 const guitarOnlyActs = ['dead', 'tie', 'hp', 'slideLegato', 'down', 'up', 'pm', 'boardSlap'];
 for(const gAct of guitarOnlyActs){
  const gb = S._touchPadEl.querySelector(`[data-tp-act="${gAct}"]`);
  if(gb) gb.disabled = isPerc;
 }

 // Update localized labels
 const labels = en ? {
  range: 'Range', insp: 'Insp', hide: 'Hide', dead: '×', erase: '⌫', rest: 'Rest', tie: 'Tie',
  up: 'Str▲', down: 'Str▼', left: '◀Beat', right: 'Beat▶', addBar: '+Bar',
  hp: 'H/P', slide: 'Slide', strumD: '↓Strum', strumU: '↑Strum', pm: 'PM', slap: 'Slap',
 } : {
  range: '框选', insp: '属性', hide: '收起', dead: '×', erase: '⌫', rest: '休止', tie: '延音',
  up: '弦▲', down: '弦▼', left: '◀拍', right: '拍▶', addBar: '+小节',
  hp: 'H/P', slide: '滑', strumD: '↓扫', strumU: '↑扫', pm: 'PM', slap: '拍板',
 };
 S._touchPadEl.setAttribute('aria-label', en ? 'Touch Fret Keypad' : '触屏品位键盘');
 S._touchPadEl.querySelectorAll('[data-tp-label]').forEach(el => {
  const k = el.dataset.tpLabel;
  if(labels[k]) el.textContent = labels[k];
 });

 const map = activeMap || {};
 const syncAct = (sel, isOn) => {
  const el = S._touchPadEl.querySelector(sel);
  if(!el) return;
  el.classList.toggle('on', !!isOn);
  el.setAttribute('aria-pressed', String(!!isOn));
 };
 syncAct('[data-tp-act="range"]', S._touchRangeLatch);
 if(activeMap){
  syncAct('[data-tp-act="dead"]', !!fx.dead);
  syncAct('[data-tp-act="tie"]', !!map.letRing);
  syncAct('[data-tp-act="rest"]', !!map.rest);
  syncAct('[data-tp-act="dur:960"]', !!map['dur:960']);
  syncAct('[data-tp-act="dur:480"]', !!map['dur:480']);
  syncAct('[data-tp-act="dur:240"]', !!map['dur:240']);
  syncAct('[data-tp-act="dur:120"]', !!map['dur:120']);
  syncAct('[data-tp-act="dot"]', !!map.dot);
  syncAct('[data-tp-act="triplet"]', !!map.triplet);
  const tpDotBtn = S._touchPadEl.querySelector('[data-tp-act="dot"]');
  if(tpDotBtn) tpDotBtn.textContent = getActiveVariantValue(host, 'dot') === 2 ? '..' : '.';
  const tpTripBtn = S._touchPadEl.querySelector('[data-tp-act="triplet"]');
  if(tpTripBtn){
   const tv = getActiveVariantValue(host, 'triplet');
   tpTripBtn.textContent = tv === 5 ? '5' : tv === 6 ? '6' : '3';
  }
  syncAct('[data-tp-act="hp"]', !!map.hp);
  syncAct('[data-tp-act="slideLegato"]', !!map.slideLegato);
  syncAct('[data-tp-act="down"]', !!map.down);
  syncAct('[data-tp-act="up"]', !!map.up);
  syncAct('[data-tp-act="pm"]', !!map.pm);
  syncAct('[data-tp-act="boardSlap"]', !!map.boardSlap);
 }
}

function mountTouchPad(rawHost){
 if(typeof document === 'undefined') return null;
 S._defaultHost = rawHost;
 let el = document.getElementById('gtpTouchPad');
 if(!el){
  el = document.createElement('section');
  el.id = 'gtpTouchPad';
  el.className = 'gtpTouchPad';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', isEn() ? 'Touch Fret Keypad' : '触屏品位键盘');
  const scorePanel = document.getElementById('scorePanel');
  const statusBar = document.getElementById('statusBar');
  if(scorePanel && statusBar && statusBar.parentNode === scorePanel){
   scorePanel.insertBefore(el, statusBar);
  }else{
   document.body.appendChild(el);
  }
 }
 S._touchPadEl = el;

 el.innerHTML = `
  <div class="tpHead">
   <span class="tpLoc mono" data-tp-loc>第 1 小节 · 1弦 —</span>
   <div class="tpHeadBtns">
    <button type="button" class="tpChip" data-tp-act="range" aria-pressed="false" data-tp-label="range">框选</button>
    <button type="button" class="tpChip" data-tp-act="insp" data-tp-label="insp">属性</button>
    <button type="button" class="tpChip" data-tp-act="hide" data-tp-label="hide">收起</button>
   </div>
  </div>
  <div class="tpRow tpDigitsRow">
   ${[0,1,2,3,4,5,6,7,8,9].map(d => `<button type="button" class="tpKey tpDigit" data-tp-digit="${d}">${d}</button>`).join('')}
   <button type="button" class="tpKey tpAction" data-tp-act="dead" aria-pressed="false" data-tp-label="dead">×</button>
   <button type="button" class="tpKey tpAction" data-tp-act="erase" data-tp-label="erase">⌫</button>
   <button type="button" class="tpKey tpAction" data-tp-act="tie" aria-pressed="false" data-tp-label="tie">延音</button>
   <button type="button" class="tpKey tpAction" data-tp-act="rest" aria-pressed="false" data-tp-label="rest">休止</button>
  </div>
  <div class="tpRow tpToolsRow">
   <div class="tpGroup tpNavGroup">
    <button type="button" class="tpKey tpNav" data-tp-nav="-1,0" data-tp-label="left">◀拍</button>
    <button type="button" class="tpKey tpNav" data-tp-nav="1,0" data-tp-label="right">拍▶</button>
    <button type="button" class="tpKey tpNav" data-tp-nav="0,-1" data-tp-label="up">弦▲</button>
    <button type="button" class="tpKey tpNav" data-tp-nav="0,1" data-tp-label="down">弦▼</button>
    <button type="button" class="tpKey tpNav" data-tp-act="bar:add" data-tp-label="addBar">+小节</button>
   </div>
   <div class="tpGroup tpDurGroup">
    <button type="button" class="tpKey tpMini" data-tp-act="dur:960" aria-pressed="false">1/4</button>
    <button type="button" class="tpKey tpMini" data-tp-act="dur:480" aria-pressed="false">1/8</button>
    <button type="button" class="tpKey tpMini" data-tp-act="dur:240" aria-pressed="false">1/16</button>
    <button type="button" class="tpKey tpMini" data-tp-act="dur:120" aria-pressed="false">1/32</button>
    <button type="button" class="tpKey tpMini has-variants" data-tp-act="dot" aria-pressed="false">.</button>
    <button type="button" class="tpKey tpMini has-variants" data-tp-act="triplet" aria-pressed="false">3</button>
   </div>
   <div class="tpGroup tpFxGroup">
    <button type="button" class="tpKey tpMini" data-tp-act="hp" aria-pressed="false" data-tp-label="hp">H/P</button>
    <button type="button" class="tpKey tpMini" data-tp-act="slideLegato" aria-pressed="false" data-tp-label="slide">滑</button>
    <button type="button" class="tpKey tpMini" data-tp-act="down" aria-pressed="false" data-tp-label="strumD">↓扫</button>
    <button type="button" class="tpKey tpMini" data-tp-act="up" aria-pressed="false" data-tp-label="strumU">↑扫</button>
    <button type="button" class="tpKey tpMini" data-tp-act="pm" aria-pressed="false" data-tp-label="pm">PM</button>
    <button type="button" class="tpKey tpMini" data-tp-act="boardSlap" aria-pressed="false" data-tp-label="slap">拍板</button>
    <button type="button" class="tpKey tpMini" data-tp-act="undo" aria-label="撤销">↶</button>
    <button type="button" class="tpKey tpMini" data-tp-act="redo" aria-label="重做">↷</button>
   </div>
  </div>`;

 // Prevent focus steal / OS virtual keyboard (IME) on every keypad touch
 el.addEventListener('pointerdown', ev => {
  const btn = ev.target.closest('button');
  if(!btn) return;
  ev.preventDefault();
  const nav = btn.dataset.tpNav;
  const tpAct = btn.dataset.tpAct;
  if(!nav && tpAct && VARIANT_SPECS[tpAct]){
   S._lpConsumedBtn = null;
   const lpTarget = btn, lpPid = ev.pointerId, lpX0 = ev.clientX, lpY0 = ev.clientY;
   let lpTimer = setTimeout(() => {
    lpTimer = null;
    S._lpConsumedBtn = lpTarget;
    openVariantMenu(lpTarget, S._defaultHost, tpAct);
   }, 360);
   const onTpMove = mv => {
    if(lpTimer && (mv.pointerId == null || mv.pointerId === lpPid) && Math.hypot(mv.clientX - lpX0, mv.clientY - lpY0) > 8) cancelTpLp();
   };
   const cancelTpLp = () => {
    if(lpTimer){ clearTimeout(lpTimer); lpTimer = null; }
    window.removeEventListener('pointermove', onTpMove);
    window.removeEventListener('pointerup', cancelTpLp);
    window.removeEventListener('pointercancel', cancelTpLp);
    window.removeEventListener('blur', cancelTpLp);
   };
   window.addEventListener('pointermove', onTpMove);
   window.addEventListener('pointerup', cancelTpLp, { once: true });
   window.addEventListener('pointercancel', cancelTpLp, { once: true });
   window.addEventListener('blur', cancelTpLp, { once: true });
  }
  if(nav){
   const [dx, ds] = nav.split(',').map(Number);
   const host = normalizeHost(S._defaultHost);
   const step = () => {
    if(isTouchPadSuppressed() || !S._touchPadOpen){ stopTouchRepeat(); return; }
    global.genmuFretInput?.clearPending?.();
    G.resetDigitBuffer();
    host.move(dx, ds);
    syncTouchPad(host);
   };
   step();
   stopTouchRepeat();
   S._touchRepeatPointerId = ev.pointerId;
   S._touchRepeatDelay = setTimeout(() => {
    S._touchRepeatInterval = setInterval(step, 95);
   }, 320);
  }
 });
 const stopIfOwner = ev => {
  if(S._touchRepeatPointerId == null || ev.pointerId == null || ev.pointerId === S._touchRepeatPointerId){
   stopTouchRepeat();
  }
 };
 window.addEventListener('pointerup', stopIfOwner);
 window.addEventListener('pointercancel', stopIfOwner);
 window.addEventListener('blur', stopTouchRepeat);
 document.addEventListener('visibilitychange', () => { if(document.hidden) stopTouchRepeat(); });

 el.addEventListener('click', ev => {
  if(S._lpConsumedBtn && S._lpConsumedBtn.contains(ev.target)){
   S._lpConsumedBtn = null;
   return;
  }
  S._lpConsumedBtn = null;
  const btn = ev.target.closest('button');
  if(!btn || btn.dataset.tpNav) return;
  const host = normalizeHost(S._defaultHost);
  if(btn.dataset.tpAct && ev.altKey && VARIANT_SPECS[btn.dataset.tpAct]){
   openVariantMenu(btn, S._defaultHost, btn.dataset.tpAct);
   return;
  }
  if(btn.dataset.tpDigit != null){
   const d = btn.dataset.tpDigit;
   const tr = typeof activeTrackOf === 'function' ? activeTrackOf(host.getProject()) : null;
   if(tr && tr.kind === 'percussion'){
    global.genmuFretInput?.clearPending?.();
    host.put(Number(d));
   }else if(typeof global.genmuFretInput?.digit === 'function'){
    global.genmuFretInput.digit(d);
   }else{
    host.put(Number(d));
   }
   syncTouchPad(host);
   return;
  }
  const act = btn.dataset.tpAct;
  if(!act) return;
  if(act === 'hide'){
   setTouchPadOpen(false, true);
  }else if(act === 'range'){
   const on = setTouchRangeMode(!S._touchRangeLatch);
   host.notify(isEn()
    ? (on ? 'Range select active — tap another beat to select range' : 'Range select off')
    : (on ? '框选已开启 — 点击另一拍点即可选中区间' : '已关闭框选'));
  }else if(act === 'insp'){
   global.GenmuLayout?.toggleRight?.();
  }else if(act === 'erase'){
   if(typeof global.genmuFretInput?.erase === 'function') global.genmuFretInput.erase();
   else host.put(null);
  }else if(act === 'dead'){
   toggleDeadAtCursor(host);
  }else if(act === 'tie'){
   host.applyTechnique('letRing', {});
  }else if(act === 'rest'){
   if(typeof global.toggleRest === 'function') global.toggleRest();
   else host.applyTechnique('rest', {});
  }else if(act === 'undo'){
   host.undo();
  }else if(act === 'redo'){
   host.redo();
  }else{
   dispatchPaletteAction(host, act, {});
  }
  syncTouchPad(host);
 });

 // Default state: auto-open ONLY on coarse-pointer touch devices unless explicitly closed
 let saved = null;
 try{ saved = localStorage.getItem(TOUCH_PAD_KEY); }catch(_){}
 S._touchPadOpen = saved === 'open' ? true : saved === 'closed' ? false : isCoarseTouchEnv();
 applyTouchPadVisibility();
 syncTouchPad(rawHost);
 return el;
}


Object.assign(G, {
 getPendingGridSpec,
 getCursorStateKey,
 closeVariantMenu,
 getActiveVariantValue,
 openVariantMenu,
 loadFoldedGroups,
 saveFoldedGroups,
 getFoldedGroupSet,
 applyGroupFoldDOM,
 setGroupFolded,
 toggleGroupFolded,
 getFoldedGroups,
 syncPaletteLabelModeDOM,
 setPaletteLabeled,
 isPaletteLabeled,
 mountPalette,
 setPaletteCollapsed,
 dispatchPaletteAction,
 syncPalette,
 isCoarseTouchEnv,
 stopTouchRepeat,
 setTouchRangeMode,
 isTouchRangeMode,
 isTouchPadSuppressed,
 applyTouchPadVisibility,
 toggleDeadAtCursor,
 setTouchPadOpen,
 isTouchPadOpen,
 syncTouchPad,
 mountTouchPad,
});
})(typeof window !== 'undefined' ? window : globalThis);
