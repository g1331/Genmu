;(function(global){
'use strict';

// ============================================================================
// Genmu 2.28 Phase 2 — Command Palette, Data-Safety, Welcome & Stems Exporter
// Exclusive file: apps/web/command-kit.js (`window.CommandKit`)
//
// Deliverables:
//   1. `CommandKit.openPalette(host)` & `CommandKit.bindShortcut(host)`
//      — VS Code / Linear style Ctrl+K fuzzy-search Command Palette.
//   2. `CommandKit.autoDraft`
//      — Debounced (2.5 s) silent auto-save into IndexedDB (`genmu_draft_v1`,
//        graceful localStorage/memory fallback) + non-blocking recovery banner.
//   3. `CommandKit.saveProjectInPlace(project, host)`
//      — File System Access API per-tab handle in-place save (`createWritable`)
//        with graceful Blob download fallback.
//   4. `CommandKit.openWelcome(host)`
//      — Studio Welcome Workbench modal (Recent Scores, Drag/Open, Blank,
//        Original Demo, 2-Track Duo Demo, 49-Technique Sound Showcase).
//   5. `CommandKit.exportStemsDialog(host)`
//      — 48 kHz Full Mix / Per-Track Stems / Dry No-Reverb (`room: 0`) Stems
//        WAV export with live progress bar & real AbortController Cancel.
// ============================================================================

const DRAFT_DB = 'genmu_draft_v1';
const DRAFT_STORE = 'drafts';
const DRAFT_KEY = 'latest';
const DRAFT_KEY_PREFIX = 'tab:';
const DRAFT_LS_KEY = 'genmu_draft_fallback_v1';
const DRAFT_DEBOUNCE_MS = 2500;
const WELCOME_HIDE_KEY = 'genmu_welcome_hide_v1';

const SESSION_ID = 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);

let _defaultHost = null;
let _stylesInjected = false;
const _customCommands = [];

const uClamp = global.uClamp || ((n, lo, hi) => Math.max(lo, Math.min(hi, n)));
const uClone = global.uClone || (x => JSON.parse(JSON.stringify(x)));
const uEsc = global.uEsc || (s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
function safeFilename(name){
 return String(name || 'genmu').replace(/[\\/:*?"<>|]/g, '_').trim() || 'genmu';
}
function isEn(){ return global.GenmuI18n?.getLang?.() === 'en'; }
function formatRelativeTime(ts){
 const en = isEn();
 const diff = Math.max(0, Date.now() - (Number(ts) || 0));
 const sec = Math.floor(diff / 1000);
 if(sec < 45) return en ? 'just now' : '刚刚';
 const min = Math.floor(sec / 60);
 if(min < 60) return en ? `${min}m ago` : `${min} 分钟前`;
 const hr = Math.floor(min / 60);
 if(hr < 24) return en ? `${hr}h ago` : `${hr} 小时前`;
 const day = Math.floor(hr / 24);
 if(day < 30) return en ? `${day}d ago` : `${day} 天前`;
 const d = new Date(ts);
 return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ----------------------------------------------------------------------------
// Host Adapter (supports explicit host OR Genmu globals seamlessly)
// ----------------------------------------------------------------------------
function normalizeHost(raw){
 const h = raw || _defaultHost || {};
 const dom = typeof document !== 'undefined' ? document : null;
 const byId = id => dom ? dom.getElementById(id) : null;

 const adapter = {
  _raw: h,
  getProject(){
   if(typeof h.getProject === 'function') return h.getProject();
   if(typeof project !== 'undefined') return project;
   return global.project || null;
  },
  getTiming(){
   if(typeof h.getTiming === 'function') return h.getTiming();
   if(typeof tm !== 'undefined' && tm) return tm;
   const p = adapter.getProject();
   if(p && typeof timing === 'function') return timing(p);
   return null;
  },
  getRegion(){
   if(typeof h.getRegion === 'function') return h.getRegion();
   if(typeof region !== 'undefined') return region;
   return null;
  },
  isDirty(){
   if(typeof h.isDirty === 'function') return !!h.isDirty();
   if(typeof dirty !== 'undefined') return !!dirty;
   return false;
  },
  getActiveTabKey(proj){
   if(typeof h.getActiveTabKey === 'function') return h.getActiveTabKey();
   if(typeof h.getTabId === 'function') return h.getTabId();
   try{
    if(typeof scoreTabs !== 'undefined' && typeof scoreTabs?.getActiveId === 'function'){
     const id = scoreTabs.getActiveId();
     if(id) return id;
    }
   }catch{}
   const cur = dom?.querySelector('#scoreTabs .scoreTab.current');
   if(cur?.dataset?.tabId) return cur.dataset.tabId;
   if(cur) return cur;
   return proj?.scoreId || proj || adapter.getProject() || 'default_tab';
  },
  beginSave(tabKey){
   if(typeof h.beginSave === 'function') return h.beginSave(tabKey);
   try{
    if(typeof scoreTabs !== 'undefined' && typeof scoreTabs?.beginSave === 'function'){
     return scoreTabs.beginSave(tabKey);
    }
   }catch{}
   return null;
  },
  commitSave(token, savedJson){
   if(typeof h.commitSave === 'function') return h.commitSave(token, savedJson);
   try{
    if(typeof scoreTabs !== 'undefined' && typeof scoreTabs?.commitSave === 'function'){
     return scoreTabs.commitSave(token, savedJson);
    }
   }catch{}
   adapter.markClean(savedJson);
   return { committed: true, clean: true, dirty: false };
  },
  abortSave(token){
   if(typeof h.abortSave === 'function'){ h.abortSave(token); return; }
   try{
    if(typeof scoreTabs !== 'undefined' && typeof scoreTabs?.abortSave === 'function'){
     scoreTabs.abortSave(token);
    }
   }catch{}
  },
  markClean(savedJson){
   if(typeof h.markClean === 'function'){ h.markClean(savedJson); return; }
   try{
    if(typeof savedScore !== 'undefined') savedScore = savedJson; // eslint-disable-line no-undef
   }catch{}
   try{
    if(typeof dirty !== 'undefined') dirty = false; // eslint-disable-line no-undef
   }catch{}
   if(typeof showSaveState === 'function') showSaveState();
  },
  notify(msg){
   if(typeof h.notify === 'function'){ h.notify(msg); return; }
   if(typeof notify === 'function'){ notify(msg); return; }
   const el = byId('toast');
   if(el) el.textContent = msg;
  },
  redraw(){
   if(typeof h.redraw === 'function'){ h.redraw(); return; }
   if(typeof redraw === 'function') redraw();
  },
  change(fn, editBeat = true){
   if(typeof h.change === 'function'){ h.change(fn, editBeat); return; }
   if(typeof change === 'function'){ change(fn, editBeat); return; }
   fn();
   adapter.redraw();
  },
  saveFile(blob, name){
   if(typeof h.saveFile === 'function'){ h.saveFile(blob, name); return; }
   if(typeof saveFile === 'function'){ saveFile(blob, name); return; }
   const url = URL.createObjectURL(blob);
   const a = document.createElement('a');
   a.href = url;
   a.download = safeFilename(name);
   document.body.append(a);
   a.click();
   a.remove();
   setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
  openProject(p, opts = {}){
   if(!p) return;
   const validP = typeof validate === 'function' ? validate(p) : p;
   if(typeof h.openProject === 'function'){ h.openProject(validP, opts); return; }
   if(typeof scoreTabs !== 'undefined' && scoreTabs?.open){
    scoreTabs.open(validP, opts);
    return;
   }
   if(typeof replace === 'function') replace(validP);
  },
  openFile(file){
   if(typeof h.openFile === 'function'){ h.openFile(file); return; }
   if(file && typeof h.importFile === 'function'){ h.importFile(file); return; }
   if(file){
    // Handle JSON directly if no custom importer passed
    if(/\.json$/i.test(file.name)){
     file.text().then(txt => {
      const parsed = JSON.parse(txt);
      adapter.openProject(parsed);
      adapter.notify(`已打开 ${parsed.title || file.name}`);
     }).catch(e => adapter.notify('无法打开工程文件：' + e.message));
     return;
    }
    const fileInput = byId('file');
    if(fileInput && typeof DataTransfer !== 'undefined'){
     try{
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('change'));
      return;
     }catch{}
    }
   }
   byId('open')?.click() || byId('file')?.click();
  },
  openShowcase(){
   if(typeof h.openShowcase === 'function'){ h.openShowcase(); return; }
   if(typeof window !== 'undefined' && typeof window.setShowcaseView === 'function'){
    window.setShowcaseView(true);
    return;
   }
   byId('showcaseBtn')?.click() || byId('showcaseTab')?.click();
  },
  toggleAudioSync(){
   if(typeof h.toggleAudioSync === 'function'){ h.toggleAudioSync(); return; }
   const bar = dom?.querySelector('[data-st-sync-bar]');
   if(bar){
    bar.classList.remove('collapsed');
    bar.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    bar.querySelector('[data-action="load"]')?.focus();
    return;
   }
   // If no dock bar mounted yet, mount one neatly above main or inside .studio
   if(global.StudioTools?.audioSync && dom){
    const anchor = dom.querySelector('#audioSyncHost') || dom.querySelector('.studio') || dom.body;
    let slot = dom.getElementById('ckAudioSyncAutoSlot');
    if(!slot){
     slot = dom.createElement('div');
     slot.id = 'ckAudioSyncAutoSlot';
     slot.style.margin = '8px 0';
     anchor.prepend(slot);
    }
    global.StudioTools.audioSync.mountBar(slot, adapter._raw);
   }
  },
  setTheme(opts){
   if(typeof h.setTheme === 'function'){ h.setTheme(opts); return; }
   if(opts.ui && typeof h.setUiTheme === 'function'){
    h.setUiTheme(opts.ui);
    if(!opts.paper) return;
   }
   if(opts.paper && typeof h.setPaperTheme === 'function'){
    h.setPaperTheme(opts.paper);
    return;
   }
   let ui = opts.ui;
   if(ui === 'system' && typeof window !== 'undefined' && window.matchMedia){
    ui = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
   }
   const payload = { ...opts };
   if(ui) payload.ui = ui;
   if(global.ScoreCanvas?.setTheme){
    global.ScoreCanvas.setTheme(payload);
   }else if(dom){
    if(payload.ui) dom.documentElement.dataset.uiTheme = payload.ui;
    if(payload.paper) dom.documentElement.dataset.paperTheme = payload.paper;
   }
  },
  getTheme(){
   if(typeof h.getTheme === 'function') return h.getTheme();
   if(global.ScoreCanvas?.getTheme) return global.ScoreCanvas.getTheme();
   return {
    ui: dom?.documentElement.dataset.uiTheme || 'dark',
    paper: dom?.documentElement.dataset.paperTheme || 'white',
   };
  },
  setView(opts){
   if(typeof h.setView === 'function'){ h.setView(opts); return; }
   if(global.ScoreCanvas?.setView){
    global.ScoreCanvas.setView(opts);
   }else if(opts.layout && dom){
    adapter.notify('当前视图已更新');
   }
  },
  getView(){
   if(typeof h.getView === 'function') return h.getView();
   if(global.ScoreCanvas?.getView) return global.ScoreCanvas.getView();
   return { layout: 'page', showStaff: false, grandScore: false, zoom: 1.0 };
  },
  print(){
   if(typeof h.print === 'function'){ h.print(); return; }
   if(typeof h.printScore === 'function'){ h.printScore(); return; }
   if(global.ScoreCanvas?.print){ global.ScoreCanvas.print(); return; }
   if(typeof window !== 'undefined' && window.print) window.print();
  },
  addTrack(kind){
   if(typeof h.addTrack === 'function'){ h.addTrack(kind); return; }
   if(kind === 'percussion' && typeof h.addPercTrack === 'function'){ h.addPercTrack(); return; }
   if(kind !== 'percussion' && typeof h.addGuitarTrack === 'function'){ h.addGuitarTrack(); return; }
   const p = adapter.getProject();
   if(!p || typeof addTrack !== 'function'){
    adapter.notify('当前环境不支持多轨添加');
    return;
   }
   adapter.change(() => {
    addTrack(p, kind === 'percussion' ? 'percussion' : 'guitar');
   }, false);
   adapter.notify(kind === 'percussion' ? '已添加琴箱打击轨' : '已添加钢弦吉他轨');
  },
  selectTrack(idx){
   if(typeof h.selectTrack === 'function'){ h.selectTrack(idx); return; }
   if(typeof h.switchTrack === 'function'){ h.switchTrack(idx); return; }
   const p = adapter.getProject();
   if(!p || typeof selectTrack !== 'function') return;
   selectTrack(p, idx);
   adapter.redraw();
   adapter.notify(`已切换到轨道：${p.tracks?.[idx]?.name || (idx + 1)}`);
  },
  openBarCapo(){
   if(typeof h.openBarCapo === 'function'){ h.openBarCapo(); return; }
   if(global.GTPEditor?.openBarCapoDialog){ global.GTPEditor.openBarCapoDialog(h); return; }
   adapter.notify('变调夹对话框尚未加载');
  },
  ensureAudioContext(){
   if(typeof h.ensureAudioContext === 'function') return h.ensureAudioContext();
   if(typeof context === 'function') return context();
   return null;
  },
 };

 return adapter;
}

// ----------------------------------------------------------------------------
// Scoped Styles
// ----------------------------------------------------------------------------
function ensureStyles(){
 if(_stylesInjected || typeof document === 'undefined') return;
 if(document.getElementById('command-kit-style')){ _stylesInjected = true; return; }
 _stylesInjected = true;
 const st = document.createElement('style');
 st.id = 'command-kit-style';
 st.textContent = `
/* Command Palette */
#ckPaletteBackdrop,.ck-backdrop{position:fixed;inset:0;z-index:9600;display:flex;align-items:flex-start;justify-content:center;padding:min(11vh,88px) 16px 24px;background:rgba(10,12,15,.56)}
html[data-ui-theme="light"] #ckPaletteBackdrop,html[data-ui-theme="light"] .ck-backdrop{background:rgba(15,23,42,.38)}
.ck-backdrop.center{align-items:center;padding:16px}
.ck-palette{width:min(600px,96vw);max-height:min(74vh,560px);display:flex;flex-direction:column;border-radius:8px;border:1px solid var(--ui-border-strong,#434b55);background:var(--ui-panel,#1c2024);color:var(--ui-text,#eef1f4);box-shadow:0 16px 40px rgba(0,0,0,.46);overflow:hidden}
.ck-pal-head{display:flex;align-items:center;gap:9px;padding:10px 14px;border-bottom:1px solid var(--ui-border,#323840);background:var(--ui-panel-alt,#181c20)}
.ck-pal-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--ui-text-secondary,#98a3ad)}
.ck-pal-input{flex:1;min-width:0;border:none;outline:none;background:transparent;color:var(--ui-text,#eef1f4);font-size:14px;line-height:1.4}
.ck-pal-input::placeholder{color:var(--ui-text-muted,#7b8691)}
.ck-pal-list{overflow:auto;padding:5px 6px 8px;flex:1;scrollbar-width:thin}
.ck-pal-cat{padding:7px 9px 3px;font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--ui-text-muted,#7b8691)}
.ck-pal-item{display:flex;align-items:center;gap:8px;width:100%;height:auto;padding:7px 10px;border-radius:6px;border:1px solid transparent;background:transparent;color:var(--ui-text,#eef1f4);text-align:left;cursor:pointer;justify-content:flex-start}
.ck-pal-item:hover,.ck-pal-item.active{background:var(--ui-accent-soft,rgba(245,166,66,.14));border-color:var(--ui-accent-border,rgba(245,166,66,.36))}
.ck-pal-label{flex:1;min-width:0;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ck-pal-label mark{background:transparent;color:var(--ui-accent,#f5a642);font-weight:700}
.ck-pal-badge{font-size:11px;padding:1px 6px;border-radius:4px;background:var(--ui-elevated,#252a30);color:var(--ui-signal,#4fd1a5);border:1px solid var(--ui-signal-border,rgba(79,209,165,.35))}
.ck-pal-kbd{font:600 11px var(--mono,Consolas,monospace);padding:1px 6px;border-radius:4px;background:var(--ui-elevated,#252a30);border:1px solid var(--ui-border,#323840);color:var(--ui-text-secondary,#98a3ad)}
.ck-pal-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 14px;border-top:1px solid var(--ui-border,#323840);background:var(--ui-panel-alt,#181c20);font-size:11.5px;color:var(--ui-text-secondary,#98a3ad)}
.ck-pal-empty{padding:24px 16px;text-align:center;color:var(--ui-text-muted,#7b8691);font-size:12.5px}

/* Recovery Banner */
#ckRecoveryBanner{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:9500;display:flex;align-items:center;gap:10px;flex-wrap:wrap;max-width:min(740px,94vw);padding:9px 12px;border-radius:8px;border:1px solid var(--ui-accent-border,rgba(245,166,66,.5));background:var(--ui-panel,#1c2024);color:var(--ui-text,#eef1f4);box-shadow:0 12px 32px rgba(0,0,0,.4);font-size:13px}
#ckRecoveryBanner .ck-rec-dot{width:7px;height:7px;border-radius:50%;background:var(--ui-accent,#f5a642);flex:none}
#ckRecoveryBanner .ck-rec-msg{flex:1;min-width:200px}
#ckRecoveryBanner button{height:28px;padding:0 11px;border-radius:6px;font-size:12.5px;cursor:pointer}

/* Generic Modal Shell (Welcome & Stems) */
.ck-modal{width:min(720px,95vw);max-height:90vh;display:flex;flex-direction:column;border-radius:8px;border:1px solid var(--ui-border-strong,#434b55);background:var(--ui-panel,#1c2024);color:var(--ui-text,#eef1f4);box-shadow:0 16px 40px rgba(0,0,0,.46);overflow:hidden}
.ck-modal.ck-sm{width:min(540px,95vw)}
.ck-m-head{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--ui-border,#323840);background:var(--ui-panel-alt,#181c20)}
.ck-m-head h2{margin:0;font-size:15.5px;font-weight:650}
.ck-m-head small{color:var(--ui-text-secondary,#98a3ad);font-size:12px}
.ck-m-close{margin-left:auto;width:28px;height:28px;padding:0;border-radius:6px;border:none;background:transparent;color:var(--ui-text-secondary,#98a3ad);font-size:18px;cursor:pointer}
.ck-m-close:hover{background:var(--ui-hover,rgba(255,255,255,.08));color:var(--ui-text,#fff)}
.ck-m-body{padding:14px 16px;overflow:auto;display:flex;flex-direction:column;gap:14px}
.ck-m-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;border-top:1px solid var(--ui-border,#323840);background:var(--ui-panel-alt,#181c20)}

/* Welcome Workbench */
.ck-w-grid{display:grid;grid-template-columns:1.15fr 1fr;gap:14px}
.ck-w-cards{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ck-w-card{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:10px 12px;height:auto;border-radius:6px;border:1px solid var(--ui-border,#323840);background:var(--ui-elevated,#252a30);color:var(--ui-text,#eef1f4);text-align:left;cursor:pointer;white-space:normal;transition:border-color .1s ease,background-color .1s ease}
.ck-w-card:hover{border-color:var(--ui-accent,#f5a642);background:var(--ui-elevated-hover,#2e343c)}
.ck-w-card:active{transform:translateY(0.5px)}
.ck-w-card.span2{grid-column:1 / -1;border-style:dashed;border-color:var(--ui-accent-border,rgba(245,166,66,.46));background:var(--ui-accent-soft,rgba(245,166,66,.07))}
.ck-w-card.dragover{border-color:var(--ui-accent,#f5a642);background:var(--ui-accent-soft,rgba(245,166,66,.18))}
.ck-w-card-head{display:flex;align-items:center;gap:7px}
.ck-w-ico{width:16px;height:16px;flex:none;color:var(--ui-text-secondary,#98a3ad);transition:color .1s ease}
.ck-w-card:hover .ck-w-ico,.ck-w-card.span2 .ck-w-ico{color:var(--ui-accent,#f5a642)}
.ck-w-card strong{font-size:13px;font-weight:600}
.ck-w-card small{font-size:11.5px;color:var(--ui-text-secondary,#98a3ad);line-height:1.45}
.ck-w-recent{display:flex;flex-direction:column;gap:5px;max-height:296px;overflow:auto}
.ck-w-rec-item{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:6px;border:1px solid var(--ui-border,#323840);background:var(--ui-panel-alt,#181c20);cursor:pointer;transition:border-color .1s ease}
.ck-w-rec-item:hover{border-color:var(--ui-accent,#f5a642)}
.ck-w-rec-main{flex:1;min-width:0}
.ck-w-rec-title{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ck-w-rec-meta{font-size:11px;color:var(--ui-text-secondary,#98a3ad);font-family:var(--mono,Consolas,monospace)}
.ck-w-rec-del{width:24px;height:24px;padding:0;border-radius:4px;border:none;background:transparent;color:var(--ui-text-muted,#7b8691);font-size:15px;cursor:pointer}
.ck-w-rec-del:hover{color:var(--ui-danger,#f87171);background:var(--ui-danger-soft,rgba(248,113,113,.14))}
.ck-sec-title{font-size:11.5px;font-weight:600;color:var(--ui-text-secondary,#98a3ad);letter-spacing:.03em;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between}

/* Stems Export Dialog */
.ck-mode-list{display:flex;flex-direction:column;gap:7px}
.ck-mode-opt{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:6px;border:1px solid var(--ui-border,#323840);background:var(--ui-panel-alt,#181c20);cursor:pointer}
.ck-mode-opt:has(input:checked){border-color:var(--ui-accent,#f5a642);background:var(--ui-accent-soft,rgba(245,166,66,.11))}
.ck-mode-opt input{margin-top:3px}
.ck-mode-opt strong{display:block;font-size:13px}
.ck-mode-opt small{display:block;font-size:12px;color:var(--ui-text-secondary,#98a3ad);margin-top:2px}
.ck-track-chips{display:flex;flex-wrap:wrap;gap:6px}
.ck-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:4px;font-size:12px;background:var(--ui-elevated,#252a30);border:1px solid var(--ui-border,#323840)}
.ck-chip-dot{width:7px;height:7px;border-radius:50%}
.ck-prog-box{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:6px;background:var(--ui-canvas,#14171a);border:1px solid var(--ui-border,#323840)}
.ck-prog-track{height:6px;border-radius:3px;background:var(--ui-elevated,#252a30);overflow:hidden}
.ck-prog-fill{height:100%;width:0%;background:var(--ui-accent,#f5a642);transition:width 100ms linear}
.ck-prog-meta{display:flex;justify-content:space-between;font-size:12px;color:var(--ui-text-secondary,#98a3ad);font-family:var(--mono,Consolas,monospace)}
@media(max-width:680px){.ck-w-grid{grid-template-columns:1fr}.ck-w-cards{grid-template-columns:1fr}}
`;
 document.head.append(st);
}

// ============================================================================
// 1. Ctrl+K Global Command Palette (`openPalette`, `bindShortcut`)
// ============================================================================
function fuzzyMatch(query, text){
 const q = String(query || '').trim().toLowerCase();
 if(!q) return { score: 1, ranges: [] };
 const t = String(text || '');
 const tl = t.toLowerCase();

 // Direct substring match gets highest priority
 const idx = tl.indexOf(q);
 if(idx >= 0){
  const boundaryBonus = idx === 0 || /[\s·/(-]/.test(tl[idx - 1]) ? 30 : 0;
  return { score: 120 + boundaryBonus - idx * 0.5, ranges: [[idx, idx + q.length]] };
 }

 // Fuzzy subsequence match
 let qi = 0, score = 0, streak = 0;
 const ranges = [];
 for(let ti = 0; ti < tl.length && qi < q.length; ti++){
  if(tl[ti] === q[qi]){
   score += 10 + streak * 6 + (ti === 0 || /[\s·/(-]/.test(tl[ti - 1]) ? 12 : 0);
   streak++;
   if(ranges.length && ranges[ranges.length - 1][1] === ti){
    ranges[ranges.length - 1][1] = ti + 1;
   }else{
    ranges.push([ti, ti + 1]);
   }
   qi++;
  }else{
   streak = 0;
  }
 }
 if(qi < q.length) return null;
 return { score: Math.max(1, score - (tl.length - q.length) * 0.15), ranges };
}

function highlightLabel(label, query){
 const m = fuzzyMatch(query, label);
 if(!m || !m.ranges.length) return uEsc(label);
 let out = '', cur = 0;
 for(const [a, b] of m.ranges){
  out += uEsc(label.slice(cur, a)) + '<mark>' + uEsc(label.slice(a, b)) + '</mark>';
  cur = b;
 }
 return out + uEsc(label.slice(cur));
}

function buildCommands(host){
 const proj = host.getProject();
 const theme = host.getTheme();
 const view = host.getView();
 const metro = global.PracticeKit?.metronome;
 const st = global.PracticeKit?.speedTrainer;
 const standLocked = !!global.StudioTools?.standMode?.isLocked?.();
 const layoutState = global.GenmuLayout?.getState?.() || null;

 const cmds = [
  // ---- Appearance ----
  {
   id: 'theme.ui.dark', cat: '外观', enCat: 'Appearance',
   label: '深色界面', enLabel: 'Dark UI Theme',
   keywords: 'theme ui dark mode 暗色 夜间 界面 主题',
   badge: theme.ui === 'dark' ? '当前' : '', enBadge: theme.ui === 'dark' ? 'Active' : '',
   run: () => host.setTheme({ ui: 'dark' }),
  },
  {
   id: 'theme.ui.light', cat: '外观', enCat: 'Appearance',
   label: '浅色界面', enLabel: 'Light UI Theme',
   keywords: 'theme ui light mode 浅色 白天 明亮 界面 主题',
   badge: theme.ui === 'light' ? '当前' : '', enBadge: theme.ui === 'light' ? 'Active' : '',
   run: () => host.setTheme({ ui: 'light' }),
  },
  {
   id: 'theme.ui.system', cat: '外观', enCat: 'Appearance',
   label: '跟随系统外观', enLabel: 'System UI Theme',
   keywords: 'theme ui system auto 自动 跟随系统 主题',
   run: () => host.setTheme({ ui: 'system' }),
  },
  {
   id: 'theme.paper.white', cat: '外观', enCat: 'Appearance',
   label: '白纸谱面', enLabel: 'White Paper Score',
   keywords: 'paper white score theme 谱纸 白色 纯白 印刷',
   badge: theme.paper === 'white' ? '当前' : '', enBadge: theme.paper === 'white' ? 'Active' : '',
   run: () => host.setTheme({ paper: 'white' }),
  },
  {
   id: 'theme.paper.warm', cat: '外观', enCat: 'Appearance',
   label: '暖纸谱面', enLabel: 'Warm Paper Score',
   keywords: 'paper warm sepia eye care 谱纸 暖色 护眼 米黄',
   badge: theme.paper === 'warm' ? '当前' : '', enBadge: theme.paper === 'warm' ? 'Active' : '',
   run: () => host.setTheme({ paper: 'warm' }),
  },
  {
   id: 'theme.paper.dark', cat: '外观', enCat: 'Appearance',
   label: '暗夜谱面', enLabel: 'Dark Paper Score',
   keywords: 'paper dark night 谱纸 深色 暗夜 黑色',
   badge: theme.paper === 'dark' ? '当前' : '', enBadge: theme.paper === 'dark' ? 'Active' : '',
   run: () => host.setTheme({ paper: 'dark' }),
  },

  // ---- View ----
  {
   id: 'view.page', cat: '视图', enCat: 'View',
   label: '分页谱面视图', enLabel: 'Page Layout View',
   keywords: 'view page a4 layout 分页 排版 纸张',
   badge: view.layout === 'page' ? '当前' : '', enBadge: view.layout === 'page' ? 'Active' : '',
   run: () => host.setView({ layout: 'page' }),
  },
  {
   id: 'view.spread', cat: '视图', enCat: 'View',
   label: '双页对开视图', enLabel: '2-Page Spread View',
   keywords: 'view spread two page facing book 双页 对开 两页 书籍',
   badge: view.layout === 'spread' ? '当前' : '', enBadge: view.layout === 'spread' ? 'Active' : '',
   run: () => host.setView({ layout: 'spread' }),
  },
  {
   id: 'view.flow', cat: '视图', enCat: 'View',
   label: '连续流式视图', enLabel: 'Continuous Flow View',
   keywords: 'view flow continuous scroll 连续 瀑布流 滚动',
   badge: view.layout === 'flow' ? '当前' : '', enBadge: view.layout === 'flow' ? 'Active' : '',
   run: () => host.setView({ layout: 'flow' }),
  },
  {
   id: 'view.staff', cat: '视图', enCat: 'View',
   label: '开关五线谱 + 六线谱联排', enLabel: 'Toggle Staff + TAB',
   keywords: 'view staff treble tab notation 五线谱 六线谱 联排 高音谱号',
   badge: view.showStaff ? '已开启' : '', enBadge: view.showStaff ? 'On' : '',
   run: () => host.setView({ showStaff: !view.showStaff }),
  },
  {
   id: 'view.grand', cat: '视图', enCat: 'View',
   label: '切换单轨 / 总谱视图', enLabel: 'Toggle Single / Grand Score',
   keywords: 'view grand score multi track single 总谱 多轨 单轨 合奏',
   badge: view.grandScore ? '总谱' : '单轨', enBadge: view.grandScore ? 'Grand' : 'Single',
   run: () => host.setView({ grandScore: !view.grandScore }),
  },
  {
   id: 'view.absoluteFrets', cat: '视图', enCat: 'View',
   label: '切换相对品 / 绝对品记谱', enLabel: 'Toggle Relative / Absolute Fret Numbers',
   keywords: 'view absolute relative fret capo spider tab notation 相对品 绝对品 变调夹 蜘蛛夹 品数 记谱',
   badge: view.absoluteFrets ? '绝对品' : '相对品',
   enBadge: view.absoluteFrets ? 'Abs Fret' : 'Rel Fret',
   run: () => host.setView({ absoluteFrets: !view.absoluteFrets }),
  },
  {
   id: 'view.zoom.in', cat: '视图', enCat: 'View',
   label: '放大曲谱 (+10%)', enLabel: 'Zoom In (+10%)',
   keywords: 'zoom in enlarge scale 放大 缩放',
   kbd: 'Ctrl +',
   run: () => host.setView({ zoom: uClamp((view.zoom || 1) + 0.1, 0.6, 1.8) }),
  },
  {
   id: 'view.zoom.out', cat: '视图', enCat: 'View',
   label: '缩小曲谱 (-10%)', enLabel: 'Zoom Out (-10%)',
   keywords: 'zoom out shrink scale 缩小 缩放',
   kbd: 'Ctrl -',
   run: () => host.setView({ zoom: uClamp((view.zoom || 1) - 0.1, 0.6, 1.8) }),
  },
  {
   id: 'view.zoom.reset', cat: '视图', enCat: 'View',
   label: '重置缩放为 100%', enLabel: 'Reset Zoom (100%)',
   keywords: 'zoom reset 100 default 重置 缩放',
   kbd: 'Ctrl 0',
   run: () => host.setView({ zoom: 1.0 }),
  },
  {
   id: 'layout.left', cat: '视图', enCat: 'View',
   label: '切换左侧记号面板', enLabel: 'Toggle Left Palette',
   keywords: 'left palette sidebar symbols techniques toggle panel ctrl+b 左侧 记号 面板 技巧 侧栏 折叠 收起',
   kbd: 'Ctrl+B',
   badge: layoutState ? (layoutState.leftOpen ? '已展开' : '已收起') : '',
   enBadge: layoutState ? (layoutState.leftOpen ? 'Open' : 'Hidden') : '',
   run: () => {
    if(typeof global.GenmuLayout?.toggleLeft === 'function'){
     global.GenmuLayout.toggleLeft();
    }else if(global.GTPEditor?.setPaletteCollapsed && typeof document !== 'undefined'){
     const pal = document.getElementById('gtpPalette');
     global.GTPEditor.setPaletteCollapsed(!pal?.classList.contains('collapsed'));
    }
   },
  },
  {
   id: 'layout.right', cat: '视图', enCat: 'View',
   label: '切换右侧属性栏', enLabel: 'Toggle Right Inspector',
   keywords: 'right inspector sidebar properties note tone track toggle panel ctrl+i 右侧 属性 面板 侧栏 音符 音色 轨道',
   kbd: 'Ctrl+I',
   badge: layoutState ? (layoutState.rightOpen ? '已展开' : '已收起') : '',
   enBadge: layoutState ? (layoutState.rightOpen ? 'Open' : 'Hidden') : '',
   run: () => { global.GenmuLayout?.toggleRight?.(); },
  },
  {
   id: 'layout.drawer', cat: '视图', enCat: 'View',
   label: '切换底部抽屉', enLabel: 'Toggle Bottom Drawer',
   keywords: 'bottom drawer panel toggle overview mixer fretboard ctrl+j 底部 抽屉 面板 展开 收起',
   kbd: 'Ctrl+J',
   badge: layoutState?.drawerTab ? '已展开' : '',
   enBadge: layoutState?.drawerTab ? 'Open' : '',
   run: () => { global.GenmuLayout?.toggleDrawer?.(); },
  },
  {
   id: 'layout.drawer.overview', cat: '视图', enCat: 'View',
   label: '打开/关闭全曲概览', enLabel: 'Toggle Song Overview',
   keywords: 'overview arrangement ribbon bar jump section range drawer 全曲 概览 乐段 选区 波形 抽屉',
   kbd: 'G',
   badge: layoutState?.drawerTab === 'overview' ? '已打开' : '',
   enBadge: layoutState?.drawerTab === 'overview' ? 'Open' : '',
   run: () => { global.GenmuLayout?.openDrawer?.('overview'); },
  },
  {
   id: 'layout.drawer.mixer', cat: '视图', enCat: 'View',
   label: '打开/关闭多轨混音', enLabel: 'Toggle Multi-Track Mixer',
   keywords: 'mixer multi track volume pan solo mute drawer 多轨 混音 混音器 轨道 音量 声像 抽屉',
   kbd: 'M',
   badge: layoutState?.drawerTab === 'mixer' ? '已打开' : '',
   enBadge: layoutState?.drawerTab === 'mixer' ? 'Open' : '',
   run: () => {
    if(typeof global.GenmuLayout?.openDrawer === 'function'){
     global.GenmuLayout.openDrawer('mixer');
    }else if(typeof document !== 'undefined'){
     document.getElementById('mixerCollapseBtn')?.click();
    }
   },
  },
  {
   id: 'layout.drawer.fretboard', cat: '视图', enCat: 'View',
   label: '打开/关闭虚拟指板', enLabel: 'Toggle Fretboard',
   keywords: 'fretboard neck guitar rosewood input drawer 虚拟 指板 吉他 琴颈 录入 抽屉',
   kbd: 'F',
   badge: layoutState?.drawerTab === 'fretboard' ? '已打开' : '',
   enBadge: layoutState?.drawerTab === 'fretboard' ? 'Open' : '',
   run: () => {
    if(typeof global.GenmuLayout?.openDrawer === 'function'){
     global.GenmuLayout.openDrawer('fretboard');
    }else if(typeof document !== 'undefined'){
     document.getElementById('foldBoard')?.click();
    }
   },
  },
  {
   id: 'view.showcase', cat: '视图', enCat: 'View',
   label: '打开音效全览', enLabel: 'Open Sound Showcase',
   keywords: 'showcase sound technique demo 技巧 音效 全览 百科 49',
   run: () => host.openShowcase(),
  },
  {
   id: 'view.standlock', cat: '视图', enCat: 'View',
   label: '开关谱架只读锁', enLabel: 'Toggle Music Stand Lock',
   keywords: 'stand lock ipad reading pedal 谱架 只读 防误触 蓝牙踏板 翻页',
   badge: standLocked ? '已锁定' : '', enBadge: standLocked ? 'Locked' : '',
   run: () => {
    if(global.StudioTools?.standMode){
     global.StudioTools.standMode.setHost(host._raw);
     global.StudioTools.standMode.toggleLock();
    }else if(typeof document !== 'undefined'){
     document.body.classList.toggle('standLocked');
    }
   },
  },
  {
   id: 'view.creator', cat: '视图', enCat: 'View',
   label: '打开录屏谱条', enLabel: 'Open Recording Strip',
   keywords: 'creator video strip chroma green webm record 绿幕 录屏 教学 视频 跟随',
   run: () => {
    if(global.StudioTools?.openCreatorStudio) global.StudioTools.openCreatorStudio(host._raw);
    else host.notify(isEn() ? 'Recording Strip module is not loaded' : '录屏谱条模块尚未加载');
   },
  },

  // ---- Tools ----
  {
   id: 'tool.metronome', cat: '工具', enCat: 'Tools',
   label: '开关节拍器', enLabel: 'Toggle Metronome',
   keywords: 'metronome click beat practice 节拍器 打拍',
   badge: metro?.enabled ? '已开启' : '', enBadge: metro?.enabled ? 'On' : '',
   run: () => {
    if(!metro){ host.notify('节拍器模块尚未加载'); return; }
    const on = metro.setEnabled(!metro.enabled);
    host.notify(on ? '已开启节拍器' : '已关闭节拍器');
   },
  },
  {
   id: 'tool.countin', cat: '工具', enCat: 'Tools',
   label: '开关 1 小节预备拍', enLabel: 'Toggle 1-Bar Count-In',
   keywords: 'count in precount practice 预备拍 倒数 小节',
   badge: metro?.countIn ? '已开启' : '', enBadge: metro?.countIn ? 'On' : '',
   run: () => {
    if(!metro){ host.notify('节拍器模块尚未加载'); return; }
    const on = metro.setCountIn(!metro.countIn);
    host.notify(on ? '已开启 1 小节预备拍' : '已关闭预备拍');
   },
  },
  {
   id: 'tool.speedtrainer', cat: '工具', enCat: 'Tools',
   label: '开关循环渐加速', enLabel: 'Toggle Speed Trainer',
   keywords: 'speed trainer loop tempo slow practice 渐加速 变速 慢练 循环',
   badge: st?.enabled ? `${st.currentPct}%→${st.endPct}%` : '',
   enBadge: st?.enabled ? `${st.currentPct}%→${st.endPct}%` : '',
   run: () => {
    if(!st){ host.notify('渐加速模块尚未加载'); return; }
    const next = st.setEnabled(!st.enabled);
    host.notify(next.enabled ? `已开启循环渐加速（${next.startPct}% → ${next.endPct}%，每轮 +${next.stepPct}%）` : '已关闭循环渐加速');
   },
  },
  {
   id: 'tool.tuner', cat: '工具', enCat: 'Tools',
   label: '打开吉他调音器', enLabel: 'Open Guitar Tuner',
   keywords: 'tuner tuning pitch mic yin guitar 调音器 校音 麦克风 变调夹',
   run: () => {
    if(global.StudioTools?.openTuner) global.StudioTools.openTuner(host._raw);
    else host.notify('调音器模块尚未加载');
   },
  },
  {
   id: 'tool.audiosync', cat: '工具', enCat: 'Tools',
   label: '展开对照音轨', enLabel: 'Toggle Reference Audio Track',
   keywords: 'audio sync reference mp3 wav ab compare 原曲 同步 对比 对照 扒谱 变速不变调',
   badge: global.StudioTools?.audioSync?.hasAudio?.() ? '已载入' : '',
   enBadge: global.StudioTools?.audioSync?.hasAudio?.() ? 'Loaded' : '',
   run: () => host.toggleAudioSync(),
  },
  {
   id: 'tool.problems.next', cat: '曲谱', enCat: 'Score',
   label: '跳到下一个问题小节（缺拍/超拍）', enLabel: 'Jump to Next Problem Bar (Meter Issue)',
   keywords: 'problem issue missing overfull meter bar check jump next f8 问题 缺拍 超拍 异常 跳转 定位 小节',
   kbd: 'F8',
   run: () => {
    if(typeof global.locateProblem === 'function') global.locateProblem(1);
    else host.notify('问题小节定位模块尚未加载');
   },
  },
  {
   id: 'tool.problems.prev', cat: '曲谱', enCat: 'Score',
   label: '跳到上一个问题小节（缺拍/超拍）', enLabel: 'Jump to Previous Problem Bar',
   keywords: 'problem issue missing overfull meter bar check jump prev shift+f8 上一个 问题 缺拍 超拍 异常 跳转',
   kbd: 'Shift+F8',
   run: () => {
    if(typeof global.locateProblem === 'function') global.locateProblem(-1);
    else host.notify('问题小节定位模块尚未加载');
   },
  },
  {
   id: 'tool.problems.list', cat: '曲谱', enCat: 'Score',
   label: '查看全曲问题小节列表', enLabel: 'List All Problem Bars in Score',
   keywords: 'problem list all meter diagnostic missing overfull 列表 全部 问题 缺拍 超拍 检查',
   run: () => {
    if(typeof global.openProblemsDialog === 'function') global.openProblemsDialog();
    else host.notify('问题小节定位模块尚未加载');
   },
  },
  {
   id: 'tool.print', cat: '导出', enCat: 'Export',
   label: '打印 / 导出 PDF', enLabel: 'Print / Export PDF',
   keywords: 'print pdf vector export 打印 导出 矢量 谱子',
   kbd: 'Ctrl P',
   run: () => host.print(),
  },

  // ---- Tracks ----
  {
   id: 'track.add.guitar', cat: '轨道', enCat: 'Tracks',
   label: '添加钢弦吉他轨', enLabel: 'Add Steel Guitar Track',
   keywords: 'track add guitar steel multi 添加 轨道 吉他 钢弦',
   run: () => host.addTrack('guitar'),
  },
  {
   id: 'track.add.perc', cat: '轨道', enCat: 'Tracks',
   label: '添加琴箱打击轨', enLabel: 'Add Body Percussion Track',
   keywords: 'track add percussion body hit pm slap 添加 轨道 打击乐 拍箱 琴箱',
   run: () => host.addTrack('percussion'),
  },
  {
   id: 'track.tuning', cat: '轨道', enCat: 'Tracks',
   label: '调弦、变调夹与轨道设置', enLabel: 'Tuning, Capo & Track Settings',
   keywords: 'tuning capo drop dadgad track 调弦 变调夹 定弦 轨道',
   run: () => {
    if(global.GTPEditor?.openTuningDialog) global.GTPEditor.openTuningDialog(host._raw);
    else host.notify('调弦对话框尚未加载');
   },
  },
  {
   id: 'track.barCapo', cat: '轨道', enCat: 'Tracks',
   label: '当前小节 / 拍点中途换变调夹 / 蜘蛛夹',
   enLabel: 'Mid-Song / Mid-Bar Capo & Spider Capo',
   keywords: 'capo spider partial mid bar beat change glider 变调夹 蜘蛛夹 部分夹 换夹 滚夹',
   run: () => host.openBarCapo ? host.openBarCapo() : global.GTPEditor?.openBarCapoDialog?.(host._raw),
  },
  {
   id: 'edit.beatText', cat: '编辑', enCat: 'Edit',
   label: '编辑当前拍文字标注',
   enLabel: 'Edit Beat Text Annotation',
   keywords: 'text annotation expression note lyric mark 标注 拍注 表情 文字',
   shortcut: 'Shift+T',
   run: () => global.GTPEditor?.openBeatTextDialog?.(host._raw),
  },
  {
   id: 'edit.muteStop', cat: '编辑', enCat: 'Edit',
   label: '切换当前拍静音止弦 / 休止续响',
   enLabel: 'Toggle Silent String Stop / Keep-Ring',
   keywords: 'stop mute damp ring rest silence 止音 止弦 静音 续响',
   run: () => global.GTPEditor?.applyTechnique?.(host._raw, 'muteStop', {}),
  },
 ];

 // Dynamic track switch commands
 const tracks = Array.isArray(proj?.tracks) ? proj.tracks : [];
 tracks.forEach((tr, idx) => {
  const isActive = idx === (proj.activeTrack || 0);
  const trNameZh = tr.name || (tr.kind === 'percussion' ? '琴箱打击' : '钢弦吉他');
  const trNameEn = tr.name || (tr.kind === 'percussion' ? 'Body Percussion' : 'Steel Guitar');
  cmds.push({
   id: `track.switch.${idx}`,
   cat: '轨道', enCat: 'Tracks',
   label: `切换轨道 ${idx + 1}：${trNameZh}`,
   enLabel: `Switch to Track ${idx + 1}: ${trNameEn}`,
   keywords: `switch track select 切换 轨道 ${idx + 1} ${tr.name || ''} ${tr.kind || ''}`,
   badge: isActive ? '当前轨' : '', enBadge: isActive ? 'Active' : '',
   run: () => host.selectTrack(idx),
  });
 });

 // ---- Score & Export ----
 cmds.push(
  {
   id: 'score.new', cat: '曲谱', enCat: 'Score',
   label: '新建空白曲谱', enLabel: 'New Blank Score',
   keywords: 'new blank score create 新建 空白 曲谱',
   run: () => {
    if(typeof blank === 'function') host.openProject(blank());
    else document.getElementById('new')?.click();
   },
  },
  {
   id: 'score.open', cat: '曲谱', enCat: 'Score',
   label: '打开或导入本地曲谱', enLabel: 'Open / Import Local Score',
   keywords: 'open import gp gp5 gpx musicxml json 打开 导入 曲谱',
   kbd: 'Ctrl O',
   run: () => host.openFile(),
  },
  {
   id: 'score.save', cat: '曲谱', enCat: 'Score',
   label: '原位保存工程', enLabel: 'Save Project In-Place',
   keywords: 'save file handle inplace json 保存 工程 原位',
   kbd: 'Ctrl S',
   run: () => {
    if(typeof host._raw?.saveInPlace === 'function') host._raw.saveInPlace();
    else saveProjectInPlace(host.getProject(), host._raw);
   },
  },
  {
   id: 'score.export.wav', cat: '导出', enCat: 'Export',
   label: '导出全曲 WAV (48 kHz)', enLabel: 'Export Full Mix WAV (48 kHz)',
   keywords: 'export wav audio mix render 导出 音频 混音',
   run: () => exportStemsDialog(host._raw, { defaultMode: 'mix' }),
  },
  {
   id: 'score.export.stems', cat: '导出', enCat: 'Export',
   label: '导出分轨 WAV', enLabel: 'Export Track Stems WAV',
   keywords: 'export stems wav dry daw track 分轨 干声 无混响 导出 混音',
   run: () => exportStemsDialog(host._raw, { defaultMode: 'stems' }),
  },
  {
   id: 'score.export.gp', cat: '导出', enCat: 'Export',
   label: '导出 Guitar Pro (.gp)', enLabel: 'Export Guitar Pro (.gp)',
   keywords: 'export gp gp7 gp8 guitar pro tab downgrade 导出 吉他谱',
   run: () => {
    if(typeof host._raw?.exportGP === 'function'){ host._raw.exportGP(); return; }
    document.getElementById('exportGp')?.click();
   },
  },
  {
   id: 'score.export.musicxml', cat: '导出', enCat: 'Export',
   label: '导出 MusicXML 4.0', enLabel: 'Export MusicXML 4.0',
   keywords: 'export musicxml xml gp8 musescore dorico 导出 乐谱',
   run: async () => {
    const p = host.getProject();
    if(!p){ host.notify('当前没有可导出的曲谱'); return; }
    const fn = global.exportMusicXMLBlob || (typeof exportMusicXMLBlob === 'function' ? exportMusicXMLBlob : null);
    if(!fn){ host.notify('MusicXML 导出模块尚未加载'); return; }
    try{
     const blob = fn(p);
     const fname = `${safeFilename(p.title)}.musicxml`;
     if(typeof global.saveExportFile === 'function'){
      const res = await global.saveExportFile(blob, fname, { filterName: 'MusicXML 4.0', extensions: ['musicxml', 'xml'], mime: 'application/vnd.recordare.musicxml+xml' });
      if(res?.cancelled){ host.notify('已取消导出 MusicXML。'); return; }
      host.notify(res?.path ? `已导出 MusicXML 4.0：${res.path}` : '已导出 MusicXML 4.0 文件');
     }else{
      host.saveFile(blob, fname);
      host.notify('已导出 MusicXML 4.0 文件');
     }
    }catch(e){ host.notify('导出 MusicXML 失败：' + e.message); }
   },
  },
  {
   id: 'score.export.midi', cat: '导出', enCat: 'Export',
   label: '导出多轨 MIDI', enLabel: 'Export Multi-Track MIDI',
   keywords: 'export midi mid smf daw 导出',
   run: async () => {
    const p = host.getProject();
    if(!p){ host.notify('当前没有可导出的曲谱'); return; }
    if(!global.PracticeKit?.exportMidi){ host.notify('MIDI 导出模块尚未加载'); return; }
    try{
     const blob = global.PracticeKit.exportMidi(p, host.getTiming());
     const midiWarns = global.PracticeKit.exportMidi.lastWarnings || global.PracticeKit.encodeMidiBytes?.lastWarnings || [];
     const warnParts = [];
     if(midiWarns.some(w => w.code === 'MIDI_CHANNEL_LIMIT')) warnParts.push('超出 15 条旋律 MIDI 通道上限（部分轨道共享通道）');
     if(midiWarns.some(w => w.code === 'MIDI_WIDE_PITCH_BEND')) warnParts.push('含超 ±12 半音宽幅弯音');
     const warnSuffix = warnParts.length ? `（警告：${warnParts.join('；')}）` : '';
     const fname = `${safeFilename(p.title)}.mid`;
     if(typeof global.saveExportFile === 'function'){
      const res = await global.saveExportFile(blob, fname, { filterName: 'Standard MIDI', extensions: ['mid', 'midi'], mime: 'audio/midi' });
      if(res?.cancelled){ host.notify('已取消导出 MIDI。'); return; }
      host.notify((res?.path ? `已导出多轨 MIDI：${res.path}` : '已导出多轨 MIDI 文件') + warnSuffix);
     }else{
      host.saveFile(blob, fname);
      host.notify('已导出多轨 MIDI 文件' + warnSuffix);
     }
    }catch(e){ host.notify('导出 MIDI 失败：' + e.message); }
   },
  },
  {
   id: 'score.demo', cat: '曲谱', enCat: 'Score',
   label: '示范曲：暮色里的风', enLabel: 'Demo: Twilight Breeze',
   keywords: 'demo song example 暮色里的风 示范曲 原创',
   run: () => {
    if(typeof example === 'function') host.openProject(example());
    else document.getElementById('demo')?.click();
   },
  },
  {
   id: 'score.duo', cat: '曲谱', enCat: 'Score',
   label: '多轨示范：晨光', enLabel: 'Duo Demo: Morning Light',
   keywords: 'duo demo multi track exampleDuo 双吉他 琴箱 多轨 示范 晨光',
   run: () => {
    if(typeof exampleDuo === 'function') host.openProject(exampleDuo());
    else host.notify('双吉他示范曲生成器不可用');
   },
  },
  {
   id: 'score.welcome', cat: '曲谱', enCat: 'Score',
   label: '打开主页工作台 / 曲谱库', enLabel: 'Open Home Workbench / Library',
   keywords: 'home welcome start launcher recent library 主页 工作台 曲谱库 最近 启动',
   run: () => {
    if(typeof global.setHomeView === 'function' && document.getElementById('homeView')) global.setHomeView(true);
    else openWelcome(host._raw);
   },
  }
 );

 for(const custom of _customCommands){
  cmds.push(custom);
 }

 return cmds;
}

let _activePaletteClose = null;

function openPalette(rawHost){
 if(typeof document === 'undefined') return null;
 if(_activePaletteClose){ _activePaletteClose(); return null; }
 ensureStyles();

 const en = isEn();
 const host = normalizeHost(rawHost);
 const allCommands = buildCommands(host);
 let filtered = allCommands;
 let activeIdx = 0;

 const cmdLabel = c => (en && c.enLabel) ? c.enLabel : c.label;
 const cmdCat = c => (en && c.enCat) ? c.enCat : c.cat;
 const cmdBadge = c => (en && c.enBadge != null) ? c.enBadge : (c.badge || '');

 const backdrop = document.createElement('div');
 backdrop.id = 'ckPaletteBackdrop';
 backdrop.innerHTML = `
  <div class="ck-palette" role="dialog" aria-modal="true" aria-label="${en ? 'Command Palette' : '命令面板'}">
   <div class="ck-pal-head">
    <span class="ck-pal-icon" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg></span>
    <input type="text" class="ck-pal-input" id="ckPalInput" placeholder="${en ? 'Type a command…' : '搜索命令或快捷键…'}" autocomplete="off" spellcheck="false" aria-label="${en ? 'Search commands' : '搜索命令'}"/>
    <span class="ck-pal-kbd">ESC</span>
   </div>
   <div class="ck-pal-list" id="ckPalList" role="listbox"></div>
   <div class="ck-pal-foot">
    <span>${en ? '<kbd>↑</kbd> <kbd>↓</kbd> Navigate · <kbd>Enter</kbd> Run · <kbd>Esc</kbd> Close' : '<kbd>↑</kbd> <kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 执行 · <kbd>Esc</kbd> 关闭'}</span>
    <span id="ckPalCount"></span>
   </div>
  </div>
 `;
 document.body.append(backdrop);

 const inputEl = backdrop.querySelector('#ckPalInput');
 const listEl = backdrop.querySelector('#ckPalList');
 const countEl = backdrop.querySelector('#ckPalCount');

 function filterCommands(q){
  const query = (q || '').trim();
  if(!query){
   filtered = allCommands;
  }else{
   const scored = [];
   for(const c of allCommands){
    const disp = cmdLabel(c);
    const mLabel = fuzzyMatch(query, disp);
    const mFull = fuzzyMatch(query, `${c.label} ${c.enLabel || ''} ${c.cat} ${c.enCat || ''} ${c.keywords || ''} ${c.kbd || ''}`);
    if(!mLabel && !mFull) continue;
    const score = (mLabel ? mLabel.score * 1.45 : 0) + (mFull ? mFull.score : 0);
    scored.push({ c, score });
   }
   scored.sort((a, b) => b.score - a.score);
   filtered = scored.map(x => x.c);
  }
  activeIdx = 0;
  renderList(query);
 }

 function renderList(query){
  countEl.textContent = en ? `${filtered.length} / ${allCommands.length} commands` : `${filtered.length} / ${allCommands.length} 项`;
  if(!filtered.length){
   listEl.innerHTML = `<div class="ck-pal-empty">${en ? 'No matching commands.' : '没有找到匹配的命令'}</div>`;
   return;
  }
  const html = [];
  let lastCat = '';
  const showCats = !query;
  filtered.forEach((cmd, idx) => {
   const cat = cmdCat(cmd);
   if(showCats && cat !== lastCat){
    lastCat = cat;
    html.push(`<div class="ck-pal-cat">${uEsc(cat)}</div>`);
   }
   const bText = cmdBadge(cmd);
   const badge = bText ? `<span class="ck-pal-badge">${uEsc(bText)}</span>` : '';
   const kbd = cmd.kbd ? `<span class="ck-pal-kbd">${uEsc(cmd.kbd)}</span>` : '';
   html.push(`<button type="button" class="ck-pal-item${idx === activeIdx ? ' active' : ''}" role="option" aria-selected="${idx === activeIdx}" data-idx="${idx}">
    <span class="ck-pal-label">${highlightLabel(cmdLabel(cmd), query)}</span>
    ${badge}${kbd}
   </button>`);
  });
  listEl.innerHTML = html.join('');
 }

 function setActive(idx){
  if(!filtered.length) return;
  activeIdx = (idx + filtered.length) % filtered.length;
  const items = listEl.querySelectorAll('.ck-pal-item');
  items.forEach((el, i) => {
   const isAct = i === activeIdx;
   el.classList.toggle('active', isAct);
   el.setAttribute('aria-selected', String(isAct));
   if(isAct) el.scrollIntoView({ block: 'nearest' });
  });
 }

 function runSelected(idx = activeIdx){
  const cmd = filtered[idx];
  close();
  if(cmd && typeof cmd.run === 'function'){
   try{ cmd.run(); }catch(e){ host.notify('执行命令失败：' + (e?.message || e)); }
  }
 }

 function close(){
  document.removeEventListener('keydown', onKey, true);
  backdrop.remove();
  if(_activePaletteClose === close) _activePaletteClose = null;
 }

 function onKey(e){
  if(e.key === 'Escape'){
   e.preventDefault(); e.stopPropagation(); close();
  }else if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){
   e.preventDefault(); e.stopPropagation(); close();
  }else if(e.key === 'ArrowDown'){
   e.preventDefault(); setActive(activeIdx + 1);
  }else if(e.key === 'ArrowUp'){
   e.preventDefault(); setActive(activeIdx - 1);
  }else if(e.key === 'Enter'){
   e.preventDefault(); e.stopPropagation(); runSelected(activeIdx);
  }
 }

 inputEl.addEventListener('input', () => filterCommands(inputEl.value));
 listEl.addEventListener('click', ev => {
  const item = ev.target.closest('[data-idx]');
  if(item) runSelected(Number(item.dataset.idx));
 });
 listEl.addEventListener('mousemove', ev => {
  const item = ev.target.closest('[data-idx]');
  if(!item) return;
  const idx = Number(item.dataset.idx);
  if(idx !== activeIdx) setActive(idx);
 });
 backdrop.addEventListener('click', e => { if(e.target === backdrop) close(); });
 document.addEventListener('keydown', onKey, true);

 _activePaletteClose = close;
 filterCommands('');
 setTimeout(() => inputEl.focus(), 0);
 return { close };
}

let _unbindPaletteShortcut = null;

function bindShortcut(rawHost){
 if(rawHost) _defaultHost = rawHost;
 if(_unbindPaletteShortcut){ _unbindPaletteShortcut(); _unbindPaletteShortcut = null; }
 if(typeof document === 'undefined') return () => {};

 function onGlobalKey(e){
  if(!(e.ctrlKey || e.metaKey) || e.altKey) return;
  if(e.key.toLowerCase() !== 'k') return;
  e.preventDefault();
  e.stopPropagation();
  openPalette(rawHost || _defaultHost);
 }

 document.addEventListener('keydown', onGlobalKey, true);
 _unbindPaletteShortcut = () => document.removeEventListener('keydown', onGlobalKey, true);
 return _unbindPaletteShortcut;
}

// ============================================================================
// 2. Data-Safety Auto-Draft & Crash Recovery (`CommandKit.autoDraft`)
// ============================================================================
let _draftDbPromise = null;
const _draftMemMap = new Map();
const _draftTimers = new Map();
const _pendingDrafts = new Map();
const _draftOpQueues = new Map();
let _autoSaveBound = false;

function enqueueKeyed(map, key, task){
 const k = key == null || key === '' ? '__default__' : String(key);
 const prev = map.get(k) || Promise.resolve();
 const next = prev.catch(() => {}).then(task);
 const tail = next.then(() => {}, () => {});
 map.set(k, tail);
 tail.finally(() => {
  if(map.get(k) === tail) map.delete(k);
 });
 return next;
}

function resolveDraftTabKey(p, opts = {}){
 const explicit = opts?.tabKey ?? opts?.tabId;
 if(typeof explicit === 'string' && explicit.trim()) return explicit.trim();
 try{
  if(typeof scoreTabs !== 'undefined' && typeof scoreTabs?.getActiveId === 'function'){
   const id = scoreTabs.getActiveId();
   if(id) return id;
  }
 }catch{}
 if(typeof _defaultHost?.getTabId === 'function'){
  const id = _defaultHost.getTabId();
  if(typeof id === 'string' && id.trim()) return id.trim();
 }
 if(typeof document !== 'undefined'){
  const cur = document.querySelector('#scoreTabs .scoreTab.current');
  if(cur?.dataset?.tabId) return cur.dataset.tabId;
 }
 if(p && typeof p === 'object' && typeof p.scoreId === 'string' && p.scoreId.trim()){
  return 'score_' + p.scoreId.trim();
 }
 return DRAFT_KEY;
}

function toDraftStorageKey(tabKey){
 const s = String(tabKey || '').trim();
 if(!s || s === DRAFT_KEY) return DRAFT_KEY;
 if(s.startsWith(DRAFT_KEY_PREFIX)) return s;
 return DRAFT_KEY_PREFIX + s;
}

function openDraftDB(){
 if(typeof indexedDB === 'undefined') return Promise.resolve(null);
 if(_draftDbPromise) return _draftDbPromise;
 _draftDbPromise = new Promise(resolve => {
  try{
   const req = indexedDB.open(DRAFT_DB, 1);
   req.onupgradeneeded = () => {
    const db = req.result;
    if(!db.objectStoreNames.contains(DRAFT_STORE)){
     db.createObjectStore(DRAFT_STORE, { keyPath: 'id' });
    }
   };
   req.onsuccess = () => {
    const db = req.result;
    db.onclose = () => { _draftDbPromise = null; };
    db.onversionchange = () => {
     try{ db.close(); }catch{}
     _draftDbPromise = null;
    };
    resolve(db);
   };
   req.onerror = () => { _draftDbPromise = null; resolve(null); };
   req.onblocked = () => { _draftDbPromise = null; resolve(null); };
  }catch{
   _draftDbPromise = null;
   resolve(null);
  }
 });
 return _draftDbPromise;
}

function draftTxDone(tx){
 return new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error || new Error('Draft IndexedDB transaction failed'));
  tx.onabort = () => reject(tx.error || new Error('Draft IndexedDB transaction aborted'));
 });
}

function readLocalStorageDraftMap(){
 const map = new Map();
 if(typeof localStorage !== 'undefined'){
  try{
   const raw = localStorage.getItem(DRAFT_LS_KEY);
   if(raw){
    const parsed = JSON.parse(raw);
    if(parsed && typeof parsed === 'object'){
     if(parsed.version === 2 && parsed.drafts && typeof parsed.drafts === 'object'){
      for(const [k, rec] of Object.entries(parsed.drafts)){
       if(rec && typeof rec === 'object' && rec.project){
        map.set(rec.id || k, rec);
       }
      }
     }else if(parsed.project){
      // Backward-compatible migration of legacy v1 single-draft fallback
      const legacyKey = parsed.id || DRAFT_KEY;
      map.set(legacyKey, { ...parsed, id: legacyKey });
     }
    }
   }
  }catch{}
 }
 return map;
}

function readDraftFallbackMap(){
 const map = readLocalStorageDraftMap();
 for(const [k, rec] of _draftMemMap.entries()){
  const prev = map.get(k);
  if(!prev || (rec.savedAt || 0) >= (prev.savedAt || 0)){
   map.set(k, uClone(rec));
  }
 }
 return map;
}

function persistDraftFallbackMap(map){
 if(typeof localStorage === 'undefined') return;
 try{
  if(!map.size){
   localStorage.removeItem(DRAFT_LS_KEY);
  }else{
   const drafts = {};
   for(const [k, rec] of map.entries()) drafts[k] = rec;
   localStorage.setItem(DRAFT_LS_KEY, JSON.stringify({ version: 2, drafts }));
  }
 }catch{}
}

function setFallbackDraft(storageKey, record){
 const copy = uClone(record);
 _draftMemMap.set(storageKey, copy);
 const lsMap = readLocalStorageDraftMap();
 lsMap.set(storageKey, copy);
 persistDraftFallbackMap(lsMap);
}

function deleteFallbackDraft(storageKey){
 _draftMemMap.delete(storageKey);
 const lsMap = readLocalStorageDraftMap();
 if(lsMap.delete(storageKey)){
  persistDraftFallbackMap(lsMap);
 }
}

function clearAllFallbackDrafts(){
 _draftMemMap.clear();
 if(typeof localStorage !== 'undefined'){
  try{ localStorage.removeItem(DRAFT_LS_KEY); }catch{}
 }
}

async function saveDraftNow(p, opts = {}){
 if(!p || typeof p !== 'object') return null;
 const tabKey = resolveDraftTabKey(p, opts);
 const storageKey = toDraftStorageKey(tabKey);

 const prevTimer = _draftTimers.get(storageKey);
 if(prevTimer){ clearTimeout(prevTimer); _draftTimers.delete(storageKey); }
 _pendingDrafts.delete(storageKey);

 if(typeof syncActiveTrack === 'function' && Array.isArray(p.tracks)){
  try{ syncActiveTrack(p); }catch{}
 }
 const snapshot = uClone(p);
 const record = {
  id: storageKey,
  tabKey: storageKey === DRAFT_KEY ? DRAFT_KEY : (tabKey.startsWith(DRAFT_KEY_PREFIX) ? tabKey.slice(DRAFT_KEY_PREFIX.length) : tabKey),
  scoreId: typeof snapshot.scoreId === 'string' ? snapshot.scoreId : '',
  title: String(snapshot.title || '未命名曲谱'),
  barsCount: Array.isArray(snapshot.bars) ? snapshot.bars.length : 0,
  tracksCount: Array.isArray(snapshot.tracks) && snapshot.tracks.length ? snapshot.tracks.length : 1,
  savedAt: Date.now(),
  sessionId: opts.sessionId || SESSION_ID,
  project: snapshot,
 };

 if(opts.syncFallback){
  // Synchronous fallback persistence guarantees survival across abrupt pagehide/reload
  setFallbackDraft(storageKey, record);
 }

 return enqueueKeyed(_draftOpQueues, storageKey, async () => {
  const db = await openDraftDB();
  if(!db){
   setFallbackDraft(storageKey, record);
   return { id: storageKey, tabKey: record.tabKey, title: record.title, savedAt: record.savedAt, storage: 'fallback' };
  }

  try{
   const tx = db.transaction(DRAFT_STORE, 'readwrite');
   tx.objectStore(DRAFT_STORE).put(record);
   await draftTxDone(tx);
   _draftMemMap.set(storageKey, uClone(record));
   if(!opts.syncFallback){
    // Keep localStorage clean once IDB durably stores this tab's draft
    const lsMap = readLocalStorageDraftMap();
    if(lsMap.delete(storageKey)){
     persistDraftFallbackMap(lsMap);
    }
   }
   return { id: storageKey, tabKey: record.tabKey, title: record.title, savedAt: record.savedAt, storage: 'idb' };
  }catch{
   _draftDbPromise = null;
   setFallbackDraft(storageKey, record);
   return { id: storageKey, tabKey: record.tabKey, title: record.title, savedAt: record.savedAt, storage: 'fallback' };
  }
 });
}

function scheduleDraft(p, opts = {}){
 if(!p || typeof p !== 'object') return;
 const tabKey = resolveDraftTabKey(p, opts);
 const storageKey = toDraftStorageKey(tabKey);
 if(!opts.skipEditBump){
  try{
   if(typeof scoreTabs !== 'undefined' && typeof scoreTabs?.markEdited === 'function'){
    scoreTabs.markEdited(tabKey);
   }
  }catch{}
 }
 _pendingDrafts.set(storageKey, { tabKey, project: p, opts: { ...opts, tabKey } });
 const existing = _draftTimers.get(storageKey);
 if(existing) clearTimeout(existing);
 const delay = Number.isFinite(opts.delayMs) ? Math.max(0, opts.delayMs) : DRAFT_DEBOUNCE_MS;
 const timer = setTimeout(() => {
  _draftTimers.delete(storageKey);
  const pending = _pendingDrafts.get(storageKey);
  _pendingDrafts.delete(storageKey);
  if(pending?.project) saveDraftNow(pending.project, pending.opts).catch(() => {});
 }, delay);
 _draftTimers.set(storageKey, timer);
}

function flushTabDraft(tabKey, proj, opts = {}){
 if(!tabKey) return Promise.resolve(null);
 const storageKey = toDraftStorageKey(tabKey);
 const pending = _pendingDrafts.get(storageKey);
 const target = proj || pending?.project;
 if(!target) return Promise.resolve(null);
 return saveDraftNow(target, { ...(pending?.opts || {}), ...opts, tabKey }).catch(() => null);
}

async function loadAllDrafts(){
 const merged = new Map();
 const fallbackMap = readDraftFallbackMap();
 for(const [k, rec] of fallbackMap.entries()){
  if(rec && rec.project) merged.set(rec.id || k, rec);
 }

 const db = await openDraftDB();
 if(db){
  try{
   const tx = db.transaction(DRAFT_STORE, 'readonly');
   const rows = await new Promise((res, rej) => {
    const req = tx.objectStore(DRAFT_STORE).getAll();
    req.onsuccess = () => res(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => rej(req.error);
   });
   for(const rec of rows){
    if(!rec || !rec.project) continue;
    const key = rec.id || DRAFT_KEY;
    const prev = merged.get(key);
    if(!prev || (rec.savedAt || 0) >= (prev.savedAt || 0)){
     merged.set(key, rec);
    }
   }
  }catch{
   _draftDbPromise = null;
  }
 }

 return [...merged.values()].sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0));
}

async function loadDraft(tabKey){
 if(tabKey != null && String(tabKey).trim()){
  const storageKey = toDraftStorageKey(tabKey);
  const all = await loadAllDrafts();
  return all.find(d => d.id === storageKey || d.tabKey === tabKey) || null;
 }
 const all = await loadAllDrafts();
 return all[0] || null;
}

async function clearDraft(tabKeyOrOpts){
 // Support clearing a single tab key, an array of storage/tab keys, or all drafts
 const clearAll = tabKeyOrOpts === undefined || tabKeyOrOpts === null || tabKeyOrOpts?.all === true;
 if(clearAll){
  for(const tid of _draftTimers.values()) clearTimeout(tid);
  _draftTimers.clear();
  _pendingDrafts.clear();
  clearAllFallbackDrafts();
  const pendingOps = [..._draftOpQueues.values()];
  if(pendingOps.length) await Promise.allSettled(pendingOps);
  clearAllFallbackDrafts();
  const db = await openDraftDB();
  if(!db) return true;
  try{
   const tx = db.transaction(DRAFT_STORE, 'readwrite');
   tx.objectStore(DRAFT_STORE).clear();
   await draftTxDone(tx);
   return true;
  }catch{
   _draftDbPromise = null;
   return true;
  }
 }

 const rawList = Array.isArray(tabKeyOrOpts)
  ? tabKeyOrOpts
  : [typeof tabKeyOrOpts === 'object' ? (tabKeyOrOpts.id || tabKeyOrOpts.tabKey || tabKeyOrOpts.tabId) : tabKeyOrOpts];
 const keys = [...new Set(rawList.filter(k => typeof k === 'string' && k.trim()).map(toDraftStorageKey))];
 if(!keys.length) return true;

 for(const storageKey of keys){
  const tid = _draftTimers.get(storageKey);
  if(tid){ clearTimeout(tid); _draftTimers.delete(storageKey); }
  _pendingDrafts.delete(storageKey);
  deleteFallbackDraft(storageKey);
 }

 await Promise.all(keys.map(storageKey => enqueueKeyed(_draftOpQueues, storageKey, async () => {
  deleteFallbackDraft(storageKey);
  const db = await openDraftDB();
  if(!db) return true;
  try{
   const tx = db.transaction(DRAFT_STORE, 'readwrite');
   tx.objectStore(DRAFT_STORE).delete(storageKey);
   await draftTxDone(tx);
   return true;
  }catch{
   _draftDbPromise = null;
   return true;
  }
 })));
 return true;
}

async function checkRecovery(rawHost, opts = {}){
 const all = await loadAllDrafts();
 const drafts = all.filter(d => d && d.project && (opts.includeCurrentSession || d.sessionId !== SESSION_ID));
 if(!drafts.length) return null;

 if(typeof document === 'undefined') return drafts.length === 1 ? drafts[0] : drafts;
 ensureStyles();

 const existing = document.getElementById('ckRecoveryBanner');
 if(existing) existing.remove();

 const en = isEn();
 const host = normalizeHost(rawHost);
 const banner = document.createElement('div');
 banner.id = 'ckRecoveryBanner';
 banner.setAttribute('role', 'status');

 if(drafts.length === 1){
  const draft = drafts[0];
  const draftTitle = draft.title || (en ? 'Untitled' : '未命名曲谱');
  banner.innerHTML = en
   ? `
   <span class="ck-rec-dot" aria-hidden="true"></span>
   <span class="ck-rec-msg">Unsaved draft "<strong>${uEsc(draftTitle)}</strong>" detected (${uEsc(formatRelativeTime(draft.savedAt))} · ${draft.barsCount || 0} ${(draft.barsCount || 0) === 1 ? 'bar' : 'bars'}). Restore it?</span>
   <button type="button" class="primary" data-rec="restore">Restore</button>
   <button type="button" class="box" data-rec="ignore">Dismiss</button>
  `
   : `
   <span class="ck-rec-dot" aria-hidden="true"></span>
   <span class="ck-rec-msg">检测到上次未保存草稿「<strong>${uEsc(draftTitle)}</strong>」（${uEsc(formatRelativeTime(draft.savedAt))} · ${draft.barsCount || 0} 小节），是否恢复？</span>
   <button type="button" class="primary" data-rec="restore">恢复</button>
   <button type="button" class="box" data-rec="ignore">忽略</button>
  `;
 }else{
  const previewTitles = drafts.slice(0, 3).map(d => d.title || (en ? 'Untitled' : '未命名曲谱'));
  const titleSummary = previewTitles.map(t => (en ? `"${uEsc(t)}"` : `「${uEsc(t)}」`)).join(en ? ', ' : '、')
   + (drafts.length > 3 ? (en ? ` +${drafts.length - 3} more` : ` 等 ${drafts.length} 份`) : '');
  banner.innerHTML = en
   ? `
   <span class="ck-rec-dot" aria-hidden="true"></span>
   <span class="ck-rec-msg"><strong>${drafts.length}</strong> unsaved drafts detected (${titleSummary}). Restore all?</span>
   <button type="button" class="primary" data-rec="restore">Restore All</button>
   <button type="button" class="box" data-rec="ignore">Dismiss</button>
  `
   : `
   <span class="ck-rec-dot" aria-hidden="true"></span>
   <span class="ck-rec-msg">检测到 <strong>${drafts.length}</strong> 份上次未保存草稿（${titleSummary}），是否全部恢复？</span>
   <button type="button" class="primary" data-rec="restore">全部恢复</button>
   <button type="button" class="box" data-rec="ignore">忽略</button>
  `;
 }
 document.body.append(banner);

 const draftIds = drafts.map(d => d.id);

 banner.querySelector('[data-rec="restore"]').addEventListener('click', () => {
  banner.remove();
  const enNow = isEn();
  let restoredCount = 0;
  const staleIds = [];
  try{
   for(const draft of drafts){
    const cloned = uClone(draft.project);
    host.openProject(cloned, { markDirty: true, recovered: true });
    restoredCount++;
    const newTabKey = host.getActiveTabKey(cloned);
    if(newTabKey && toDraftStorageKey(newTabKey) !== draft.id){
     staleIds.push(draft.id);
     saveDraftNow(cloned, { tabKey: newTabKey }).catch(() => {});
    }
   }
   if(staleIds.length) clearDraft(staleIds).catch(() => {});
   if(restoredCount === 1){
    const t = drafts[0].title || (enNow ? 'Untitled' : '未命名曲谱');
    host.notify(enNow
     ? `Restored unsaved draft "${t}". Remember to save with Ctrl+S.`
     : `已恢复未保存草稿「${t}」，请记得按 Ctrl+S 保存`);
   }else{
    host.notify(enNow
     ? `Restored ${restoredCount} unsaved drafts. Remember to save with Ctrl+S.`
     : `已恢复 ${restoredCount} 份未保存草稿，请记得按 Ctrl+S 保存`);
   }
  }catch(err){
   host.notify((enNow ? 'Failed to restore draft: ' : '恢复草稿失败：') + (err?.message || (enNow ? 'Unknown error' : '未知错误')));
  }
 });

 banner.querySelector('[data-rec="ignore"]').addEventListener('click', () => {
  banner.remove();
  clearDraft(draftIds).catch(() => {});
  host.notify(isEn() ? 'Dismissed unsaved draft(s)' : '已忽略上次未保存草稿');
 });

 return drafts.length === 1 ? drafts[0] : drafts;
}

function bindAutoSave(rawHost){
 if(_autoSaveBound || typeof window === 'undefined') return;
 _autoSaveBound = true;
 const flushAll = (syncFallback = false) => {
  const host = normalizeHost(rawHost || _defaultHost);
  const flushedKeys = new Set();

  // 1. Flush any pending debounced edits across all tabs
  for(const [storageKey, entry] of [..._pendingDrafts.entries()]){
   flushedKeys.add(storageKey);
   if(entry?.project){
    saveDraftNow(entry.project, { ...(entry.opts || {}), tabKey: entry.tabKey, syncFallback }).catch(() => {});
   }
  }

  // 2. Flush every currently dirty tab (active and backgrounded)
  let handledTabs = false;
  try{
   if(typeof scoreTabs !== 'undefined' && typeof scoreTabs?.getAllTabStates === 'function'){
    handledTabs = true;
    for(const t of scoreTabs.getAllTabStates()){
     if(!t.dirty || !t.project) continue;
     const sk = toDraftStorageKey(t.id);
     if(flushedKeys.has(sk)) continue;
     flushedKeys.add(sk);
     saveDraftNow(t.project, { tabKey: t.id, syncFallback }).catch(() => {});
    }
   }
  }catch{}

  if(!handledTabs && host.isDirty()){
   const p = host.getProject();
   if(p){
    const tk = host.getActiveTabKey(p);
    const sk = toDraftStorageKey(tk);
    if(!flushedKeys.has(sk)){
     saveDraftNow(p, { tabKey: tk, syncFallback }).catch(() => {});
    }
   }
  }
 };
 window.addEventListener('pagehide', () => flushAll(true));
 document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'hidden') flushAll(true);
 });
}

const autoDraft = {
 DB_NAME: DRAFT_DB,
 DEBOUNCE_MS: DRAFT_DEBOUNCE_MS,
 SESSION_ID,
 schedule: scheduleDraft,
 flushTab: flushTabDraft,
 saveNow: saveDraftNow,
 load: loadDraft,
 loadAll: loadAllDrafts,
 clear: clearDraft,
 checkRecovery,
 bindAutoSave,
};

// ============================================================================
// 3. File System Access API In-Place Save (`CommandKit.saveProjectInPlace`)
// ============================================================================
const _tabHandles = new Map();
const _tabSaveQueues = new Map();
const _activeHandleSlots = [];
let _handleSlotCoord = Promise.resolve();

function serializeTabSave(tabKey, task){
 return enqueueKeyed(_tabSaveQueues, tabKey, task);
}

function runInHandleCoord(fn){
 const next = _handleSlotCoord.catch(() => {}).then(fn);
 _handleSlotCoord = next.then(() => {}, () => {});
 return next;
}

async function isSameFileHandle(a, b){
 if(a === b) return true;
 if(!a || !b) return false;
 if(typeof a.isSameEntry === 'function'){
  try{
   return Boolean(await a.isSameEntry(b));
  }catch{}
 }
 if(typeof b.isSameEntry === 'function'){
  try{
   return Boolean(await b.isSameEntry(a));
  }catch{}
 }
 return false;
}

function serializeHandleWrite(handle, task){
 if(!handle || (typeof handle !== 'object' && typeof handle !== 'function')){
  return Promise.resolve().then(task);
 }
 return (async () => {
  let releaseTurn;
  const myTurnDone = new Promise(r => { releaseTurn = r; });

  const { slot, prevTail } = await runInHandleCoord(async () => {
   let matched = null;
   for(const existing of _activeHandleSlots){
    if(await isSameFileHandle(existing.handle, handle)){
     matched = existing;
     break;
    }
   }
   if(matched){
    const prev = matched.tail;
    matched.tail = myTurnDone;
    matched.count += 1;
    matched.handle = handle;
    return { slot: matched, prevTail: prev };
   }
   const created = { handle, tail: myTurnDone, count: 1 };
   _activeHandleSlots.push(created);
   return { slot: created, prevTail: Promise.resolve() };
  });

  try{
   await prevTail;
   return await task();
  }finally{
   releaseTurn();
   runInHandleCoord(() => {
    slot.count -= 1;
    if(slot.count <= 0){
     const idx = _activeHandleSlots.indexOf(slot);
     if(idx !== -1) _activeHandleSlots.splice(idx, 1);
    }
   }).catch(() => {});
  }
 })();
}

function setTabFileHandle(tabKey, handle){
 if(tabKey == null) return;
 if(handle) _tabHandles.set(tabKey, handle);
 else _tabHandles.delete(tabKey);
}

function getTabFileHandle(tabKey){
 return tabKey != null ? (_tabHandles.get(tabKey) || null) : null;
}

function clearTabFileHandle(tabKey){
 if(tabKey != null) _tabHandles.delete(tabKey);
}

async function saveProjectInPlace(projArg, rawHost, opts = {}){
 const en = isEn();
 const host = normalizeHost(rawHost);
 const ownedToken = !opts.saveToken;
 const saveToken = opts.saveToken || host.beginSave(opts.tabKey);
 const p = saveToken?.project || projArg || host.getProject();
 if(!p || typeof p !== 'object'){
  if(ownedToken && saveToken) host.abortSave(saveToken);
  host.notify(en ? 'No score project to save' : '当前没有可保存的曲谱工程');
  return { saved: false, method: 'none' };
 }

 if(!saveToken){
  if(typeof syncActiveTrack === 'function' && Array.isArray(p.tracks)){
   syncActiveTrack(p);
  }
  global.PracticeKit?.recent?.ensureScoreId?.(p);
 }
 const jsonText = opts.jsonText || saveToken?.jsonText || JSON.stringify(p);
 const scoreId = p.scoreId || global.PracticeKit?.recent?.getScoreId?.(p) || '';
 const suggestedName = safeFilename(p.title || (en ? 'Untitled' : '未命名曲谱')) + '.genmu.json';
 const tabKey = opts.tabKey ?? saveToken?.tabId ?? host.getActiveTabKey(p);

 const runSave = async () => {
  let handle = opts.saveAs ? null : getTabFileHandle(tabKey);
  const hasExistingHandle = !!(handle && typeof handle.createWritable === 'function');
  const hasPickerFn = typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
  const pickerIsCustom = hasPickerFn && !/\[native code\]/.test(Function.prototype.toString.call(window.showSaveFilePicker));
  const canUsePicker = hasPickerFn && (
   pickerIsCustom
   || (window.isSecureContext && /^https?:$/i.test(window.location?.protocol || '') && !navigator.webdriver)
  );

  if(hasExistingHandle || canUsePicker){
   let acquiredHandle = handle;
   try{
    if(!acquiredHandle){
     acquiredHandle = await window.showSaveFilePicker({
      suggestedName,
      types: [{
       description: en ? 'Genmu Score Project (.genmu.json)' : '弦木曲谱工程 (.genmu.json)',
       accept: { 'application/json': ['.genmu.json', '.json'] },
      }],
     });
     const tabStillOpen = typeof scoreTabs === 'undefined' || typeof scoreTabs?.hasTab !== 'function' || scoreTabs.hasTab(tabKey);
     if(tabStillOpen) setTabFileHandle(tabKey, acquiredHandle);
    }

    return await serializeHandleWrite(acquiredHandle, async () => {
     // Ensure readwrite permission if handle was kept across saves
     if(typeof acquiredHandle.queryPermission === 'function'){
      let perm = await acquiredHandle.queryPermission({ mode: 'readwrite' });
      if(perm !== 'granted' && typeof acquiredHandle.requestPermission === 'function'){
       perm = await acquiredHandle.requestPermission({ mode: 'readwrite' });
      }
      if(perm !== 'granted') throw new Error(en ? 'File write permission denied' : '未获得文件写入权限');
     }

     const writable = await acquiredHandle.createWritable();
     try{
      await writable.write(jsonText);
      await writable.close();
     }catch(writeErr){
      if(typeof writable?.abort === 'function'){
       try{ await writable.abort(); }catch{}
      }
      throw writeErr;
     }

     const committed = saveToken
      ? host.commitSave(saveToken, jsonText)
      : (host.markClean(jsonText), { committed: true, stale: false, clean: true });
     const isCommitted = Boolean(committed && committed.committed && !committed.stale);
     const isClean = Boolean(isCommitted && committed.clean);
     if(isClean){
      try{ await autoDraft.clear(tabKey); }catch{}
     }
     if(isCommitted && global.PracticeKit?.recent?.save){
      try{ await global.PracticeKit.recent.save(JSON.parse(jsonText), { id: scoreId || p.scoreId }); }catch{}
     }
     const savedName = acquiredHandle.name || suggestedName;
     host.notify(en ? `Saved in place: ${savedName}` : `已原位保存：${savedName}`);
     return { saved: true, method: 'fsa', fileName: savedName, handle: acquiredHandle, clean: isClean };
    });
   }catch(err){
    if(err?.name === 'AbortError'){
     if(saveToken) host.abortSave(saveToken);
     return { saved: false, cancelled: true, method: 'fsa' };
    }
    // If picker itself failed due to browser context restriction before acquiring a handle, allow Blob fallback
    const pickerBlockedBeforeHandle = !acquiredHandle && (err?.name === 'SecurityError' || err?.name === 'NotAllowedError' || err?.name === 'TypeError');
    if(!pickerBlockedBeforeHandle){
     if(err?.name === 'NotFoundError') clearTabFileHandle(tabKey);
     if(saveToken) host.abortSave(saveToken);
     const msg = err?.message || String(err);
     host.notify((en ? 'Failed to write file: ' : '写入文件失败：') + msg);
     return { saved: false, error: msg, method: 'fsa' };
    }
   }
  }

  // Graceful fallback: Blob download (when FSA picker is unavailable)
  try{
   const blob = new Blob([jsonText], { type: 'application/json' });
   host.saveFile(blob, suggestedName);
   const committed = saveToken
    ? host.commitSave(saveToken, jsonText)
    : (host.markClean(jsonText), { committed: true, stale: false, clean: true });
   const isCommitted = Boolean(committed && committed.committed && !committed.stale);
   const isClean = Boolean(isCommitted && committed.clean);
   if(isClean){
    try{ await autoDraft.clear(tabKey); }catch{}
   }
   if(isCommitted && global.PracticeKit?.recent?.save){
    try{ await global.PracticeKit.recent.save(JSON.parse(jsonText), { id: scoreId || p.scoreId }); }catch{}
   }
   host.notify(en ? `Saved project file: ${suggestedName}` : `已保存工程文件：${suggestedName}`);
   return { saved: true, method: 'blob', fileName: suggestedName, clean: isClean };
  }catch(err){
   if(saveToken) host.abortSave(saveToken);
   const msg = err?.message || String(err);
   host.notify((en ? 'Save failed: ' : '保存失败：') + msg);
   return { saved: false, error: msg, method: 'blob' };
  }
 };

 if(opts._tabSerialized) return await runSave();
 return await serializeTabSave(tabKey, runSave);
}

// ============================================================================
// 4. Welcome Workbench Modal (`CommandKit.openWelcome`)
// ============================================================================
let _activeWelcomeClose = null;

const WELCOME_ICONS = {
 folder: '<svg class="ck-w-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 19V5h7l2 3h9v3M3 19l3-8h16l-3 8z"/></svg>',
 file: '<svg class="ck-w-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H5v20h14V7zM14 2v6h5M9 14h6m-3-3v6"/></svg>',
 solo: '<svg class="ck-w-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17V5l11-2v12"/><circle cx="6" cy="17" r="2.7"/><circle cx="17" cy="15" r="2.7"/></svg>',
 tracks: '<svg class="ck-w-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="1.8" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="11" cy="17" r="1.8" fill="currentColor" stroke="none"/></svg>',
 sound: '<svg class="ck-w-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4"/></svg>',
};

function openWelcome(rawHost){
 if(typeof document === 'undefined') return null;
 if(typeof global.setHomeView === 'function' && document.getElementById('homeView')){
  global.setHomeView(true);
  return { close: () => global.setHomeView(false) };
 }
 if(_activeWelcomeClose){ _activeWelcomeClose(); _activeWelcomeClose = null; }
 ensureStyles();

 const en = isEn();
 const host = normalizeHost(rawHost);
 let hideOnStart = false;
 try{ hideOnStart = localStorage.getItem(WELCOME_HIDE_KEY) === '1'; }catch{}

 const backdrop = document.createElement('div');
 backdrop.className = 'ck-backdrop center';
 backdrop.id = 'ckWelcomeBackdrop';
 backdrop.innerHTML = `
  <div class="ck-modal" role="dialog" aria-modal="true" aria-label="${en ? 'Start' : '开始'}">
   <div class="ck-m-head">
    <svg width="24" height="27" fill="none" viewBox="0 0 40 44" aria-hidden="true"><path d="M20 2C9 2 2 6 2 14c0 9 11 28 18 28s18-19 18-28C38 6 31 2 20 2Z" fill="#ffbe6d"/><path d="M10 16v8m5-12v15m5-19v24m5-19v14m5-11v7" stroke="#1c1d1c" stroke-linecap="round" stroke-width="2.4"/></svg>
    <h2>${en ? 'Genmu 0.2.5' : '弦木 0.2.5'}</h2>
    <button type="button" class="ck-m-close" id="ckWelcomeClose" aria-label="${en ? 'Close' : '关闭'}">×</button>
   </div>
   <div class="ck-m-body">
    <div class="ck-w-grid">
     <div>
      <div class="ck-sec-title"><span>${en ? 'Start' : '开始'}</span><span class="ck-pal-kbd">Ctrl+K</span></div>
      <div class="ck-w-cards">
       <button type="button" class="ck-w-card span2" id="ckWDrop">
        <span class="ck-w-card-head">${WELCOME_ICONS.folder}<strong>${en ? 'Open or Drop Score File' : '打开或拖入本地曲谱'}</strong></span>
        <small>.gp / .gpx / .gp5 / .gp4 / .gp3 / .musicxml / .genmu.json</small>
       </button>
       <button type="button" class="ck-w-card" data-wact="blank">
        <span class="ck-w-card-head">${WELCOME_ICONS.file}<strong>${en ? 'New Blank Score' : '新建空白曲谱'}</strong></span>
        <small>${en ? 'Standard 4/4 guitar tablature' : '4/4 拍空白六线谱'}</small>
       </button>
       <button type="button" class="ck-w-card" data-wact="demo">
        <span class="ck-w-card-head">${WELCOME_ICONS.solo}<strong>${en ? 'Demo: Twilight Breeze' : '示范曲：暮色里的风'}</strong></span>
        <small>${en ? 'Solo fingerstyle with body percussion' : '单吉他指弹与琴箱节奏'}</small>
       </button>
       <button type="button" class="ck-w-card" data-wact="duo">
        <span class="ck-w-card-head">${WELCOME_ICONS.tracks}<strong>${en ? 'Duo Demo: Morning Light' : '多轨示范：晨光'}</strong></span>
        <small>${en ? '2 guitars + body percussion, Capo 5' : '双吉他与琴箱三轨，Capo 5'}</small>
       </button>
       <button type="button" class="ck-w-card" data-wact="showcase">
        <span class="ck-w-card-head">${WELCOME_ICONS.sound}<strong>${en ? 'Sound Showcase' : '技巧与音效全览'}</strong></span>
        <small>${en ? '49 techniques and 25 body hit spots' : '49 项演奏技巧与 25 点琴箱矩阵'}</small>
       </button>
      </div>
     </div>
     <div>
      <div class="ck-sec-title"><span>${en ? 'My Library' : '我的曲谱库'}</span><span id="ckWRecCount"></span></div>
      <div id="ckWStorageBar" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:11.5px;color:var(--ui-text-secondary,#98a3ad)"></div>
      <div class="ck-w-recent" id="ckWRecentList">
       <div class="ck-pal-empty">${en ? 'Loading…' : '正在读取…'}</div>
      </div>
     </div>
    </div>
   </div>
   <div class="ck-m-foot">
    <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--ui-text-secondary,#98a3ad);cursor:pointer">
     <input type="checkbox" id="ckWHideCheck" ${hideOnStart ? 'checked' : ''}/> ${en ? 'Do not show on startup' : '启动时不显示此窗口'}
    </label>
    <button type="button" class="box" id="ckWContinue">${en ? 'Continue' : '进入当前曲谱'}</button>
   </div>
  </div>
 `;
 document.body.append(backdrop);

 const recListEl = backdrop.querySelector('#ckWRecentList');
 const recCountEl = backdrop.querySelector('#ckWRecCount');
 const storageBarEl = backdrop.querySelector('#ckWStorageBar');
 const dropCard = backdrop.querySelector('#ckWDrop');
 const hideChk = backdrop.querySelector('#ckWHideCheck');

 hideChk.addEventListener('change', () => {
  try{ localStorage.setItem(WELCOME_HIDE_KEY, hideChk.checked ? '1' : '0'); }catch{}
 });

 function close(){
  document.removeEventListener('keydown', onKey, true);
  backdrop.remove();
  if(_activeWelcomeClose === close) _activeWelcomeClose = null;
 }
 function onKey(e){
  if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); close(); }
 }

 backdrop.querySelector('#ckWelcomeClose').addEventListener('click', close);
 backdrop.querySelector('#ckWContinue').addEventListener('click', close);
 backdrop.addEventListener('click', e => { if(e.target === backdrop) close(); });
 document.addEventListener('keydown', onKey, true);

 // Drag & Drop directly onto the Welcome card
 dropCard.addEventListener('click', () => {
  close();
  host.openFile();
 });
 dropCard.addEventListener('dragover', e => {
  e.preventDefault();
  dropCard.classList.add('dragover');
 });
 dropCard.addEventListener('dragleave', () => dropCard.classList.remove('dragover'));
 dropCard.addEventListener('drop', e => {
  e.preventDefault();
  dropCard.classList.remove('dragover');
  const f = e.dataTransfer?.files?.[0];
  if(f){
   close();
   host.openFile(f);
  }
 });

 backdrop.querySelectorAll('[data-wact]').forEach(btn => {
  btn.addEventListener('click', () => {
   const act = btn.dataset.wact;
   close();
   if(act === 'blank'){
    if(typeof blank === 'function') host.openProject(blank());
    else document.getElementById('new')?.click();
   }else if(act === 'demo'){
    if(typeof example === 'function') host.openProject(example());
    else document.getElementById('demo')?.click();
   }else if(act === 'duo'){
    if(typeof exampleDuo === 'function') host.openProject(exampleDuo());
    else host.notify('双吉他示范曲生成器不可用');
   }else if(act === 'showcase'){
    host.openShowcase();
   }
  });
 });

 async function loadRecentUI(){
  const recentApi = global.PracticeKit?.recent;
  if(storageBarEl && typeof recentApi?.getStorageInfo === 'function'){
   recentApi.getStorageInfo().then(info => {
    if(!storageBarEl.isConnected) return;
    if(info?.mode === 'desktop' && info.dir){
     storageBarEl.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${uEsc(info.dir)}">${uEsc(info.dir)}</span><button type="button" class="box" id="ckWOpenDir" style="height:24px;padding:0 8px;font-size:11px;flex:none">${en ? 'Open Folder' : '打开文件夹'}</button>`;
     storageBarEl.querySelector('#ckWOpenDir')?.addEventListener('click', () => { recentApi.openDir?.(); });
    }else{
     storageBarEl.textContent = en ? 'Local browser library — use Export Project to back up files' : '本地浏览器曲谱库 · 需要文件备份请用「导出 ▾ → 导出工程」';
    }
   }).catch(() => {});
  }
  if(!recentApi || typeof recentApi.list !== 'function'){
   recCountEl.textContent = '';
   recListEl.innerHTML = `<div class="ck-pal-empty">${en ? 'No saved scores yet.' : '曲谱库暂无曲谱'}</div>`;
   return;
  }
  try{
   const rows = await recentApi.list();
   recCountEl.textContent = rows.length ? (en ? `${rows.length}` : `${rows.length} 首`) : '';
   if(!rows.length){
    recListEl.innerHTML = `<div class="ck-pal-empty">${en ? 'Your library is empty.<br/>Imported or saved scores appear here.' : '曲谱库还是空的。<br/>导入或保存的曲谱会自动出现在这里。'}</div>`;
    return;
   }
   recListEl.innerHTML = rows.map(r => `
    <div class="ck-w-rec-item" data-rec-id="${uEsc(r.id)}" role="button" tabindex="0">
     <div class="ck-w-rec-main">
      <div class="ck-w-rec-title">${uEsc(r.title || (en ? 'Untitled' : '未命名曲谱'))}</div>
      <div class="ck-w-rec-meta">${en ? `${r.barsCount || 0} bars · ${r.tracksCount || 1} ${(r.tracksCount || 1) === 1 ? 'track' : 'tracks'}` : `${r.barsCount || 0} 小节 · ${r.tracksCount || 1} 轨`} · ${uEsc(formatRelativeTime(r.updatedAt))}</div>
     </div>
     <button type="button" class="ck-w-rec-del" data-del-id="${uEsc(r.id)}" title="${en ? 'Remove from library' : '从曲谱库删除'}" aria-label="${en ? 'Remove' : '移除'}">×</button>
    </div>
   `).join('');
  }catch{
   recListEl.innerHTML = `<div class="ck-pal-empty">${en ? 'Failed to read library.' : '读取曲谱库失败'}</div>`;
  }
 }

 async function openRecentById(id){
  const data = await global.PracticeKit?.recent?.load?.(id);
  if(data){
   close();
   host.openProject(data);
   host.notify(`已打开最近曲谱：${data.title || '未命名曲谱'}`);
  }else{
   host.notify('该曲谱记录已不存在');
  }
 }

 recListEl.addEventListener('click', async ev => {
  const del = ev.target.closest('[data-del-id]');
  if(del){
   ev.stopPropagation();
   await global.PracticeKit?.recent?.remove?.(del.dataset.delId);
   loadRecentUI();
   return;
  }
  const item = ev.target.closest('[data-rec-id]');
  if(!item) return;
  await openRecentById(item.dataset.recId);
 });
 recListEl.addEventListener('keydown', async ev => {
  if(ev.key !== 'Enter' && ev.key !== ' ') return;
  const item = ev.target.closest('[data-rec-id]');
  if(!item) return;
  ev.preventDefault();
  await openRecentById(item.dataset.recId);
 });

 _activeWelcomeClose = close;
 loadRecentUI();
 return { close };
}

function shouldShowWelcomeOnStartup(){
 try{ return localStorage.getItem(WELCOME_HIDE_KEY) !== '1'; }catch{ return true; }
}

// ============================================================================
// 5. Per-Track Stems WAV Export with Live Progress & Cancel
// ============================================================================
function makeAbortError(){
 if(typeof DOMException === 'function') return new DOMException('已取消导出', 'AbortError');
 const e = new Error('已取消导出');
 e.name = 'AbortError';
 return e;
}

function getAudibleTracks(p){
 if(!p || typeof p !== 'object') return [];
 if(!Array.isArray(p.tracks) || !p.tracks.length){
  return [{
   index: 0,
   track: {
    id: 'tr_1',
    name: p.title || '原声吉他',
    kind: 'guitar',
    tuning: p.tuning || [64, 59, 55, 50, 45, 40],
    capo: p.capo || 0,
    ...(Array.isArray(p.capos) && p.capos.length === 6 ? { capos: [...p.capos] } : {}),
    volume: 85,
    pan: 0,
    mute: false,
    solo: false,
    firstString: p.firstString || 'wood228',
    withBody: p.withBody !== false,
    pmBass: !!p.pmBass,
    hitVolume: p.hitVolume ?? 74,
    color: '#d97706',
    bars: p.bars || [],
   },
  }];
 }
 const hasSolo = p.tracks.some(t => t.solo);
 const list = [];
 p.tracks.forEach((tr, index) => {
  const audible = hasSolo ? !!tr.solo : !tr.mute;
  if(audible && (tr.volume ?? 85) > 0){
   list.push({ index, track: tr });
  }
 });
 return list;
}

function buildStemProject(baseProject, tr, dry = false){
 const copy = uClone(baseProject);
 const stemTrack = uClone(tr);
 stemTrack.mute = false;
 stemTrack.solo = false;
 copy.tracks = [stemTrack];
 copy.activeTrack = 0;
 if(typeof _mirrorTrackToTop === 'function'){
  _mirrorTrackToTop(copy, stemTrack);
 }else{
  copy.bars = stemTrack.bars;
  copy.tuning = Array.isArray(stemTrack.tuning) && stemTrack.tuning.length === 6 ? stemTrack.tuning : [64, 59, 55, 50, 45, 40];
  if(Array.isArray(stemTrack.capos) && stemTrack.capos.length === 6){
   const arr = stemTrack.capos.map(v => uClamp(Math.round(+v || 0), 0, 14));
   if(arr.every(v => v === arr[0])){
    stemTrack.capo = arr[0];
    delete stemTrack.capos;
    copy.capo = arr[0];
    delete copy.capos;
   }else{
    stemTrack.capo = 0;
    stemTrack.capos = arr;
    copy.capo = 0;
    copy.capos = [...arr];
   }
  }else{
   delete stemTrack.capos;
   copy.capo = stemTrack.capo ?? 0;
   delete copy.capos;
  }
  copy.firstString = stemTrack.firstString ?? 'wood228';
  copy.withBody = stemTrack.kind === 'percussion' ? true : !!stemTrack.withBody;
  copy.pmBass = !!stemTrack.pmBass;
  copy.hitVolume = stemTrack.hitVolume ?? 74;
  if(stemTrack.acoustics && typeof stemTrack.acoustics === 'object') copy.acoustics = uClone(stemTrack.acoustics);
  else delete copy.acoustics;
 }
 if(stemTrack.kind === 'percussion') copy.resonate = false;
 if(dry) copy.room = 0;
 return copy;
}

function fallbackEncodeWav(buffer){
 const n = buffer.length;
 const data = new ArrayBuffer(44 + 4 * n);
 const d = new DataView(data);
 const left = buffer.getChannelData(0);
 const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
 const str = (i, s) => { for(let k = 0; k < s.length; k++) d.setUint8(i + k, s.charCodeAt(k)); };
 str(0, 'RIFF'); d.setUint32(4, 36 + 4 * n, true); str(8, 'WAVEfmt ');
 d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 2, true);
 d.setUint32(24, buffer.sampleRate, true); d.setUint32(28, buffer.sampleRate * 4, true);
 d.setUint16(32, 4, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, n * 4, true);
 let peak = 0.001;
 for(let i = 0; i < n; i++){
  peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
 }
 const scale = 32767 * Math.min(2, 0.95 / peak);
 for(let i = 0; i < n; i++){
  d.setInt16(44 + i * 4, Math.round(scale * left[i]), true);
  d.setInt16(46 + i * 4, Math.round(scale * right[i]), true);
 }
 return new Blob([data], { type: 'audio/wav' });
}

async function renderWavAbortable(p, opts = {}){
 const { signal, onProgress } = opts;
 if(signal?.aborted) throw makeAbortError();

 if(typeof timing !== 'function' || typeof bus !== 'function' || typeof eventAudio !== 'function' || typeof voice !== 'function'){
  throw new Error('音频渲染引擎未就绪');
 }
 if(typeof OfflineAudioContext === 'undefined'){
  throw new Error('当前浏览器不支持 OfflineAudioContext 音频导出');
 }

 const clock = timing(p);
 const notes = typeof arrangeAll === 'function'
  ? arrangeAll(p, clock, 0)
  : (typeof performanceNotes === 'function' ? performanceNotes(p, clock, 0) : []);
 if(!notes.length) throw new Error('该轨道没有可渲染的音符或敲击。');
 if(clock.time > 600) throw new Error('单次导出上限为 10 分钟，请使用选区分段导出。');

 const ctx = new OfflineAudioContext(2, Math.ceil((clock.time + 1.55) * 48000), 48000);
 const b = bus(ctx, p);
 if(typeof phraseGain === 'function') phraseGain(p, clock, b, 0.02, 0);

 let index = 0;
 async function schedule(until){
  if(signal?.aborted) throw makeAbortError();
  const startIdx = index;
  while(index < notes.length && notes[index].at < until) index++;
  const chunk = notes.slice(startIdx, index);
  const buffers = await Promise.all(chunk.map(eventAudio));
  if(signal?.aborted) throw makeAbortError();
  chunk.forEach((e, j) => voice(ctx, b, e, buffers[j], 0.02));
  if(typeof onProgress === 'function'){
   onProgress(uClamp(index / Math.max(1, notes.length), 0, 0.96));
  }
 }

 const batch = 4;
 await schedule(batch + 0.05);
 if(signal?.aborted) throw makeAbortError();

 let pending = clock.time > batch ? ctx.suspend(batch) : null;
 const resultPromise = ctx.startRendering();

 for(let t = batch; t < clock.time; t += batch){
  await pending;
  if(signal?.aborted) throw makeAbortError();
  await schedule(t + batch + 0.05);
  if(signal?.aborted) throw makeAbortError();
  if(t + batch < clock.time) pending = ctx.suspend(t + batch);
  await ctx.resume();
 }

 const rendered = await resultPromise;
 if(signal?.aborted) throw makeAbortError();
 if(typeof onProgress === 'function') onProgress(1);
 return typeof wav === 'function' ? wav(rendered) : fallbackEncodeWav(rendered);
}

let _activeStemsClose = null;

function exportStemsDialog(rawHost, opts = {}){
 if(typeof document === 'undefined') return null;
 if(_activeStemsClose){ _activeStemsClose(); _activeStemsClose = null; }
 ensureStyles();

 const host = normalizeHost(rawHost);
 const baseProject = host.getProject();
 if(!baseProject){
  host.notify('当前没有可导出的曲谱工程');
  return null;
 }
 if(typeof syncActiveTrack === 'function' && Array.isArray(baseProject.tracks)){
  syncActiveTrack(baseProject);
 }

 const en = isEn();
 const reg = host.getRegion();
 const audibleTracks = getAudibleTracks(baseProject);
 const defaultMode = ['mix', 'stems', 'dry-stems'].includes(opts.defaultMode) ? opts.defaultMode : 'stems';
 const singleHasBody = audibleTracks.length === 1 && audibleTracks[0].track.kind !== 'percussion' &&
  audibleTracks[0].track.withBody && audibleTracks[0].track.bars?.some(b => b.hits?.length);

 let abortCtrl = null;
 let exporting = false;
 const desktopBridge = global.GenmuDesktop;
 const hasDesktopDirPicker = Boolean(desktopBridge?.isDesktop && typeof desktopBridge.pickExportDir === 'function' && typeof desktopBridge.writeExportFileInDir === 'function');
 const hasRawWebDirPicker = !hasDesktopDirPicker && typeof global.showDirectoryPicker === 'function';
 const hasWebDirPicker = hasRawWebDirPicker && (
  !/\[native code\]/.test(Function.prototype.toString.call(global.showDirectoryPicker))
  || (global.isSecureContext && /^https?:$/i.test(global.location?.protocol || ''))
 );
 const hasDirPicker = hasDesktopDirPicker || hasWebDirPicker;
 let targetDirPath = '';
 let targetDirHandle = null;
 let lastExportedDir = '';

 const backdrop = document.createElement('div');
 backdrop.className = 'ck-backdrop center';
 backdrop.id = 'ckStemsBackdrop';
 backdrop.innerHTML = `
  <div class="ck-modal ck-sm" role="dialog" aria-modal="true" aria-label="${en ? 'Export 48 kHz WAV' : '导出 48 kHz WAV'}">
   <div class="ck-m-head">
    <div>
     <h2>${en ? 'Export 48 kHz WAV' : '导出 48 kHz WAV'}</h2>
     <small>${uEsc(baseProject.title || (en ? 'Untitled Score' : '未命名曲谱'))} · ${en ? `${baseProject.bars?.length || 0} bars · ${audibleTracks.length} audible track(s)` : `${baseProject.bars?.length || 0} 小节 · ${audibleTracks.length} 条发声轨`}</small>
    </div>
    <button type="button" class="ck-m-close" id="ckStemsClose" aria-label="${en ? 'Close' : '关闭'}">×</button>
   </div>
   <div class="ck-m-body">
    <div class="ck-mode-list" id="ckStemsModes">
     <label class="ck-mode-opt">
      <input type="radio" name="ckExportMode" value="mix" ${defaultMode === 'mix' ? 'checked' : ''}/>
      <div>
       <strong>${en ? 'Full Mix (Stereo)' : '全曲混音'}</strong>
       <small>${en ? 'Render all audible tracks into one stereo WAV using current Volume, Pan, Solo, and Mute.' : '按当前音量、声像与 Solo / Mute 设置合并导出单个立体声 WAV 文件。'}</small>
      </div>
     </label>
     <label class="ck-mode-opt">
      <input type="radio" name="ckExportMode" value="stems" ${defaultMode === 'stems' ? 'checked' : ''}/>
      <div>
       <strong>${en ? 'Track Stems (WAV per Track)' : '按轨道分轨导出'}</strong>
       <small>${en
        ? `Export each audible track as a separate WAV (e.g. "${uEsc(baseProject.title || 'Score')} - ${uEsc(audibleTracks[0]?.track?.name || 'Acoustic Guitar')}.wav") with tone and room IR preserved.`
        : `每条发声轨单独输出 WAV（如「${uEsc(baseProject.title || '曲名')} - ${uEsc(audibleTracks[0]?.track?.name || '原声吉他')}.wav」），保留各轨音色与木房混响。`}</small>
      </div>
     </label>
     <label class="ck-mode-opt">
      <input type="radio" name="ckExportMode" value="dry-stems" ${defaultMode === 'dry-stems' ? 'checked' : ''}/>
      <div>
       <strong>${en ? 'Dry Stems (Room = 0)' : '干声分轨（room = 0）'}</strong>
       <small>${en ? 'Disable room reverb and render dry stems ready for DAW mixing and mastering.' : '关闭木房混响输出各轨干声，便于导入 DAW 单独处理混响与母带。'}</small>
      </div>
     </label>
    </div>

    ${reg ? `<label style="display:inline-flex;align-items:center;gap:7px;font-size:12.5px;cursor:pointer">
     <input type="checkbox" id="ckStemsRegionOnly"/> ${en ? `Export current selection only (Bars ${reg.lo + 1}–${reg.hi})` : `仅导出当前选区（第 ${reg.lo + 1}–${reg.hi} 小节）`}
    </label>` : ''}

    ${singleHasBody ? `<label style="display:inline-flex;align-items:center;gap:7px;font-size:12.5px;cursor:pointer">
     <input type="checkbox" id="ckStemsSplitBody"/> ${en ? 'Split single-track Guitar and Body Percussion into two separate WAV stems' : '分轨模式时将单轨内的「钢弦吉他」与「琴箱打击」拆为两个独立 WAV'}
    </label>` : ''}

    ${hasDirPicker ? `<div id="ckStemsDirBar" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px;border-radius:10px;border:1px solid var(--ui-border-subtle,#2b333d);background:var(--ui-surface-inset,rgba(255,255,255,.03))">
     <div style="min-width:0;flex:1">
      <div style="font-size:11.5px;color:var(--ui-text-secondary,#98a3ad);margin-bottom:2px">${en ? 'Export Folder' : '导出目录'}</div>
      <div id="ckStemsDirLabel" style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${en ? (hasDesktopDirPicker ? 'Ask when exporting (or choose folder now)' : 'Browser Downloads (click to choose folder)') : (hasDesktopDirPicker ? '导出时选择位置（也可先指定目录）' : '默认浏览器下载目录（可指定导出文件夹）')}</div>
     </div>
     <button type="button" class="box" id="ckStemsPickDir" style="flex:none;height:30px;padding:0 11px;font-size:12px">${en ? 'Choose Folder…' : '选择目录…'}</button>
    </div>` : ''}

    <div>
     <div class="ck-sec-title"><span>${en ? `Audible Tracks to Export (${audibleTracks.length})` : `将导出的发声轨道 (${audibleTracks.length})`}</span></div>
     <div class="ck-track-chips">
      ${audibleTracks.length ? audibleTracks.map(({ track }) => `<span class="ck-chip"><i class="ck-chip-dot" style="background:${/^#[0-9a-fA-F]{3,8}$/.test(String(track.color || '').trim()) ? uEsc(String(track.color).trim()) : '#d97706'}"></i>${uEsc(track.name || (en ? 'Acoustic Guitar' : '原声吉他'))}</span>`).join('') : `<small style="color:var(--ui-danger,#f87171)">${en ? 'All tracks are muted. Unmute a track or enable Solo first.' : '所有轨道均已静音，请先取消静音或开启 Solo。'}</small>`}
     </div>
    </div>

    <div class="ck-prog-box" id="ckStemsProgBox" hidden>
     <div class="ck-prog-meta">
      <span id="ckStemsProgLabel">${en ? 'Preparing render…' : '准备渲染…'}</span>
      <span id="ckStemsProgPct">0%</span>
     </div>
     <div class="ck-prog-track"><div class="ck-prog-fill" id="ckStemsProgFill"></div></div>
    </div>
   </div>
   <div class="ck-m-foot">
    <button type="button" class="box" id="ckOpenExportDir" hidden>${en ? 'Open Folder' : '打开导出目录'}</button>
    <span style="flex:1"></span>
    <button type="button" class="box" id="ckStemsCancel">${en ? 'Close' : '关闭'}</button>
    <button type="button" class="primary" id="ckStemsStart" ${audibleTracks.length ? '' : 'disabled'}>${en ? 'Start Export' : '开始导出'}</button>
   </div>
  </div>
 `;
 document.body.append(backdrop);

 const startBtn = backdrop.querySelector('#ckStemsStart');
 const cancelBtn = backdrop.querySelector('#ckStemsCancel');
 const closeBtn = backdrop.querySelector('#ckStemsClose');
 const progBox = backdrop.querySelector('#ckStemsProgBox');
 const progLabel = backdrop.querySelector('#ckStemsProgLabel');
 const progPct = backdrop.querySelector('#ckStemsProgPct');
 const progFill = backdrop.querySelector('#ckStemsProgFill');
 const regionChk = backdrop.querySelector('#ckStemsRegionOnly');
 const splitBodyChk = backdrop.querySelector('#ckStemsSplitBody');
 const pickDirBtn = backdrop.querySelector('#ckStemsPickDir');
 const dirLabelEl = backdrop.querySelector('#ckStemsDirLabel');
 const openDirBtn = backdrop.querySelector('#ckOpenExportDir');

 function syncDirLabel(){
  if(!dirLabelEl) return;
  if(targetDirPath){
   dirLabelEl.textContent = targetDirPath;
   dirLabelEl.title = targetDirPath;
  }else if(targetDirHandle){
   dirLabelEl.textContent = (en ? 'Folder: ' : '已选文件夹：') + (targetDirHandle.name || '');
   dirLabelEl.title = targetDirHandle.name || '';
  }
 }

 async function pickTargetDirectory(){
  if(hasDesktopDirPicker){
   const picked = await desktopBridge.pickExportDir(targetDirPath || null);
   if(picked){
    targetDirPath = String(picked);
    syncDirLabel();
    return true;
   }
   return false;
  }
  if(hasWebDirPicker){
   try{
    const handle = await global.showDirectoryPicker({ mode: 'readwrite' });
    if(handle){
     targetDirHandle = handle;
     syncDirLabel();
     return true;
    }
   }catch(err){
    if(err?.name !== 'AbortError'){
     host.notify((en ? 'Failed to select folder: ' : '选择导出目录失败：') + (err?.message || ''));
    }
   }
  }
  return false;
 }

 if(pickDirBtn){
  pickDirBtn.addEventListener('click', () => { if(!exporting) pickTargetDirectory(); });
 }
 if(openDirBtn){
  openDirBtn.addEventListener('click', () => {
   if(lastExportedDir && desktopBridge?.openExportDir) desktopBridge.openExportDir(lastExportedDir);
  });
 }

 function setProgress(frac, label){
  const pct = Math.round(uClamp(frac, 0, 1) * 100);
  progBox.hidden = false;
  progFill.style.width = pct + '%';
  progPct.textContent = pct + '%';
  if(label) progLabel.textContent = label;
 }

 function setExportingUI(active){
  exporting = active;
  startBtn.disabled = active || !audibleTracks.length;
  startBtn.textContent = active ? (en ? 'Rendering…' : '渲染中…') : (en ? 'Start Export' : '开始导出');
  cancelBtn.textContent = active ? (en ? 'Cancel Export' : '取消导出') : (en ? 'Close' : '关闭');
  if(pickDirBtn) pickDirBtn.disabled = active;
  backdrop.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach(el => { el.disabled = active; });
 }

 function buildTargetProject(){
  if(regionChk?.checked && reg){
   if(typeof sliceProject === 'function') return sliceProject(baseProject, reg.lo, reg.hi);
   const sliced = uClone(baseProject);
   sliced.bars = sliced.bars.slice(reg.lo, reg.hi);
   if(Array.isArray(sliced.tracks)){
    for(const t of sliced.tracks) t.bars = t.bars.slice(reg.lo, reg.hi);
   }
   return sliced;
  }
  return uClone(baseProject);
 }

 async function runExport(){
  if(exporting) return;
  const mode = backdrop.querySelector('input[name="ckExportMode"]:checked')?.value || 'stems';
  const workProj = buildTargetProject();
  const titleBase = safeFilename(workProj.title || '未命名曲谱') + (regionChk?.checked && reg ? `_${reg.lo + 1}-${reg.hi}` : '');

  abortCtrl = new AbortController();
  const { signal } = abortCtrl;
  setExportingUI(true);
  setProgress(0, '初始化 48 kHz 音频引擎…');

  try{
   host.ensureAudioContext();

   const jobs = [];
   if(mode === 'mix'){
    jobs.push({
     label: '全曲立体声混音',
     fileName: `${titleBase}.wav`,
     proj: workProj,
    });
   }else{
    const dry = mode === 'dry-stems';
    const dryTag = dry ? ' (干声)' : '';
    const tracks = getAudibleTracks(workProj);

    if(splitBodyChk?.checked && tracks.length === 1 && tracks[0].track.kind !== 'percussion' && tracks[0].track.withBody){
     const tr = tracks[0].track;
     const gProj = buildStemProject(workProj, { ...tr, withBody: false }, dry);
     const pTrack = {
      ...uClone(tr),
      kind: 'percussion',
      withBody: true,
      bars: tr.bars.map(b => ({ ...uClone(b), cols: {} })),
     };
     const pProj = buildStemProject(workProj, pTrack, dry);
     jobs.push({ label: `${tr.name || '主奏钢弦吉他'}`, fileName: `${titleBase} - ${safeFilename(tr.name || '主奏钢弦吉他')}${dryTag}.wav`, proj: gProj });
     jobs.push({ label: '吉他琴箱打击', fileName: `${titleBase} - 吉他琴箱打击${dryTag}.wav`, proj: pProj });
    }else{
     for(const { index, track } of tracks){
      const trName = track.name || (track.kind === 'percussion' ? '吉他琴箱打击' : `钢弦吉他 ${index + 1}`);
      jobs.push({
       label: trName,
       fileName: `${titleBase} - ${safeFilename(trName)}${dryTag}.wav`,
       proj: buildStemProject(workProj, track, dry),
      });
     }
    }
   }

   if(hasDesktopDirPicker && jobs.length > 1 && !targetDirPath){
    setProgress(0, en ? 'Choose export folder…' : '请选择导出目录…');
    const picked = await pickTargetDirectory();
    if(!picked) throw makeAbortError();
   }

   const completed = [];
   for(let j = 0; j < jobs.length; j++){
    if(signal.aborted) throw makeAbortError();
    const job = jobs[j];
    const baseFrac = j / jobs.length;
    const span = 1 / jobs.length;
    setProgress(baseFrac, `正在渲染第 ${j + 1} / ${jobs.length} 轨：${job.label}…`);

    let blob;
    try{
     blob = await renderWavAbortable(job.proj, {
      signal,
      onProgress: f => setProgress(baseFrac + f * span, `正在渲染第 ${j + 1} / ${jobs.length} 轨：${job.label}（${Math.round(f * 100)}%）`),
     });
    }catch(err){
     if(err?.name === 'AbortError') throw err;
     // In multi-track stems mode, skip an empty silent track without killing remaining stems
     if(jobs.length > 1 && /没有可渲染/.test(err?.message || '')) continue;
     throw err;
    }

    if(signal.aborted) throw makeAbortError();
    completed.push({ blob, fileName: job.fileName });
   }

   if(!completed.length) throw new Error('所有轨道均为空，没有生成 WAV 文件。');

   if(hasDesktopDirPicker && targetDirPath){
    for(let i = 0; i < completed.length; i++){
     if(signal.aborted) throw makeAbortError();
     const wr = await desktopBridge.writeExportFileInDir(targetDirPath, completed[i].fileName, completed[i].blob);
     if(!wr?.saved) throw new Error((en ? 'Failed to write file: ' : '写入文件失败：') + completed[i].fileName);
    }
    lastExportedDir = targetDirPath;
    if(openDirBtn) openDirBtn.hidden = false;
    setProgress(1, en ? `Saved ${completed.length} WAV file(s) to ${targetDirPath}` : `已保存 ${completed.length} 个 48 kHz WAV 到 ${targetDirPath}`);
    host.notify(en ? `Exported ${completed.length} WAV file(s) to ${targetDirPath}` : `已导出 ${completed.length} 个 WAV 到 ${targetDirPath}`);
   }else if(targetDirHandle){
    for(let i = 0; i < completed.length; i++){
     if(signal.aborted) throw makeAbortError();
     const fh = await targetDirHandle.getFileHandle(completed[i].fileName, { create: true });
     await serializeHandleWrite(fh, async () => {
      const wr = await fh.createWritable();
      try{
       await wr.write(completed[i].blob);
       await wr.close();
      }catch(writeErr){
       if(typeof wr?.abort === 'function'){
        try{ await wr.abort(); }catch{}
       }
       throw writeErr;
      }
     });
    }
    setProgress(1, en ? `Saved ${completed.length} WAV file(s) to folder "${targetDirHandle.name}"` : `已保存 ${completed.length} 个 48 kHz WAV 到目录「${targetDirHandle.name}」`);
    host.notify(en ? `Exported ${completed.length} WAV file(s) to "${targetDirHandle.name}"` : `已导出 ${completed.length} 个 WAV 到「${targetDirHandle.name}」`);
   }else if(completed.length === 1 && typeof global.saveExportFile === 'function'){
    const res = await global.saveExportFile(completed[0].blob, completed[0].fileName, { filterName: en ? '48 kHz Stereo WAV' : '48 kHz 立体声 WAV', extensions: ['wav'], mime: 'audio/wav' });
    if(res?.cancelled) throw makeAbortError();
    if(res?.path && hasDesktopDirPicker){
     const slash = Math.max(res.path.lastIndexOf('\\'), res.path.lastIndexOf('/'));
     if(slash > 0){ lastExportedDir = res.path.slice(0, slash); if(openDirBtn) openDirBtn.hidden = false; }
    }
    setProgress(1, res?.path ? (en ? `Saved to ${res.path}` : `已保存到 ${res.path}`) : `已完成导出 ${completed[0].fileName}`);
    host.notify(res?.path ? `已导出到 ${res.path}` : `已导出 ${completed[0].fileName}`);
   }else{
    // Trigger staggered browser downloads so Chrome/Edge won't throttle multi-file downloads
    for(let i = 0; i < completed.length; i++){
     if(signal.aborted) throw makeAbortError();
     host.saveFile(completed[i].blob, completed[i].fileName);
     if(i + 1 < completed.length){
      await new Promise(r => setTimeout(r, 180));
     }
    }
    setProgress(1, `已完成导出 ${completed.length} 个 48 kHz WAV 文件`);
    host.notify(completed.length === 1 ? `已导出 ${completed[0].fileName}` : `已导出 ${completed.length} 轨 48 kHz 分轨 WAV`);
   }
  }catch(err){
   if(err?.name === 'AbortError'){
    setProgress(0, '已取消导出');
    host.notify('已取消 WAV 导出');
   }else{
    setProgress(0, '导出失败：' + (err?.message || '未知错误'));
    host.notify('导出失败：' + (err?.message || '未知错误'));
   }
  }finally{
   abortCtrl = null;
   setExportingUI(false);
  }
 }

 function close(){
  if(exporting && abortCtrl){
   abortCtrl.abort();
  }
  document.removeEventListener('keydown', onKey, true);
  backdrop.remove();
  if(_activeStemsClose === close) _activeStemsClose = null;
 }
 function onKey(e){
  if(e.key === 'Escape'){
   e.preventDefault(); e.stopPropagation();
   if(exporting && abortCtrl) abortCtrl.abort();
   else close();
  }
 }

 startBtn.addEventListener('click', runExport);
 cancelBtn.addEventListener('click', () => {
  if(exporting && abortCtrl) abortCtrl.abort();
  else close();
 });
 closeBtn.addEventListener('click', close);
 backdrop.addEventListener('click', e => {
  if(e.target === backdrop && !exporting) close();
 });
 document.addEventListener('keydown', onKey, true);

 _activeStemsClose = close;
 return { close, cancel(){ abortCtrl?.abort(); } };
}

// ============================================================================
// Public Export (`window.CommandKit`)
// ============================================================================
const CommandKit = {
 setHost(host){ _defaultHost = host; },
 openPalette,
 bindShortcut,
 registerCommand(cmd){
  if(cmd && cmd.id && cmd.label && typeof cmd.run === 'function'){
   _customCommands.push(cmd);
  }
 },
 fuzzyMatch,
 autoDraft,
 saveProjectInPlace,
 serializeTabSave,
 serializeHandleWrite,
 setTabFileHandle,
 getTabFileHandle,
 clearTabFileHandle,
 openWelcome,
 shouldShowWelcomeOnStartup,
 exportStemsDialog,
 buildStemProject,
 renderWavAbortable,
 getAudibleTracks,
};

global.CommandKit = CommandKit;
if(typeof module !== 'undefined' && module.exports) module.exports = CommandKit;
})(typeof window !== 'undefined' ? window : globalThis);
