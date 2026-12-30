;(function () {
  'use strict';

  // ==========================================================================
  // Genmu 2.28 Phase 2 — Unified Studio Coordinator (`apps/web/workspace-v2.js`)
  // Wires together:
  //   - Dual-Axis Theme System (UI Dark/Light/System × Paper White/Warm/Dark)
  //   - Unified White-Paper WYSIWYG Score Stage (window.ScoreCanvas)
  //   - Left Fingerstyle Technique Palette & GP8 Keyboard Flow (window.GTPEditor)
  //   - Bottom Multi-Track Mixer Dock & Track Inspector (genmu2 pure-guitar)
  //   - Metronome, Count-in, % Speed & Loop Speed Trainer (window.PracticeKit)
  //   - Guitar Tuner, Audio Sync, Creator Studio & Stand Lock (window.StudioTools)
  //   - Ctrl+K Command Palette, Auto-Draft Recovery, FSA In-Place Save & Stems
  //   - MusicXML 4.0, Standard MIDI, Multi-Track GP Import, & Tauri Desktop Bridge
  // ==========================================================================

  const UI_MODE_KEY = 'genmu_ui_mode_v1';
  const LAYOUT_KEY = 'genmu_layout_v1';
  const STARTUP_MODE_KEY = 'genmu_startup_mode_v1';
  const DRAWER_TABS = ['overview', 'mixer', 'fretboard', 'audiosync'];
  const MAX_ZIP_ENTRIES = 64;
  const MAX_ZIP_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
  const MAX_ALPHATAB_DECODE_BYTES = 16_000_000;

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }
  window.escapeHtml = escapeHtml;

  function safeHexColor(c, fallback = '#d97706') {
    return typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.trim()) ? c.trim() : fallback;
  }

  // Pure-JS ZIP Central Directory pre-check against multi-entry ZIP bombs (.gp / .mxl)
  function checkZipSafety(bytes, en) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 4) return;
    // Detect PK-ZIP signatures (local header PK\x03\x04, empty archive PK\x05\x06, spanned PK\x07\x08)
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);
    if (!isZip) return;
    if (bytes.length < 22) {
      throw new Error(en ? 'Invalid or truncated ZIP score archive.' : '压缩曲谱文件不完整或已损坏。');
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const minSearch = Math.max(0, bytes.length - 65557);
    let eocdPos = -1;
    for (let pos = bytes.length - 22; pos >= minSearch; pos--) {
      if (dv.getUint32(pos, true) === 0x06054b50) {
        const commentLen = dv.getUint16(pos + 20, true);
        if (pos + 22 + commentLen === bytes.length) {
          eocdPos = pos;
          break;
        }
      }
    }
    if (eocdPos < 0) {
      throw new Error(en ? 'Invalid ZIP archive (missing End of Central Directory).' : '无效的 ZIP 压缩曲谱（缺少目录尾记录）。');
    }
    const totalEntries = dv.getUint16(eocdPos + 10, true);
    const cdSize = dv.getUint32(eocdPos + 12, true);
    const cdOffset = dv.getUint32(eocdPos + 16, true);
    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      throw new Error(en ? 'ZIP64 archives are not supported for safety reasons.' : '出于安全限制，不支持超大 ZIP64 曲谱归档。');
    }
    if (totalEntries > MAX_ZIP_ENTRIES) {
      throw new Error(en
        ? `ZIP archive contains too many entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`
        : `压缩曲谱包含过多文件条目（${totalEntries} > ${MAX_ZIP_ENTRIES}），已拦截。`);
    }
    if (cdOffset + cdSize > bytes.length) {
      throw new Error(en ? 'Corrupted ZIP Central Directory bounds.' : '压缩曲谱中央目录越界或已损坏。');
    }
    let off = cdOffset;
    const cdEnd = cdOffset + cdSize;
    let totalUncompressed = 0;
    for (let idx = 0; idx < totalEntries; idx++) {
      if (off + 46 > cdEnd || dv.getUint32(off, true) !== 0x02014b50) {
        throw new Error(en ? 'Malformed ZIP Central Directory entry.' : '压缩曲谱目录项格式异常。');
      }
      const uncompSize = dv.getUint32(off + 24, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      if (uncompSize === 0xffffffff) {
        throw new Error(en ? 'ZIP64 entry size exceeds safety limit.' : '压缩曲谱条目解压体积超限，已拦截。');
      }
      totalUncompressed += uncompSize;
      if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
        throw new Error(en
          ? 'ZIP uncompressed size exceeds the 32 MB safety limit.'
          : '压缩曲谱总解压体积超过 32 MB 安全限制，已拦截。');
      }
      off += 46 + nameLen + extraLen + commentLen;
    }
  }
  let uiThemeMode = 'dark'; // 'dark' | 'light' | 'system'
  let selection = null;
  let scoreMounted = false;
  let audioSyncVisible = false;
  let hasOpenedScoreInSession = false;
  let homeRowsCache = [];
  let layoutState = {
    leftOpen: true,
    rightOpen: typeof window !== 'undefined' ? window.innerWidth >= 1200 : true,
    drawerTab: null,
    lastDrawerTab: 'overview'
  };

  const SOUND_PRESETS = {
    balanced: {
      label: '原木均衡',
      values: { tone: 62, room: 37, buzz: 36, hitVolume: 74, melody: 55, human: 60 }
    },
    starlight: {
      label: '清透明亮',
      values: { tone: 72, room: 48, buzz: 18, hitVolume: 68, melody: 62, human: 54 }
    },
    warm: {
      label: '温暖指弹',
      values: { tone: 50, room: 42, buzz: 28, hitVolume: 78, melody: 58, human: 66 }
    },
    dry: {
      label: '干声监听',
      values: { tone: 60, room: 0, buzz: 32, hitVolume: 74, melody: 50, human: 55 }
    }
  };

  function resolveUiTheme(mode) {
    if (mode === 'system') {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    return mode === 'light' ? 'light' : 'dark';
  }

  function applyUiMode(mode, persist = true) {
    uiThemeMode = ['dark', 'light', 'system'].includes(mode) ? mode : 'dark';
    if (persist) {
      try { localStorage.setItem(UI_MODE_KEY, uiThemeMode); } catch (_) {}
    }
    const resolved = resolveUiTheme(uiThemeMode);
    if (window.ScoreCanvas) {
      const cur = ScoreCanvas.getTheme();
      ScoreCanvas.setTheme({ ui: resolved, paper: cur.paper });
    } else {
      document.documentElement.dataset.uiTheme = resolved;
    }
    const btn = $('uiThemeBtn');
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (btn) {
      const lbl = uiThemeMode === 'dark' ? '界面主题：暗' : uiThemeMode === 'light' ? '界面主题：亮' : '界面主题：自动';
      const txt = window.GenmuI18n?.t ? GenmuI18n.t(lbl) : lbl;
      const span = btn.querySelector('span');
      if (span) span.textContent = txt;
      else btn.textContent = txt;
      btn.title = en ? 'Switch UI theme (Dark / Light / Auto)' : '切换界面明暗主题（暗 / 亮 / 自动）';
    }
    const meterCanvas = $('meterOut');
    if (meterCanvas && (typeof running !== 'boolean' || !running)) {
      const mctx = meterCanvas.getContext('2d');
      if (mctx) mctx.clearRect(0, 0, meterCanvas.width, meterCanvas.height);
    }
    if (typeof paintOverview === 'function') paintOverview();
  }

  function applyPaperTheme(paper) {
    const valid = ['white', 'warm', 'dark'].includes(paper) ? paper : 'white';
    if (window.ScoreCanvas) {
      const cur = ScoreCanvas.getTheme();
      ScoreCanvas.setTheme({ ui: cur.ui, paper: valid });
    } else {
      document.documentElement.dataset.paperTheme = valid;
    }
    const sel = $('paperThemeSelect');
    if (sel) sel.value = valid;
  }

  function closeOpenMenus() {
    document.querySelectorAll('details.menu[open]').forEach(d => { d.open = false; });
  }

  // ---- Pro Desktop Layout & Unified Collapsible Bottom Drawer Controller ----
  function loadLayoutPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        if (typeof raw.leftOpen === 'boolean') layoutState.leftOpen = raw.leftOpen;
        if (typeof raw.rightOpen === 'boolean') layoutState.rightOpen = raw.rightOpen;
        if (DRAWER_TABS.includes(raw.lastDrawerTab)) layoutState.lastDrawerTab = raw.lastDrawerTab;
      }
    } catch (_) {}
    layoutState.drawerTab = null; // Always start collapsed on boot for canvas-first workspace
  }

  function saveLayoutPrefs() {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify({
        leftOpen: layoutState.leftOpen,
        rightOpen: layoutState.rightOpen,
        lastDrawerTab: layoutState.lastDrawerTab
      }));
    } catch (_) {}
  }

  function syncLayoutDOM(triggerResize = false) {
    const pal = $('gtpPalette');
    const insp = $('rightInspector') || document.querySelector('aside.panel');
    const drawer = $('bottomDrawer');
    const activeTab = layoutState.drawerTab;
    const isDrawerOpen = DRAWER_TABS.includes(activeTab);

    if (pal) pal.hidden = !layoutState.leftOpen;
    if (insp) insp.hidden = !layoutState.rightOpen;
    document.body.classList.toggle('hideLeftPal', !layoutState.leftOpen);
    document.body.classList.toggle('hideRightInsp', !layoutState.rightOpen);
    document.body.classList.toggle('drawerOpen', isDrawerOpen);

    const btnL = $('toggleLeftPal');
    if (btnL) {
      btnL.setAttribute('aria-pressed', String(layoutState.leftOpen));
      btnL.classList.toggle('on', layoutState.leftOpen);
    }
    const btnR = $('toggleRightInsp');
    if (btnR) {
      btnR.setAttribute('aria-pressed', String(layoutState.rightOpen));
      btnR.classList.toggle('on', layoutState.rightOpen);
    }
    const btnB = $('toggleBottomDrawer');
    if (btnB) {
      btnB.setAttribute('aria-pressed', String(isDrawerOpen));
      btnB.classList.toggle('on', isDrawerOpen);
    }

    if (drawer) {
      drawer.hidden = !isDrawerOpen;
      drawer.dataset.activeTab = activeTab || '';
      drawer.querySelectorAll('.drawerPane').forEach(pane => {
        pane.hidden = !isDrawerOpen || pane.dataset.drawerPane !== activeTab;
      });
      drawer.querySelectorAll('.drawerTabBtn[data-drawer-head-tab]').forEach(btn => {
        const active = isDrawerOpen && btn.dataset.drawerHeadTab === activeTab;
        btn.setAttribute('aria-selected', String(active));
        btn.classList.toggle('on', active);
      });
    }

    document.querySelectorAll('#statusBar [data-drawer-tab]').forEach(btn => {
      const active = isDrawerOpen && btn.dataset.drawerTab === activeTab;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('on', active);
    });

    const boardEl = document.querySelector('.board');
    if (boardEl) {
      boardEl.classList.remove('folded');
      $('foldBoard')?.setAttribute('aria-expanded', String(activeTab === 'fretboard'));
    }

    audioSyncVisible = activeTab === 'audiosync';
    const syncDock = $('audioSyncDock');
    if (syncDock) {
      syncDock.hidden = !audioSyncVisible;
      if (audioSyncVisible && !syncDock.dataset.mounted && window.StudioTools?.audioSync) {
        StudioTools.audioSync.mountBar(syncDock, host);
        syncDock.dataset.mounted = '1';
      }
    }
    if ($('toggleAudioSync')) {
      $('toggleAudioSync').classList.toggle('on', audioSyncVisible);
      $('toggleAudioSync').setAttribute('aria-pressed', String(audioSyncVisible));
    }

    if (isDrawerOpen) {
      if (activeTab === 'overview') {
        requestAnimationFrame(() => {
          if (typeof paintOverview === 'function') paintOverview();
          if (typeof clock === 'function' && (typeof running !== 'boolean' || !running)) clock(nowAt());
        });
      } else if (activeTab === 'mixer') {
        renderMixerDock();
      } else if (activeTab === 'fretboard') {
        requestAnimationFrame(() => {
          if (typeof paintNeck === 'function') paintNeck();
        });
      }
    }

    if (triggerResize) {
      requestAnimationFrame(() => {
        if (scoreMounted && window.ScoreCanvas) redrawV2();
      });
    }
  }

  const GenmuLayout = {
    toggleLeft(force) {
      const next = typeof force === 'boolean' ? force : !layoutState.leftOpen;
      layoutState.leftOpen = next;
      saveLayoutPrefs();
      syncLayoutDOM(true);
      return next;
    },
    toggleRight(force) {
      const next = typeof force === 'boolean' ? force : !layoutState.rightOpen;
      layoutState.rightOpen = next;
      saveLayoutPrefs();
      syncLayoutDOM(true);
      return next;
    },
    openDrawer(tab, opts) {
      const target = DRAWER_TABS.includes(tab) ? tab : (layoutState.lastDrawerTab || 'overview');
      if (!opts?.forceOpen && layoutState.drawerTab === target) {
        return GenmuLayout.closeDrawer();
      }
      layoutState.drawerTab = target;
      layoutState.lastDrawerTab = target;
      saveLayoutPrefs();
      syncLayoutDOM(false);
      return target;
    },
    closeDrawer() {
      layoutState.drawerTab = null;
      syncLayoutDOM(false);
      return null;
    },
    toggleDrawer(force) {
      if (typeof force === 'boolean') {
        return force ? GenmuLayout.openDrawer(layoutState.lastDrawerTab || 'overview', { forceOpen: true }) : GenmuLayout.closeDrawer();
      }
      if (layoutState.drawerTab) return GenmuLayout.closeDrawer();
      return GenmuLayout.openDrawer(layoutState.lastDrawerTab || 'overview', { forceOpen: true });
    },
    getState() {
      return {
        leftOpen: layoutState.leftOpen,
        rightOpen: layoutState.rightOpen,
        drawerTab: layoutState.drawerTab,
        lastDrawerTab: layoutState.lastDrawerTab
      };
    }
  };
  window.GenmuLayout = GenmuLayout;

  // ---- Unified Host Adapter shared by GTPEditor, StudioTools, CommandKit ----
  const host = {
    getProject: () => project,
    getTiming: () => tm,
    getPos: () => pos,
    getStep: () => step,
    setStep: v => {
      step = clamp(Math.round(v), 60, 3840);
      const stEl = $('step');
      if (stEl && [...stEl.options].some(o => +o.value === step)) stEl.value = step;
      if (typeof drawGrid === 'function') drawGrid();
      else if (typeof refresh === 'function') refresh();
    },
    getSelection: () => selection,
    setSelection: sel => {
      selection = sel;
      if (scoreMounted && window.ScoreCanvas) ScoreCanvas.updateCursor(pos, selection);
    },
    getRegion: () => region,
    setRegion: r => setRegion(r),
    change: (fn, editBeat = true) => {
      change(fn, editBeat);
      if (window.CommandKit?.autoDraft) CommandKit.autoDraft.schedule(project);
    },
    put: f => {
      const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
      if (tr && tr.kind === 'percussion') {
        togglePercussionLane(pos.i, pos.x, pos.s, f === null);
        return;
      }
      if (f != null && typeof isAbsoluteFretMode === 'function' && isAbsoluteFretMode() && typeof putDisplayFret === 'function') {
        putDisplayFret(f);
        return;
      }
      put(f);
    },
    selectCell: (i, x, s) => {
      selectCell(i, x, s);
      if (scoreMounted && window.ScoreCanvas) ScoreCanvas.updateCursor(pos, selection);
    },
    move: (dx, ds) => {
      selection = null;
      move(dx, ds);
    },
    audition: (c, includeHit) => audition(c, includeHit),
    previewNote: (s, f, src) => previewNote(s, f, src),
    notify: msg => notify(msg),
    dialog: (t, h, ok, act) => dialog(t, h, ok, act),
    redraw: () => redraw(),
    togglePlay: () => toggle(),
    playSelection: () => playRegion(),
    undo: () => $('undo')?.click(),
    redo: () => $('redo')?.click(),
    addBar: () => add(false),
    copyBar: () => add(true),
    deleteBar: () => $('trash')?.click(),
    toggleRest: () => toggleRest(),
    spliceColumn: rm => spliceColumn(rm),
    openHitDialog: () => $('configureHit')?.click(),
    openProject: (p, aliasOrOpts) => {
      if (typeof ensureMultiTrack === 'function') ensureMultiTrack(p);
      const alias = typeof aliasOrOpts === 'string' ? aliasOrOpts : (aliasOrOpts?.alias || '');
      scoreTabs.open(p, alias);
      if (aliasOrOpts && typeof aliasOrOpts === 'object' && aliasOrOpts.markDirty) {
        dirty = true;
        showSaveState();
      }
      hasOpenedScoreInSession = true;
      setHomeView(false);
      if (window.PracticeKit?.recent) PracticeKit.recent.save(p).catch(() => {});
    },
    openFilePicker: () => $('open')?.click(),
    importFile: file => window.importScoreFile?.(file),
    saveInPlace: () => saveScoreSmart(),
    exportWavMix: () => $('export')?.click(),
    exportStems: () => window.CommandKit?.exportStemsDialog?.(host),
    exportGP: () => doExportGP(),
    exportMusicXML: () => doExportMusicXML(),
    exportMidi: () => doExportMidi(),
    locateProblem: dir => window.locateProblem?.(dir),
    openProblemsDialog: () => window.openProblemsDialog?.(),
    printScore: () => window.ScoreCanvas ? ScoreCanvas.print() : window.print(),
    setUiTheme: m => applyUiMode(m),
    setPaperTheme: p => applyPaperTheme(p),
    setView: patch => setScoreView(patch),
    openTuner: () => window.StudioTools?.openTuner?.(host),
    toggleAudioSync: () => toggleAudioSyncDock(),
    openCreator: () => window.StudioTools?.openCreatorStudio?.(host),
    toggleStandLock: () => window.StudioTools?.standMode?.toggleLock?.(),
    openWelcome: () => setHomeView(true),
    openHome: () => setHomeView(true),
    openShowcase: () => window.setShowcaseView?.(true),
    switchTrack: idx => doSelectTrack(idx),
    addGuitarTrack: () => doAddTrack('guitar'),
    addPercTrack: () => doAddTrack('percussion'),
    openTimeSig: () => window.GTPEditor?.openTimeSigDialog?.(host),
    openTuning: () => window.GTPEditor?.openTuningDialog?.(host),
    openBarCapo: () => window.GTPEditor?.openBarCapoDialog?.(host),
    openSection: () => window.GTPEditor?.openSectionDialog?.(host),
    openChord: () => window.GTPEditor?.openChordDialog?.(host),
    setTempo: bpm => tempo(bpm),
    toggleMetronome: () => toggleMetronomeUI(),
    toggleCountIn: () => toggleCountInUI(),
    openSpeedTrainer: () => openSpeedTrainerDialog(),
    getPlayState: () => ({
      running,
      paused,
      time: running && Number.isFinite(zero) ? Math.max(0, audio.currentTime - zero) : (paused ?? nowAt()),
      speedRatio: (project.bpm || 86) / (project.base || project.bpm || 86)
    }),
    getAudioContext: () => { context(); return { audio, preview }; },
    markSaved: () => {
      savedScore = JSON.stringify(project);
      dirty = false;
      showSaveState();
      if (window.CommandKit?.autoDraft) CommandKit.autoDraft.clear().catch(() => {});
      if (window.PracticeKit?.recent) PracticeKit.recent.save(project).catch(() => {});
    },
    getTabId: () => project.title + ':' + (project.tracks?.length || 1)
  };
  window.__gtpHost = host;

  // ---- Percussion Track Click Editing (4-lane pure acoustic guitar body percussion) ----
  const PERC_LANE_TYPES = ['tap', 'slap', 'body', 'pm'];
  function togglePercussionLane(barIdx, x, laneIdx, eraseOnly = false) {
    const lane = clamp(laneIdx, 0, 3);
    const type = PERC_LANE_TYPES[lane] || 'body';
    change(() => {
      const b = project.bars[barIdx];
      if (!b) return;
      b.hits = b.hits || [];
      const existingIdx = b.hits.findIndex(h => h[0] === x && (h[2] || 'body') === type);
      if (existingIdx >= 0) {
        b.hits.splice(existingIdx, 1);
      } else if (!eraseOnly) {
        const defaultHit = type === 'pm' ? [x, 82, 'pm', 2, 0]
          : type === 'slap' ? [x, 78, 'slap', 3, 1]
          : type === 'tap' ? [x, 68, 'tap', 3, 2]
          : [x, 80, 'body', 0, 1];
        b.hits.push(defaultHit);
        b.hits.sort((a, c) => a[0] - c[0]);
      }
      project.withBody = true;
    }, false);
    if (!eraseOnly) audition(column(), true);
  }

  // ---- Track Management & Bottom Mixer Dock ----
  function doSelectTrack(idx) {
    if (typeof ensureMultiTrack !== 'function') return;
    ensureMultiTrack(project);
    const nextIdx = clamp(idx, 0, project.tracks.length - 1);
    if (nextIdx === project.activeTrack) return;
    const wasRunning = running;
    selectTrack(project, nextIdx);
    selection = null;
    pos = { i: clamp(pos.i, 0, project.bars.length - 1), x: pos.x, s: clamp(pos.s, 0, 5) };
    if (wasRunning && typeof makeMarkers === 'function') {
      makeMarkers();
      previous = -1;
    }
    redraw();
    if (wasRunning && typeof audio !== 'undefined' && audio && Number.isFinite(zero) && typeof showAt === 'function') {
      showAt(Math.max(0, audio.currentTime - zero), true);
    }
    if (typeof paintNeck === 'function') paintNeck();
  }

  function doAddTrack(kind = 'guitar') {
    if (typeof addTrack !== 'function') return;
    change(() => {
      addTrack(project, kind);
      selection = null;
    }, false);
    const tr = activeTrackOf(project);
    notify('已添加轨道：' + tr.name);
    if (typeof paintNeck === 'function') paintNeck();
  }

  function doRemoveTrack(idx) {
    if (!project.tracks || project.tracks.length <= 1) return notify('至少保留一条轨道');
    const target = project.tracks[idx];
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const trLabel = escapeHtml(target?.name || (en ? ('Track ' + (idx + 1)) : ('轨道 ' + (idx + 1))));
    dialog(
      en ? 'Delete Track?' : '删除轨道？',
      en
        ? '<p>Delete track "<b>' + trLabel + '</b>" and all its notes? (Undoable with Ctrl+Z.)</p>'
        : '<p>将删除轨道「<b>' + trLabel + '</b>」及其全部小节音符（可 Ctrl+Z 撤销）。</p>',
      en ? 'Delete Track' : '删除轨道',
      () => {
        change(() => {
          removeTrack(project, idx);
          selection = null;
        }, false);
        if (typeof paintNeck === 'function') paintNeck();
      }
    );
  }

  function renderMixerDock() {
    const list = $('mixerTracks');
    if (!list) return;
    if (typeof ensureMultiTrack === 'function') ensureMultiTrack(project);
    const tracks = project.tracks || [];
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const t = s => window.GenmuI18n?.t ? GenmuI18n.t(s) : s;
    const countText = en ? (tracks.length + (tracks.length === 1 ? ' Track' : ' Tracks')) : (tracks.length + ' 轨');
    const countEl = $('mixerCount');
    if (countEl) countEl.textContent = countText;
    const dockCountEl = $('mixerDockCount');
    if (dockCountEl) dockCountEl.textContent = countText;
    const tabBadge = $('drawerMixerBadge');
    if (tabBadge) tabBadge.textContent = String(tracks.length);
    const statusMixerBtn = document.querySelector('#statusBar [data-drawer-tab="mixer"]');
    if (statusMixerBtn) statusMixerBtn.classList.toggle('hasMulti', tracks.length > 1);
    list.replaceChildren();
    tracks.forEach((tr, ti) => {
      const row = document.createElement('div');
      row.className = 'mixerRow' + (ti === project.activeTrack ? ' active' : '');
      row.dataset.trackIndex = String(ti);
      row.style.setProperty('--track-color', safeHexColor(tr.color, '#d97706'));

      const sw = document.createElement('span');
      sw.className = 'trackSwatch';

      const meta = document.createElement('div');
      meta.className = 'trackMeta';
      const badge = document.createElement('span');
      badge.className = 'trackKindBadge';
      badge.textContent = tr.kind === 'percussion' ? t('拍箱') : t('钢弦');
      const nameEl = document.createElement('strong');
      nameEl.textContent = tr.name || (tr.kind === 'percussion' ? (en ? 'Body Percussion' : '吉他琴箱打击') : (en ? 'Steel Guitar ' + (ti + 1) : '钢弦吉他 ' + (ti + 1)));
      meta.append(badge, nameEl);

      const tunePill = document.createElement('span');
      tunePill.className = 'trackTuningPill';
      if (tr.kind === 'percussion') {
        tunePill.textContent = t('吉他琴箱敲击');
      } else {
        const tLbl = typeof tuningLabel === 'function' ? tuningLabel(tr.tuning) : tr.tuning.map(pitch).reverse().join(' ');
        const baseC = typeof baseCaposOf === 'function'
          ? baseCaposOf(tr)
          : (Array.isArray(tr.capos) && tr.capos.length === 6 ? tr.capos : Array(6).fill(tr.capo || 0));
        const cLbl = typeof formatCapoLabel === 'function'
          ? formatCapoLabel(baseC, { en, compact: true })
          : (tr.capo ? 'Capo ' + tr.capo : '');
        tunePill.textContent = cLbl ? `${tLbl} · ${cLbl}` : tLbl;
      }

      const ms = document.createElement('div');
      ms.className = 'trackMS';
      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'mixerBtnM' + (tr.mute ? ' on' : '');
      mBtn.setAttribute('aria-pressed', String(!!tr.mute));
      mBtn.title = en ? 'Mute Track' : '静音本轨';
      mBtn.textContent = 'M';
      mBtn.onclick = e => {
        e.stopPropagation();
        const was = running;
        change(() => { tr.mute = !tr.mute; }, false);
        if (was) start();
      };
      const sBtn = document.createElement('button');
      sBtn.type = 'button';
      sBtn.className = 'mixerBtnS' + (tr.solo ? ' on' : '');
      sBtn.setAttribute('aria-pressed', String(!!tr.solo));
      sBtn.title = en ? 'Solo Track' : '独奏本轨';
      sBtn.textContent = 'S';
      sBtn.onclick = e => {
        e.stopPropagation();
        const was = running;
        change(() => { tr.solo = !tr.solo; }, false);
        if (was) start();
      };
      ms.append(mBtn, sBtn);

      const volWrap = document.createElement('label');
      volWrap.className = 'trackControl';
      volWrap.onclick = e => e.stopPropagation();
      const volIn = document.createElement('input');
      volIn.type = 'range'; volIn.min = '0'; volIn.max = '100'; volIn.value = String(tr.volume ?? 85);
      volIn.setAttribute('aria-label', nameEl.textContent + ' ' + t('音量'));
      const volOut = document.createElement('output');
      volOut.textContent = String(tr.volume ?? 85);
      volIn.oninput = () => {
        tr.volume = +volIn.value;
        volOut.textContent = volIn.value;
        dirty = true; showSaveState();
      };
      volIn.onchange = () => { if (running) start(); };
      volWrap.append(document.createTextNode(t('音量')), volIn, volOut);

      const panWrap = document.createElement('label');
      panWrap.className = 'trackControl';
      panWrap.onclick = e => e.stopPropagation();
      const panIn = document.createElement('input');
      panIn.type = 'range'; panIn.min = '-100'; panIn.max = '100'; panIn.value = String(tr.pan ?? 0);
      panIn.setAttribute('aria-label', nameEl.textContent + ' ' + t('声像'));
      const panOut = document.createElement('output');
      const fmtPan = v => v === 0 ? 'C' : (v < 0 ? 'L' + Math.abs(v) : 'R' + v);
      panOut.textContent = fmtPan(tr.pan ?? 0);
      panIn.oninput = () => {
        tr.pan = +panIn.value;
        panOut.textContent = fmtPan(tr.pan);
        dirty = true; showSaveState();
      };
      panIn.onchange = () => { if (running) start(); };
      panWrap.append(document.createTextNode(t('声像')), panIn, panOut);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon';
      delBtn.title = t('删除轨道');
      delBtn.textContent = '×';
      delBtn.disabled = tracks.length <= 1;
      delBtn.onclick = e => { e.stopPropagation(); doRemoveTrack(ti); };

      row.onclick = () => doSelectTrack(ti);
      row.append(sw, meta, tunePill, ms, volWrap, panWrap, delBtn);
      list.append(row);
    });
    syncTrackInspector();
  }

  function tuningList() {
    if (!window.TUNINGS) return [];
    if (Array.isArray(window.TUNINGS)) return window.TUNINGS;
    return Object.entries(window.TUNINGS).map(([name, tuning]) => ({ name, tuning }));
  }

  function syncTrackInspector() {
    if (typeof activeTrackOf !== 'function') return;
    const tr = activeTrackOf(project);
    if (!tr) return;
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const isPerc = tr.kind === 'percussion';
    const baseCapos = typeof baseCaposOf === 'function'
      ? baseCaposOf(tr)
      : (Array.isArray(tr.capos) && tr.capos.length === 6 ? tr.capos : Array(6).fill(tr.capo || 0));
    const baseUniform = typeof isUniformCapo === 'function'
      ? isUniformCapo(baseCapos)
      : baseCapos.every(v => v === baseCapos[0]);
    const effCapos = typeof effectiveCapoAt === 'function'
      ? effectiveCapoAt(tr, pos.i, pos.x)
      : baseCapos;

    if ($('trackNameInput') && document.activeElement !== $('trackNameInput')) $('trackNameInput').value = tr.name || '';
    if ($('trackKindSelect')) $('trackKindSelect').value = tr.kind || 'guitar';
    if ($('trackCapoInput')) {
      $('trackCapoInput').disabled = isPerc;
      if (document.activeElement !== $('trackCapoInput')) {
        if (baseUniform) {
          $('trackCapoInput').value = String(baseCapos[0] || 0);
          $('trackCapoInput').placeholder = '0';
        } else {
          $('trackCapoInput').value = '';
          $('trackCapoInput').placeholder = en ? 'Spider' : '蜘蛛';
        }
      }
    }
    if ($('trackMidCapoBtn')) $('trackMidCapoBtn').disabled = isPerc;
    if ($('trackVolRange')) range('trackVolRange', tr.volume ?? 85);
    if ($('trackVolV')) $('trackVolV').value = (tr.volume ?? 85) + '%';
    if ($('trackPanRange')) {
      const pVal = tr.pan ?? 0;
      $('trackPanRange').value = pVal;
      $('trackPanRange').style.setProperty('--v', ((pVal + 100) / 2) + '%');
      if ($('trackPanV')) $('trackPanV').value = en
        ? (pVal === 0 ? 'Center C' : (pVal < 0 ? 'Left L' + Math.abs(pVal) : 'Right R' + pVal))
        : (pVal === 0 ? '居中 C' : (pVal < 0 ? '左 L' + Math.abs(pVal) : '右 R' + pVal));
    }
    if ($('trackTuningPreset')) {
      const list = tuningList();
      const key = (tr.tuning || std).join(',');
      const match = list.findIndex(t => t.tuning.join(',') === key);
      $('trackTuningPreset').value = match >= 0 ? String(match) : 'custom';
    }
    if ($('trackTuningDisplay')) {
      const baseLbl = typeof formatCapoLabel === 'function'
        ? formatCapoLabel(baseCapos, { en, compact: true })
        : (tr.capo ? 'Capo ' + tr.capo : '');
      $('trackTuningDisplay').textContent = isPerc
        ? (en ? 'Guitar Body Perc (PM / Body / Slap / Tap)' : '吉他琴箱打击乐（PM / 琴箱 / 拍弦 / 面板）')
        : (tr.tuning || std).map(pitch).reverse().join(' ') + (baseLbl ? '  ·  ' + baseLbl : '');
    }
    if ($('trackCapoSummary')) {
      if (isPerc) {
        $('trackCapoSummary').textContent = '—';
      } else {
        const curLbl = typeof formatCapoLabel === 'function'
          ? formatCapoLabel(effCapos, { en, compact: true, showNone: true })
          : (effCapos[0] ? 'Capo ' + effCapos[0] : (en ? 'No Capo' : '无'));
        const curB = tr.bars?.[pos.i];
        const hasMid = curB?.capo != null || (Array.isArray(curB?.capoChanges) && curB.capoChanges.some(([tx]) => tx <= pos.x));
        $('trackCapoSummary').textContent = curLbl + (hasMid ? (en ? ' (Bar change)' : ' (本节已换夹)') : '');
      }
    }
  }

  // ---- Score View Controls ----
  function setScoreView(patch) {
    if (!window.ScoreCanvas) return;
    const prevAbs = !!ScoreCanvas.getView().absoluteFrets;
    ScoreCanvas.setView(patch);
    syncViewButtons();
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'absoluteFrets') && !!patch.absoluteFrets !== prevAbs) {
      if (typeof redraw === 'function') redraw();
      if (typeof paintNeck === 'function') paintNeck();
    }
  }

  function syncViewButtons() {
    if (!window.ScoreCanvas) return;
    const v = ScoreCanvas.getView();
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if ($('layoutToggle')) {
      const lay = v.layout;
      $('layoutToggle').textContent = lay === 'spread'
        ? (en ? '2-Page' : '双页')
        : lay === 'flow'
          ? (en ? 'Flow' : '流式')
          : (en ? 'Page' : '页式');
      $('layoutToggle').setAttribute('aria-pressed', String(lay !== 'flow'));
      $('layoutToggle').classList.toggle('on', lay === 'spread');
      $('layoutToggle').title = en ? 'Switch Page / 2-Page Spread / Flow layout' : '切换单页 / 双页对开 / 连续流式排版';
    }
    if ($('staffToggle')) {
      $('staffToggle').classList.toggle('on', !!v.showStaff);
      $('staffToggle').setAttribute('aria-pressed', String(!!v.showStaff));
    }
    if ($('grandToggle')) {
      $('grandToggle').classList.toggle('on', !!v.grandScore);
      $('grandToggle').setAttribute('aria-pressed', String(!!v.grandScore));
      $('grandToggle').disabled = (project.tracks?.length || 1) < 2;
    }
    if ($('absFretToggle')) {
      const absOn = !!v.absoluteFrets;
      const lbl = absOn ? (en ? 'Frets: Absolute' : '品位：绝对') : (en ? 'Frets: Relative' : '品位：相对');
      const sp = $('absFretToggle').querySelector('span');
      if (sp) sp.textContent = lbl;
      else $('absFretToggle').textContent = lbl;
      $('absFretToggle').classList.toggle('on', absOn);
      $('absFretToggle').setAttribute('aria-pressed', String(absOn));
    }
    if ($('notationStyleToggle')) {
      const isFS = v.notationStyle === 'fingerstyle';
      const pillLbl = isFS ? (en ? 'Fingerstyle' : '指弹记号') : (en ? 'GP Style' : '标准记号');
      $('notationStyleToggle').textContent = pillLbl;
      $('notationStyleToggle').classList.toggle('on', isFS);
      $('notationStyleToggle').setAttribute('aria-pressed', String(isFS));
    }
    if ($('menuNotationStyle')) {
      const isFS = v.notationStyle === 'fingerstyle';
      const menuLbl = isFS ? (en ? 'Notation: Fingerstyle' : '记号风格：指弹') : (en ? 'Notation: Standard' : '记号风格：标准');
      const sp = $('menuNotationStyle').querySelector('span');
      if (sp) sp.textContent = menuLbl;
      else $('menuNotationStyle').textContent = menuLbl;
      $('menuNotationStyle').classList.toggle('on', isFS);
      $('menuNotationStyle').setAttribute('aria-pressed', String(isFS));
    }
    if ($('mixerGrandBtn')) {
      $('mixerGrandBtn').classList.toggle('on', !!v.grandScore);
      $('mixerGrandBtn').setAttribute('aria-pressed', String(!!v.grandScore));
    }
    if ($('scoreZoom')) {
      const z = String(Math.round((v.zoom || 1) * 100));
      if ([...$('scoreZoom').options].some(o => o.value === z)) $('scoreZoom').value = z;
    }
    if ($('velocityLane')) {
      $('velocityLane').setAttribute('aria-pressed', String(!!v.showVelocity));
      $('velocityLane').classList.toggle('on', !!v.showVelocity);
    }
    syncFollowUI();
  }

  function syncFollowUI() {
    if (!window.ScoreCanvas?.getFollowState) return;
    const fs = ScoreCanvas.getFollowState();
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const btn = $('followPlayBtn');
    if (btn) {
      const setBtnText = txt => {
        const sp = btn.querySelector('span');
        if (sp) sp.textContent = txt;
        else btn.textContent = txt;
      };
      if (fs.detached) {
        setBtnText(en ? 'Re-Follow Playback' : '回到播放位');
        btn.classList.remove('on');
        btn.classList.add('follow-detached');
        btn.setAttribute('aria-pressed', 'false');
        btn.title = en ? 'Score scrolled freely — click to jump back & follow playback' : '已切换自由滑动 — 点击立即回到当前播放位并继续跟随';
      } else if (fs.mode === 'free') {
        setBtnText(en ? 'Free Scroll' : '自由浏览');
        btn.classList.remove('on', 'follow-detached');
        btn.setAttribute('aria-pressed', 'false');
        btn.title = en ? 'Free Scroll active — click to re-enable Auto-Follow & jump to active bar' : '当前为自由浏览模式（不自动滚动）— 点击恢复播放跟随并定位到当前小节';
      } else {
        setBtnText(en ? 'Auto-Follow Playback' : '播放自动跟随');
        btn.classList.add('on');
        btn.classList.remove('follow-detached');
        btn.setAttribute('aria-pressed', 'true');
        btn.title = en ? 'Auto-following playback — scroll manually or click to browse freely' : '播放时自动跟随乐谱 — 滑动谱面或点击可自由浏览';
      }
    }
    const pill = $('reFollowPill');
    if (pill) {
      const showPill = fs.playing && (fs.detached || fs.mode === 'free');
      pill.hidden = !showPill;
      const lbl = pill.querySelector('span');
      if (lbl) lbl.textContent = en ? 'Back to Playhead' : '回到播放位';
    }
  }

  // ---- Practice Controls (Metronome, Count-in, % Speed & Speed Trainer) ----
  function toggleMetronomeUI() {
    if (!window.PracticeKit?.metronome) return;
    const next = !PracticeKit.metronome.enabled;
    PracticeKit.metronome.setEnabled(next);
    if ($('metronomeBtn')) {
      $('metronomeBtn').classList.toggle('on', next);
      $('metronomeBtn').setAttribute('aria-pressed', String(next));
    }
    notify(next ? '声学木节拍器已开启' : '节拍器已关闭');
  }

  function toggleCountInUI() {
    if (!window.PracticeKit?.metronome) return;
    const next = !PracticeKit.metronome.countIn;
    PracticeKit.metronome.setCountIn(next);
    if ($('countInBtn')) {
      $('countInBtn').classList.toggle('on', next);
      $('countInBtn').setAttribute('aria-pressed', String(next));
    }
    notify(next ? '1 小节预备拍已开启' : '预备拍已关闭');
  }

  function openSpeedTrainerDialog() {
    if (!window.PracticeKit?.speedTrainer) return;
    const st = PracticeKit.speedTrainer.getState();
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const html = `
      <div class="gtp-modal">
        <label class="gtp-row"><input type="checkbox" id="stEnable" ${st.enabled ? 'checked' : ''}><span>${en ? 'Enable Loop Speed Trainer (auto-increase tempo each pass)' : '开启循环渐加速（每循环完一遍自动提速）'}</span></label>
        <div class="gtp-row">
          <label>${en ? 'Start %' : '起始速度 %'} <input type="number" id="stStart" min="25" max="125" value="${st.startPct}" style="width:68px"></label>
          <label>${en ? 'Target %' : '目标速度 %'} <input type="number" id="stEnd" min="25" max="150" value="${st.endPct}" style="width:68px"></label>
          <label>${en ? 'Step %' : '每轮递增 %'} <input type="number" id="stStep" min="1" max="25" value="${st.stepPct}" style="width:60px"></label>
        </div>
        <p class="muted">${en ? 'Works best with Loop (Shift+L) and Range selection; holds steady once target tempo is reached.' : '配合「循环 (Shift+L)」和「选区」使用效果最佳，达到目标速度后自动保持。'}</p>
      </div>`;
    dialog(en ? 'Speed Trainer' : '循环渐加速', html, en ? 'Apply' : '应用', () => {
      const enabled = $('stEnable').checked;
      const startPct = clamp(+$('stStart').value || 70, 25, 125);
      const endPct = clamp(+$('stEnd').value || 100, startPct, 150);
      const stepPct = clamp(+$('stStep').value || 5, 1, 25);
      PracticeKit.speedTrainer.configure({ enabled, startPct, endPct, stepPct, currentPct: startPct });
      if (enabled) {
        if (!loop) $('loop')?.click();
        tempo(PracticeKit.speedTrainer.bpmForPct(project, startPct));
        notify(en
          ? ('Speed Trainer enabled: ' + startPct + '% → ' + endPct + '% (+' + stepPct + '% per loop)')
          : ('循环渐加速已开启：' + startPct + '% → ' + endPct + '%（每轮 +' + stepPct + '%）'));
      } else {
        notify('循环渐加速已关闭');
      }
      PracticeKit.speedTrainer.updateBadge($('speedTrainerBadge'));
    });
  }

  function toggleAudioSyncDock(force) {
    if (force === true) {
      GenmuLayout.openDrawer('audiosync', { forceOpen: true });
    } else if (force === false) {
      if (layoutState.drawerTab === 'audiosync') GenmuLayout.closeDrawer();
    } else {
      GenmuLayout.openDrawer('audiosync');
    }
  }

  // ---- Interop Exports (Guitar Pro .gp / MusicXML / MIDI / Smart In-Place Save) ----
  function doExportGP() {
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (typeof exportGPBlob !== 'function' || typeof inspectGpExportWarnings !== 'function') {
      return notify(en ? 'Guitar Pro export module is not loaded' : 'Guitar Pro 导出模块未加载');
    }
    const esc = escapeHtml;
    const report = inspectGpExportWarnings(project);
    const items = report.items || [];
    const listHtml = items.length
      ? `<div class="gpWarnList">${items.map(it => {
          const isWarn = it.severity === 'warn';
          const badge = isWarn ? (en ? 'Downgrade' : '功能降级') : (en ? 'Note' : '说明');
          const title = en ? it.titleEn : it.titleZh;
          const detail = en ? it.detailEn : it.detailZh;
          return `<div class="gpWarnItem ${isWarn ? 'is-warn' : 'is-info'}">
            <div class="gpWarnHead"><span class="gpWarnTag">${badge}</span><strong>${esc(title)}</strong></div>
            <p>${esc(detail)}</p>
          </div>`;
        }).join('')}</div>`
      : `<div class="gpWarnItem is-ok"><div class="gpWarnHead"><span class="gpWarnTag">${en ? 'Clean' : '完整兼容'}</span><strong>${en ? 'No notation downgrades detected in this score' : '当前曲谱未检测到记谱功能降级'}</strong></div><p>${en ? 'Standard tuning, uniform capo, frets, harmonics, H/P, slides, and rhythms map cleanly to Guitar Pro 7/8.' : '当前调弦、变调夹、品位、泛音、击勾弦、滑音与时值均可直接映射到 Guitar Pro 7/8。'}</p></div>`;

    const lead = report.hasDowngrades
      ? (en
          ? `<p class="gpWarnLead">Detected <b>${report.warnCount}</b> Genmu-exclusive feature(s) that Guitar Pro (.gp) cannot represent losslessly:</p>`
          : `<p class="gpWarnLead">检测到 <b>${report.warnCount}</b> 项弦木专属特性在导出为 Guitar Pro (.gp) 时将发生降级：</p>`)
      : (en
          ? `<p class="gpWarnLead">Ready to export a native Guitar Pro 7/8 (.gp) file:</p>`
          : `<p class="gpWarnLead">即将导出原生 Guitar Pro 7/8 (.gp) 乐谱文件：</p>`);

    const footerNote = en
      ? `<p class="muted" style="margin:10px 0 0">Tip: Keep <code>.genmu.json</code> as your lossless master project to preserve full Wood 2.28 acoustics, spider capos, and 5×5 body percussion.</p>`
      : `<p class="muted" style="margin:10px 0 0">提示：建议始终保留 <code>.genmu.json</code> 作为无损主工程，以完整保存原木 2.28 声学参数、蜘蛛变调夹与 5×5 琴箱敲击。</p>`;

    dialog(
      en ? 'Export Guitar Pro (.gp) — Compatibility Notice' : '导出 Guitar Pro (.gp) · 功能降级说明',
      `<div class="gtp-modal">${lead}${listHtml}${footerNote}</div>`,
      report.hasDowngrades ? (en ? 'Export .gp Anyway' : '了解并继续导出 .gp') : (en ? 'Export .gp' : '导出 .gp'),
      () => {
        try {
          const { blob } = exportGPBlob(project);
          const fname = (project.title || '未命名曲谱') + '.gp';
          saveFile(blob, fname);
          notify(en
            ? ('Exported Guitar Pro 7/8 (.gp): ' + fname)
            : ('已导出 Guitar Pro 7/8 (.gp)：' + fname));
        } catch (e) {
          notify((en ? 'Export .gp failed: ' : '导出 .gp 失败：') + e.message);
        }
      }
    );
  }

  function doExportMusicXML() {
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (typeof exportMusicXMLBlob !== 'function') return notify(en ? 'MusicXML module is not loaded' : 'MusicXML 模块未加载');
    try {
      const blob = exportMusicXMLBlob(project);
      saveFile(blob, (project.title || (en ? 'Untitled' : '未命名曲谱')) + '.musicxml');
      notify('已导出多轨 MusicXML 4.0，可直接用 Guitar Pro 7/8、MuseScore 4、Dorico 打开。');
    } catch (e) {
      notify((en ? 'MusicXML export failed: ' : '导出 MusicXML 失败：') + e.message);
    }
  }

  function doExportMidi() {
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (!window.PracticeKit?.exportMidi) return notify(en ? 'MIDI module is not loaded' : 'MIDI 模块未加载');
    try {
      const blob = PracticeKit.exportMidi(project, tm);
      saveFile(blob, (project.title || (en ? 'Untitled' : '未命名曲谱')) + '.mid');
      notify('已导出多轨 MIDI 文件。');
    } catch (e) {
      notify((en ? 'MIDI export failed: ' : '导出 MIDI 失败：') + e.message);
    }
  }

  async function saveScoreSmart() {
    if (typeof syncActiveTrack === 'function') syncActiveTrack(project);
    const jsonText = JSON.stringify(project);
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const fileName = (project.title || '未命名曲谱') + '.genmu.json';

    // 1. Desktop (Tauri): strict in-place overwrite for external/bound files, else transparent local Scores library!
    if (window.GenmuDesktop?.isDesktop && typeof window.GenmuDesktop.saveInPlace === 'function') {
      try {
        const res = await window.GenmuDesktop.saveInPlace(fileName, jsonText, project);
        if (res?.saved) {
          savedScore = jsonText;
          dirty = false;
          showSaveState();
          if (window.CommandKit?.autoDraft) CommandKit.autoDraft.clear().catch(() => {});
          notify(res.location === 'inplace'
            ? (en ? ('Saved in place: ' + (res.fileName || fileName)) : ('已原地保存：' + (res.fileName || fileName)))
            : (en ? ('Saved to Library: ' + (res.fileName || fileName)) : ('已保存到曲谱库：' + (res.fileName || fileName))));
          return;
        }
      } catch (err) {
        notify((en ? 'Desktop save failed: ' : '保存失败：') + (err?.message || String(err)));
        return;
      }
    }

    // 2. Web HTTPS with an ALREADY-bound File System Access handle -> silent in-place overwrite (no picker popup)
    const tabKey = host.getTabId();
    if (window.CommandKit?.getTabFileHandle?.(tabKey) && window.CommandKit?.saveProjectInPlace) {
      await CommandKit.saveProjectInPlace(project, host, { tabKey });
      return;
    }

    // 3. Web / Standalone HTML default: silent save into uncapped local IndexedDB library (zero download spam!)
    if (window.PracticeKit?.recent?.save) {
      await PracticeKit.recent.save(project, { forceBrowser: true });
      savedScore = jsonText;
      dirty = false;
      showSaveState();
      if (window.CommandKit?.autoDraft) CommandKit.autoDraft.clear().catch(() => {});
      notify(en
        ? ('Saved to Local Library: "' + (project.title || 'Untitled') + '" (use File → Export Project for a file copy)')
        : ('已保存到本地曲谱库：「' + (project.title || '未命名曲谱') + '」（导出文件请点「文件 → 导出工程」）'));
      return;
    }

    // Fallback if library unavailable
    doExportProject();
  }

  function doExportProject() {
    if (typeof syncActiveTrack === 'function') syncActiveTrack(project);
    const jsonText = JSON.stringify(project);
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const fname = (project.title || '未命名曲谱') + '.genmu.json';
    saveFile(new Blob([jsonText], { type: 'application/json' }), fname);
    savedScore = jsonText;
    dirty = false;
    showSaveState();
    if (window.CommandKit?.autoDraft) CommandKit.autoDraft.clear().catch(() => {});
    if (window.PracticeKit?.recent?.save && !window.GenmuDesktop?.isDesktop) {
      PracticeKit.recent.save(project, { forceBrowser: true }).catch(() => {});
    }
    notify(en ? ('Exported project file: ' + fname) : ('已导出工程文件：' + fname));
  }

  async function doSaveAsProject() {
    if (typeof syncActiveTrack === 'function') syncActiveTrack(project);
    const jsonText = JSON.stringify(project);
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const fname = (project.title || '未命名曲谱') + '.genmu.json';
    if (window.GenmuDesktop?.isDesktop && typeof window.GenmuDesktop.saveAs === 'function') {
      try {
        const res = await window.GenmuDesktop.saveAs(fname, jsonText, project);
        if (res?.saved) {
          savedScore = jsonText;
          dirty = false;
          showSaveState();
          if (window.CommandKit?.autoDraft) CommandKit.autoDraft.clear().catch(() => {});
          notify(en ? ('Saved as: ' + (res.fileName || fname)) : ('已另存工程：' + (res.fileName || fname)));
        }
        return;
      } catch (err) {
        notify((en ? 'Save As failed: ' : '另存为失败：') + (err?.message || String(err)));
        return;
      }
    }
    if (window.CommandKit?.saveProjectInPlace) {
      await CommandKit.saveProjectInPlace(project, host, { saveAs: true, tabKey: host.getTabId() });
      return;
    }
    doExportProject();
  }

  // ---- Unified Multi-Track GP / MusicXML / JSON File Importer ----
  async function importScoreFile(file) {
    if (!file) return;
    const en = window.GenmuI18n?.getLang?.() === 'en';
    try {
      if (file.size > 30000000) throw Error(en ? 'File exceeds 30 MB. Please choose a smaller score file.' : '文件超过 30 MB，请选择较小的曲谱文件。');
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.json')) {
        const p = validate(JSON.parse(await file.text()));
        host.openProject(p);
        if (window.GenmuDesktop?.isDesktop && !window.GenmuDesktop.getProjectPath?.(p) && typeof window.GenmuDesktop.importToLibrary === 'function') {
          window.GenmuDesktop.importToLibrary(p).catch(() => {});
        }
        notify(en
          ? ('Opened project "' + p.title + '" (' + p.bars.length + ' bars · ' + (p.tracks?.length || 1) + ' track(s))')
          : ('已打开工程「' + p.title + '」（' + p.bars.length + ' 小节 · ' + (p.tracks?.length || 1) + ' 轨）'));
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      checkZipSafety(bytes, en);
      const gpSettings = new alphaTab.Settings();
      if (gpSettings.importer) gpSettings.importer.maxDecodingBufferSize = MAX_ALPHATAB_DECODE_BYTES;
      const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, gpSettings);
      const allTracks = typeof gpAllTracks === 'function' ? gpAllTracks(score) : [];
      const guitars = allTracks.filter(t => t.kind === 'guitar');
      const percs = allTracks.filter(t => t.kind === 'percussion');
      if (!guitars.length && !percs.length) {
        throw Error(en ? 'No importable 6-string guitar or percussion tracks found.' : '没有找到可导入的六弦吉他或打击乐轨道。');
      }
      const baseName = file.name.replace(/\.[^.]+$/, '');

      // Clean multi-track import dialog
      const esc = escapeHtml;
      const gList = guitars.map(g =>
        `<label class="gtp-row" style="margin:4px 0"><input type="checkbox" class="impTrackChk" value="${g.trackIndex}:${g.staffIndex}" checked><span><b class="mono">${en ? '[Guitar]' : '[吉他]'}</b> ${esc(g.label)}${g.capo ? ' · Capo ' + g.capo : ''}</span></label>`
      ).join('');
      const pList = percs.length
        ? `<label class="gtp-row" style="margin:8px 0 4px"><input type="checkbox" id="impIncludePerc" checked><span><b class="mono">${en ? '[Perc → Body]' : '[打击 → 琴箱]'}</b> ${en ? `Import ${percs.length} percussion track(s) (${esc(percs.map(p => p.name).join(', '))})` : `导入 ${percs.length} 条打击乐轨（${esc(percs.map(p => p.name).join('、'))}）`}</span></label>`
        : '';
      const scrollOpt = guitars.length > 1
        ? `<label class="gtp-row" style="margin:4px 0"><input type="checkbox" id="impMergeCapo" checked><span>${en ? 'Auto-merge non-overlapping rolling-capo continuation tracks with identical tuning' : '自动合并同调弦、时间不重叠的滚动变调夹续接轨'}</span></label>`
        : '';
      const html = `<div class="gtp-modal">
        <p style="margin:0">${en
          ? `Detected <b>${guitars.length}</b> guitar track(s)${percs.length ? ' and <b>' + percs.length + '</b> percussion track(s), mapped to acoustic guitar body percussion' : ''}.`
          : `识别到 <b>${guitars.length}</b> 条吉他轨${percs.length ? '与 <b>' + percs.length + '</b> 条打击乐轨，打击乐将映射为原声吉他琴箱敲击' : ''}。`}</p>
        <div class="gtp-modal-sec">${gList}${pList}${scrollOpt}</div>
      </div>`;

      dialog((en ? 'Import Multi-Track Score · ' : '导入多轨曲谱 · ') + baseName, html, en ? 'Import Score' : '导入曲谱', () => {
        try {
          const picked = [...document.querySelectorAll('.impTrackChk:checked')].map(el => el.value);
          const mergeScrollCapo = $('impMergeCapo') ? $('impMergeCapo').checked : true;
          const includePercussion = $('impIncludePerc') ? $('impIncludePerc').checked : false;
          let p;
          if (typeof fromGPProject === 'function') {
            p = fromGPProject(score, {
              name: baseName,
              selectedKeys: picked.length ? picked : null,
              mergeScrollCapo,
              includePercussion
            });
          } else {
            p = fromGP(score, guitars[0].staff, baseName, includePercussion);
          }
          host.openProject(p);
          if (window.GenmuDesktop?.isDesktop && typeof window.GenmuDesktop.importToLibrary === 'function') {
            window.GenmuDesktop.importToLibrary(p).catch(() => {});
          }
          notify(en
            ? ('Imported "' + p.title + '" into Library: ' + p.bars.length + ' bars · ' + p.tracks.length + ' track(s)')
            : ('已导入并收入曲谱库「' + p.title + '」：' + p.bars.length + ' 小节 · ' + p.tracks.length + ' 轨'));
        } catch (err) {
          notify((en ? 'Import failed: ' : '导入失败：') + err.message);
        }
      });
    } catch (e) {
      notify((en ? 'Import failed: ' : '导入失败：') + (e.message || String(e)).slice(0, 140));
    }
  }
  window.importScoreFile = importScoreFile;

  // ---- Sounding Pitch & Left-Hand Reach Helper in Footer ----
  function updatePhysicalHints() {
    const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
    if (!tr || tr.kind === 'percussion') return;
    const b = current(), c = b?.cols?.[pos.x];
    if (!c) return;
    const f = c.f[pos.s], fx = c.fx?.[pos.s];
    const barCapos = typeof effectiveCapoAt === 'function' ? effectiveCapoAt(tr, pos.i, pos.x) : Array(6).fill(tr.capo || 0);
    const open = (tr.tuning?.[pos.s] ?? std[pos.s]) + (barCapos[pos.s] || 0) + (fx?.capoShift || 0);
    const en = window.GenmuI18n?.getLang?.() === 'en';
    // Sounding harmonic pitch clarity
    if (f != null && fx?.pitch != null && $('detail')) {
      const sp = pitch(fx.pitch) + (Math.floor(fx.pitch / 12) - 1);
      const kindLbl = fx.tapH ? 'T.H.' : fx.harmonicType === 2 ? 'A.H.' : 'N.H.';
      $('detail').textContent = en
        ? (kindLbl + ' ' + (fx.touch ?? f) + '◇ → ' + sp + ' (Str ' + (pos.s + 1) + ')')
        : (kindLbl + ' ' + (fx.touch ?? f) + '◇ → 实音 ' + sp + '（' + (pos.s + 1) + ' 弦）');
    }
    // Physical left-hand fretted span check (actual physical fret = relative + barCapos[s]; ignore open = 0 and natural harmonics)
    const fretted = c.f.map((v, s) => (v != null && v > 0 && !(c.fx?.[s]?.harmonicType === 1)) ? (v + (barCapos[s] || 0)) : null).filter(v => v != null);
    if (fretted.length >= 2) {
      const span = Math.max(...fretted) - Math.min(...fretted);
      if (span >= 5 && $('detail')) {
        $('detail').textContent += en ? (' · Span ' + span + ' fr') : (' · 跨度 ' + span + ' 品');
      }
    }
  }

  // ---- Full-Canvas Studio Home Workbench (`#homeView`) ----
  function fmtHomeRelTime(ts, en) {
    const diff = Math.max(0, Date.now() - (Number(ts) || 0));
    const sec = Math.floor(diff / 1000);
    if (sec < 45) return en ? 'just now' : '刚刚';
    const min = Math.floor(sec / 60);
    if (min < 60) return en ? `${min}m ago` : `${min} 分钟前`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return en ? `${hr}h ago` : `${hr} 小时前`;
    const day = Math.floor(hr / 24);
    if (day < 30) return en ? `${day}d ago` : `${day} 天前`;
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function createDadgadTemplate() {
    const p = blank();
    const en = window.GenmuI18n?.getLang?.() === 'en';
    p.title = en ? 'DADGAD Sketch' : 'DADGAD 指弹草稿';
    p.bpm = p.base = 90;
    p.tuning = [62, 57, 55, 50, 45, 38];
    p.bars = Array.from({ length: 8 }, () => bar(4, 4));
    if (p.tracks?.[0]) {
      p.tracks[0].tuning = [...p.tuning];
      p.tracks[0].bars = p.bars;
    }
    if (typeof syncActiveTrack === 'function') syncActiveTrack(p);
    return p;
  }

  function paintHomeCards() {
    const grid = $('hmLibGrid');
    const dropZone = $('hmDropZone');
    const countEl = $('hmLibCount');
    if (!grid) return;
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const esc = escapeHtml;
    const q = ($('hmSearch')?.value || '').trim().toLowerCase();
    const sortMode = $('hmSort')?.value || 'recent';

    let rows = [...homeRowsCache];
    if (q) {
      rows = rows.filter(r => String(r.title || '').toLowerCase().includes(q) || String(r.fileName || '').toLowerCase().includes(q));
    }
    if (sortMode === 'title') {
      rows.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), en ? 'en' : 'zh-CN'));
    } else {
      rows.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    }

    if (countEl) {
      countEl.textContent = homeRowsCache.length
        ? (en ? `${homeRowsCache.length} score${homeRowsCache.length > 1 ? 's' : ''}` : `${homeRowsCache.length} 首`)
        : '';
    }

    if (!homeRowsCache.length) {
      grid.replaceChildren();
      grid.hidden = true;
      if (dropZone) dropZone.hidden = false;
      return;
    }

    grid.hidden = false;
    if (dropZone) dropZone.hidden = true;

    if (!rows.length) {
      grid.innerHTML = `<div class="hmEmptyFilter">${en ? 'No matching scores found.' : '没有找到匹配的曲谱。'}</div>`;
      return;
    }

    const thumbSvg = `<svg viewBox="0 0 180 24" fill="none" aria-hidden="true">
      <path d="M0 4h180M0 8h180M0 12h180M0 16h180M0 20h180" stroke="currentColor" stroke-opacity="0.22" stroke-width="0.9"/>
      <path d="M58 4v16M118 4v16" stroke="currentColor" stroke-opacity="0.32" stroke-width="1"/>
      <circle cx="22" cy="12" r="2.2" fill="var(--ui-accent)" fill-opacity="0.72"/>
      <circle cx="38" cy="8" r="2.2" fill="var(--ui-accent)" fill-opacity="0.55"/>
      <circle cx="76" cy="16" r="2.2" fill="var(--ui-signal)" fill-opacity="0.65"/>
      <circle cx="96" cy="8" r="2.2" fill="var(--ui-accent)" fill-opacity="0.65"/>
      <circle cx="138" cy="12" r="2.2" fill="var(--ui-accent)" fill-opacity="0.72"/>
    </svg>`;

    grid.innerHTML = rows.map(r => {
      const title = r.title || (en ? 'Untitled' : '未命名曲谱');
      const meta = en
        ? `${r.barsCount || 0} bars · ${r.tracksCount || 1} ${(r.tracksCount || 1) === 1 ? 'track' : 'tracks'}`
        : `${r.barsCount || 0} 小节 · ${r.tracksCount || 1} 轨`;
      const when = fmtHomeRelTime(r.updatedAt, en);
      return `<div class="hmScoreCard" data-hm-id="${esc(r.id)}" role="button" tabindex="0">
        <div class="hmCardThumb">${thumbSvg}</div>
        <div class="hmCardTitle" title="${esc(title)}">${esc(title)}</div>
        <div class="hmCardMeta"><span>${esc(meta)}</span><span>${esc(when)}</span></div>
        <button type="button" class="hmCardDel" data-hm-del="${esc(r.id)}" title="${en ? 'Remove from library' : '从曲谱库删除'}" aria-label="${en ? 'Remove' : '移除'}">×</button>
      </div>`;
    }).join('');
  }

  async function renderHomeLibrary() {
    const recentApi = window.PracticeKit?.recent;
    const storageLine = $('hmStorageLine');
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const esc = escapeHtml;

    if (storageLine && typeof recentApi?.getStorageInfo === 'function') {
      recentApi.getStorageInfo().then(info => {
        if (!storageLine.isConnected) return;
        if (info?.mode === 'desktop' && info.dir) {
          storageLine.innerHTML = `<code title="${esc(info.dir)}">${esc(info.dir)}</code><button type="button" class="box" id="hmOpenDirBtn">${en ? 'Open Folder' : '打开文件夹'}</button>`;
          $('hmOpenDirBtn')?.addEventListener('click', () => { recentApi.openDir?.(); });
        } else {
          storageLine.textContent = en
            ? 'Local browser library · Pure acoustic steel-string fingerstyle studio'
            : '本地曲谱库 · 原声钢弦指弹吉他打谱工坊';
        }
      }).catch(() => {});
    }

    if ($('hmContinueBtn')) {
      $('hmContinueBtn').hidden = !hasOpenedScoreInSession;
    }

    if (!recentApi || typeof recentApi.list !== 'function') {
      homeRowsCache = [];
      paintHomeCards();
      return;
    }
    try {
      homeRowsCache = await recentApi.list();
    } catch (_) {
      homeRowsCache = [];
    }
    paintHomeCards();
  }

  function setHomeView(on, opts = {}) {
    const viewEl = $('homeView');
    if (!viewEl) return false;
    const next = !!on;
    if (next) {
      if (typeof halt === 'function' && running) halt();
      if (document.body.classList.contains('showcasing')) window.setShowcaseView?.(false);
      if (document.body.classList.contains('scoreReading')) {
        document.body.classList.remove('scoreReading');
        $('reading')?.setAttribute('aria-pressed', 'false');
      }
      document.body.classList.add('homing');
      viewEl.hidden = false;
      $('homeViewBtn')?.setAttribute('aria-pressed', 'true');
      $('editView')?.setAttribute('aria-pressed', 'false');
      $('reading')?.setAttribute('aria-pressed', 'false');
      $('showcaseBtn')?.setAttribute('aria-pressed', 'false');
      renderHomeLibrary();
    } else {
      const wasHoming = document.body.classList.contains('homing');
      document.body.classList.remove('homing');
      viewEl.hidden = true;
      $('homeViewBtn')?.setAttribute('aria-pressed', 'false');
      if (!opts.silent) {
        const showcasing = document.body.classList.contains('showcasing');
        const readingOn = document.body.classList.contains('scoreReading');
        $('editView')?.setAttribute('aria-pressed', String(!showcasing && !readingOn));
        if (wasHoming && !showcasing) {
          requestAnimationFrame(() => redrawV2());
        }
      }
    }
    return next;
  }
  window.setHomeView = setHomeView;

  function bindHomeWorkbench() {
    const viewEl = $('homeView');
    if (!viewEl) return;

    if ($('homeViewBtn')) $('homeViewBtn').onclick = () => setHomeView(true);
    if ($('hmNewBtn')) $('hmNewBtn').onclick = () => host.openProject(blank());
    if ($('hmImportBtn')) $('hmImportBtn').onclick = () => host.openFilePicker();
    if ($('hmContinueBtn')) $('hmContinueBtn').onclick = () => setHomeView(false);
    if ($('hmSearch')) $('hmSearch').oninput = () => paintHomeCards();
    if ($('hmSort')) $('hmSort').onchange = () => paintHomeCards();

    const startupSel = $('hmStartupMode');
    if (startupSel) {
      let savedStart = 'home';
      try { savedStart = localStorage.getItem(STARTUP_MODE_KEY) || 'home'; } catch (_) {}
      startupSel.value = savedStart === 'recent' ? 'recent' : 'home';
      startupSel.onchange = () => {
        const val = startupSel.value === 'recent' ? 'recent' : 'home';
        try { localStorage.setItem(STARTUP_MODE_KEY, val); } catch (_) {}
        const en = window.GenmuI18n?.getLang?.() === 'en';
        notify(val === 'recent'
          ? (en ? 'Startup: auto-open most recent score' : '启动设置：自动打开最近编辑的曲谱')
          : (en ? 'Startup: open Home Workbench' : '启动设置：打开主页工作台'));
      };
    }

    viewEl.querySelectorAll('[data-hm-act]').forEach(btn => {
      btn.onclick = () => {
        const act = btn.dataset.hmAct;
        if (act === 'blank') host.openProject(blank());
        else if (act === 'dadgad') host.openProject(createDadgadTemplate());
        else if (act === 'demo') host.openProject(example());
        else if (act === 'duo' && typeof exampleDuo === 'function') host.openProject(exampleDuo());
        else if (act === 'showcase') {
          setHomeView(false, { silent: true });
          host.openShowcase();
        }
      };
    });

    const openLibEntry = async id => {
      const en = window.GenmuI18n?.getLang?.() === 'en';
      const data = await window.PracticeKit?.recent?.load?.(id);
      if (data) {
        host.openProject(data);
        notify((en ? 'Opened score: ' : '已打开曲谱：') + (data.title || (en ? 'Untitled' : '未命名曲谱')));
      } else {
        notify(en ? 'Score entry no longer exists' : '该曲谱记录已不存在');
        renderHomeLibrary();
      }
    };

    const grid = $('hmLibGrid');
    if (grid) {
      grid.addEventListener('click', async ev => {
        const del = ev.target.closest('[data-hm-del]');
        if (del) {
          ev.stopPropagation();
          const delId = del.dataset.hmDel;
          const row = homeRowsCache.find(r => r.id === delId);
          const en = window.GenmuI18n?.getLang?.() === 'en';
          const title = escapeHtml(row?.title || (en ? 'Untitled' : '未命名曲谱'));
          dialog(
            en ? 'Remove from Library?' : '从曲谱库移除？',
            en
              ? `<p>Remove "<b>${title}</b>" from your local library?</p>`
              : `<p>确定将「<b>${title}</b>」从本地曲谱库中移除吗？</p>`,
            en ? 'Remove' : '移除',
            async () => {
              await window.PracticeKit?.recent?.remove?.(delId);
              renderHomeLibrary();
            }
          );
          return;
        }
        const card = ev.target.closest('[data-hm-id]');
        if (card) await openLibEntry(card.dataset.hmId);
      });
      grid.addEventListener('keydown', async ev => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        const card = ev.target.closest('[data-hm-id]');
        if (!card) return;
        ev.preventDefault();
        await openLibEntry(card.dataset.hmId);
      });
    }

    const dropZone = $('hmDropZone');
    if (dropZone) {
      dropZone.onclick = () => host.openFilePicker();
      dropZone.onkeydown = ev => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          host.openFilePicker();
        }
      };
      dropZone.addEventListener('dragover', e => {
        e.preventDefault();
        dropZone.classList.add('dragover');
      });
      dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
      dropZone.addEventListener('drop', e => {
        e.preventDefault();
        dropZone.classList.remove('dragover');
        const f = e.dataTransfer?.files?.[0];
        if (f) importScoreFile(f);
      });
    }
  }

  // ---- Sync Hooks Called by app.js ----
  function redrawV2() {
    if (!scoreMounted || !window.ScoreCanvas) return;
    if (typeof syncActiveTrack === 'function') syncActiveTrack(project);
    ScoreCanvas.render(project, tm, {
      pos,
      selection,
      step,
      running,
      parts,
      scoreVoices
    });
    renderMixerDock();
    syncViewButtons();
    if (window.GTPEditor?.syncPalette) GTPEditor.syncPalette(host);
    updatePhysicalHints();
    if (window.GenmuI18n?.getLang() === 'en') GenmuI18n.applyDOM();
  }

  function refreshV2() {
    if (scoreMounted && window.ScoreCanvas) ScoreCanvas.updateCursor(pos, selection);
    if (window.GTPEditor?.syncPalette) GTPEditor.syncPalette(host);
    syncTrackInspector();
    updatePhysicalHints();
  }

  function followV2(i, x, force = false) {
    if (scoreMounted && window.ScoreCanvas) ScoreCanvas.followPlayback(i, x, force);
  }

  window.__v2Redraw = redrawV2;
  window.__v2Refresh = refreshV2;
  window.__v2Follow = followV2;
  window.__v2Save = saveScoreSmart;

  // ---- Mount Everything Once DOM & Scripts Are Ready ----
  function initWorkspaceV2() {
    // 1. Ensure genmu2 multi-track model on initial project
    if (typeof ensureMultiTrack === 'function') ensureMultiTrack(project);

    // 2. Initialize Dual-Axis Theme (default: Dark Pro UI + Crisp White Paper!)
    let savedUiMode = 'dark';
    try { savedUiMode = localStorage.getItem(UI_MODE_KEY) || 'dark'; } catch (_) {}
    let savedPaper = 'white';
    try {
      const raw = JSON.parse(localStorage.getItem('genmu_theme_v1') || '{}');
      if (raw.paper) savedPaper = raw.paper;
    } catch (_) {}

    // 3. Mount Unified White-Paper ScoreCanvas inside #scoreViewport
    const vp = $('scoreViewport');
    if (vp && window.ScoreCanvas) {
      ScoreCanvas.init(vp, {
        onSelect: (trackIdx, barIdx, x, s) => {
          if (typeof trackIdx === 'number' && project.tracks && trackIdx !== project.activeTrack) {
            selectTrack(project, trackIdx);
          }
          const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
          selection = null;
          selectCell(barIdx, x, clamp(s, 0, tr?.kind === 'percussion' ? 3 : 5));
          if (tr?.kind === 'percussion') {
            togglePercussionLane(barIdx, x, s, false);
          } else {
            const c = project.bars[barIdx]?.cols?.[x];
            if (c?.f[s] != null) {
              const n = stringNote(barIdx, x, s), r = nearby(n, 1), prev = nearby(n, -1);
              if (['hammer', 'pull'].includes(n?.fx?.link) && prev) hearConnection(prev, n);
              else if (n && !n.fx.exit && r && linkType(n, r)) hearConnection(n, r);
              else previewNote(s, c.f[s], c);
            }
          }
          vp.focus({ preventScroll: true });
        },
        onRightClick: (trackIdx, barIdx, x, s) => {
          if (typeof trackIdx === 'number' && project.tracks && trackIdx !== project.activeTrack) {
            selectTrack(project, trackIdx);
          }
          const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
          selectCell(barIdx, x, clamp(s, 0, tr?.kind === 'percussion' ? 3 : 5));
          if (tr?.kind === 'percussion') togglePercussionLane(barIdx, x, s, true);
          else put(null);
        },
        onRangeSelect: sel => {
          selection = sel;
          ScoreCanvas.updateCursor(pos, selection);
        },
        onVelocityChange: (barIdx, x, v) => {
          const b = project.bars[barIdx];
          if (!b?.cols?.[x]) return;
          selectCell(barIdx, x, pos.s);
          change(() => { b.cols[x].v = clamp(Math.round(v), 1, 127); }, false);
          audition(b.cols[x], true);
        },
        onBarClick: barIdx => {
          navigateBar(barIdx);
        }
      });
      scoreMounted = true;
    }

    applyUiMode(savedUiMode, false);
    applyPaperTheme(savedPaper);
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
        if (uiThemeMode === 'system') applyUiMode('system', false);
      });
    }

    // 4. Mount Left Fingerstyle Palette
    const palEl = $('gtpPalette');
    if (palEl && window.GTPEditor) {
      GTPEditor.mountPalette(palEl, host);
    }

    // 5. Wire Header Menu Bar, Theme, Tools, Export, Practice & Panel Controls
    if ($('uiThemeBtn')) {
      $('uiThemeBtn').onclick = () => {
        const order = ['dark', 'light', 'system'];
        const next = order[(order.indexOf(uiThemeMode) + 1) % order.length];
        applyUiMode(next);
        if (window.GenmuI18n?.getLang() === 'en') GenmuI18n.applyDOM();
        closeOpenMenus();
      };
    }
    if ($('paperThemeSelect')) {
      $('paperThemeSelect').onchange = e => {
        applyPaperTheme(e.target.value);
        closeOpenMenus();
      };
    }
    if ($('langBtn') && window.GenmuI18n) {
      $('langBtn').onclick = () => {
        GenmuI18n.toggleLang();
        redrawV2();
        GenmuI18n.applyDOM();
        closeOpenMenus();
      };
      GenmuI18n.applyDOM();
    }
    if ($('menuUndo')) $('menuUndo').onclick = () => { closeOpenMenus(); $('undo')?.click(); };
    if ($('menuRedo')) $('menuRedo').onclick = () => { closeOpenMenus(); $('redo')?.click(); };
    if ($('statusCmdBtn')) $('statusCmdBtn').onclick = () => window.CommandKit?.openPalette?.(host);
    if ($('openWelcome')) $('openWelcome').onclick = () => { closeOpenMenus(); host.openWelcome(); };
    if ($('demoDuo')) $('demoDuo').onclick = () => {
      closeOpenMenus();
      if (typeof exampleDuo === 'function') host.openProject(exampleDuo());
    };
    if ($('newFromLib')) $('newFromLib').onclick = () => { closeOpenMenus(); $('new')?.click(); };
    if ($('openTuner')) $('openTuner').onclick = () => { closeOpenMenus(); host.openTuner(); };
    if ($('toggleAudioSync')) $('toggleAudioSync').onclick = () => { closeOpenMenus(); toggleAudioSyncDock(); };
    if ($('openCreator')) $('openCreator').onclick = () => { closeOpenMenus(); host.openCreator(); };
    if ($('toggleStandLock')) $('toggleStandLock').onclick = () => { closeOpenMenus(); host.toggleStandLock(); };
    if ($('openCmdPalette')) $('openCmdPalette').onclick = () => { closeOpenMenus(); window.CommandKit?.openPalette?.(host); };

    // Native 2-level desktop Menu Bar behavior (exclusive open + hover-switch while open)
    const menuBar = document.querySelector('.menuBar');
    if (menuBar) {
      const topMenus = [...menuBar.querySelectorAll('details.menu')];
      topMenus.forEach(menu => {
        const summary = menu.querySelector('summary');
        menu.addEventListener('toggle', () => {
          if (menu.open) {
            topMenus.forEach(other => { if (other !== menu && other.open) other.open = false; });
          }
        });
        if (summary) {
          summary.addEventListener('pointerenter', () => {
            if (menu.open) return;
            const anyOpen = topMenus.some(other => other !== menu && other.open);
            if (anyOpen) {
              topMenus.forEach(other => { if (other !== menu) other.open = false; });
              menu._hoverOpenedAt = performance.now();
              menu.open = true;
            }
          });
          summary.addEventListener('click', e => {
            if (menu.open && menu._hoverOpenedAt && (performance.now() - menu._hoverOpenedAt) < 450) {
              e.preventDefault();
              menu._hoverOpenedAt = 0;
            }
          });
        }
      });
      menuBar.addEventListener('click', e => {
        if (e.target.closest('.menuInlineRow')) return;
        const btn = e.target.closest('details.menu > div button');
        if (btn && !btn.disabled) closeOpenMenus();
      });
    }

    // Header Panel Toggle Buttons + Bottom Drawer Tabs & Status Bar Pills
    if ($('toggleLeftPal')) $('toggleLeftPal').onclick = () => GenmuLayout.toggleLeft();
    if ($('toggleBottomDrawer')) $('toggleBottomDrawer').onclick = () => GenmuLayout.toggleDrawer();
    if ($('toggleRightInsp')) $('toggleRightInsp').onclick = () => GenmuLayout.toggleRight();
    if ($('bottomDrawerClose')) $('bottomDrawerClose').onclick = () => GenmuLayout.closeDrawer();
    document.querySelectorAll('.drawerTabBtn[data-drawer-head-tab]').forEach(btn => {
      btn.onclick = () => GenmuLayout.openDrawer(btn.dataset.drawerHeadTab, { forceOpen: true });
    });
    document.querySelectorAll('#statusBar [data-drawer-tab]').forEach(btn => {
      btn.onclick = () => GenmuLayout.openDrawer(btn.dataset.drawerTab);
    });

    if ($('exportProject')) $('exportProject').onclick = () => { closeOpenMenus(); doExportProject(); };
    if ($('exportGp')) $('exportGp').onclick = () => { closeOpenMenus(); doExportGP(); };
    if ($('saveAsProject')) $('saveAsProject').onclick = () => { closeOpenMenus(); doSaveAsProject(); };
    if ($('exportStems')) $('exportStems').onclick = () => { closeOpenMenus(); host.exportStems(); };
    if ($('exportXml')) $('exportXml').onclick = () => { closeOpenMenus(); doExportMusicXML(); };
    if ($('exportMidi')) $('exportMidi').onclick = () => { closeOpenMenus(); doExportMidi(); };
    if ($('printMenuBtn')) $('printMenuBtn').onclick = () => { closeOpenMenus(); host.printScore(); };
    if ($('printScore')) $('printScore').onclick = () => host.printScore();
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        doSaveAsProject();
      }
    });

    // Score Toolbar View Switches (3-way layout cycle: page -> spread -> flow -> page)
    if ($('layoutToggle')) $('layoutToggle').onclick = () => {
      const cur = ScoreCanvas.getView().layout;
      const next = cur === 'page' ? 'spread' : cur === 'spread' ? 'flow' : 'page';
      setScoreView({ layout: next });
      if (next === 'spread' && ScoreCanvas.getView().layout === cur) {
        setScoreView({ layout: 'flow' });
      }
    };
    if ($('staffToggle')) $('staffToggle').onclick = () => {
      setScoreView({ showStaff: !ScoreCanvas.getView().showStaff });
    };
    if ($('grandToggle')) $('grandToggle').onclick = () => {
      setScoreView({ grandScore: !ScoreCanvas.getView().grandScore });
    };
    if ($('absFretToggle')) $('absFretToggle').onclick = () => {
      if (!window.ScoreCanvas) return;
      const next = !ScoreCanvas.getView().absoluteFrets;
      setScoreView({ absoluteFrets: next });
      const en = window.GenmuI18n?.getLang?.() === 'en';
      notify(next
        ? (en ? 'Absolute Fret Mode: TAB displays physical frets (open/clamped = 0)' : '绝对品记谱：六线谱显示真实指板品数（夹后空弦仍记 0）')
        : (en ? 'Relative Fret Mode: TAB displays frets relative to capo' : '相对品记谱：六线谱按变调夹相对品数显示'));
    };
    if ($('notationStyleToggle')) $('notationStyleToggle').onclick = () => {
      if (!window.ScoreCanvas) return;
      const next = ScoreCanvas.getView().notationStyle === 'fingerstyle' ? 'standard' : 'fingerstyle';
      setScoreView({ notationStyle: next });
      const en = window.GenmuI18n?.getLang?.() === 'en';
      notify(next === 'fingerstyle'
        ? (en ? 'Japanese Fingerstyle Notation: arrow tunings, diamond harmonics, dual-voice stems & circled half notes' : '已切换「日系指弹记号」：调弦升降箭头、菱形拍泛音、双声部符干、二分圆圈与极简 + 底鼓')
        : (en ? 'Standard GP Notation restored' : '已切回「标准 GP 记号」'));
    };
    if ($('menuNotationStyle')) $('menuNotationStyle').onclick = () => $('notationStyleToggle')?.click();
    if ($('barMetaMenu')) $('barMetaMenu').addEventListener('click', e => {
      if (e.target.closest('button')) closeOpenMenus();
    });
    if ($('followPlayBtn')) $('followPlayBtn').onclick = () => {
      if (!window.ScoreCanvas?.getFollowState) return;
      const fs = ScoreCanvas.getFollowState();
      const en = window.GenmuI18n?.getLang?.() === 'en';
      if (fs.detached || fs.mode === 'free') {
        ScoreCanvas.recenter(true);
        notify(en ? 'Re-engaged Auto-Follow' : '已回到当前位置并恢复跟随');
      } else {
        ScoreCanvas.setFollowMode('free');
        notify(en ? 'Free Scroll enabled — playback will not move the score' : '已切为自由浏览 — 播放时可随意上下滑动谱面');
      }
    };
    if ($('reFollowPill')) $('reFollowPill').onclick = () => {
      window.ScoreCanvas?.recenter?.(true);
    };
    window.addEventListener('genmu:followchange', syncFollowUI);
    document.addEventListener('genmu:langchange', () => {
      syncViewButtons();
      applyUiMode(uiThemeMode, false);
      renderMixerDock();
      updatePhysicalHints();
      if ($('meter')) {
        $('meter').title = window.GenmuI18n?.getLang?.() === 'en' ? 'Click to edit time signature' : '点击修改小节拍号';
      }
      if (document.body.classList.contains('homing')) renderHomeLibrary();
      if (window.PracticeKit?.speedTrainer) PracticeKit.speedTrainer.updateBadge($('speedTrainerBadge'));
    });
    if ($('scoreZoom')) $('scoreZoom').onchange = e => {
      setScoreView({ zoom: (+e.target.value || 100) / 100 });
    };
    if ($('velocityLane')) $('velocityLane').onclick = () => {
      setScoreView({ showVelocity: !ScoreCanvas.getView().showVelocity });
    };
    if ($('openTimeSig')) $('openTimeSig').onclick = () => host.openTimeSig();
    if ($('meter')) {
      $('meter').style.cursor = 'pointer';
      $('meter').title = window.GenmuI18n?.getLang?.() === 'en' ? 'Click to edit time signature' : '点击修改小节拍号';
      $('meter').onclick = () => host.openTimeSig();
    }
    if ($('openTuning')) $('openTuning').onclick = () => host.openTuning();
    if ($('openBarCapo')) $('openBarCapo').onclick = () => host.openBarCapo();
    if ($('openSection')) $('openSection').onclick = () => host.openSection();
    if ($('openChord')) $('openChord').onclick = () => host.openChord();

    // Unified Reading Focus Mode (same white score, distractions hidden!)
    if ($('reading')) {
      $('reading').onclick = () => {
        if (document.body.classList.contains('homing')) setHomeView(false, { silent: true });
        if (document.body.classList.contains('showcasing')) window.setShowcaseView?.(false);
        const on = document.body.classList.toggle('scoreReading');
        $('homeViewBtn')?.setAttribute('aria-pressed', 'false');
        $('editView')?.setAttribute('aria-pressed', String(!on));
        $('reading').setAttribute('aria-pressed', String(on));
        redrawV2();
      };
    }
    if ($('editView')) {
      $('editView').onclick = () => {
        if (document.body.classList.contains('homing')) {
          hasOpenedScoreInSession = true;
          setHomeView(false);
        }
        if (document.body.classList.contains('showcasing')) window.setShowcaseView?.(false);
        if (document.body.classList.contains('scoreReading')) {
          document.body.classList.remove('scoreReading');
          $('editView').setAttribute('aria-pressed', 'true');
          $('reading')?.setAttribute('aria-pressed', 'false');
          redrawV2();
        }
      };
    }

    // Practice Controls: Metronome, Count-in, % Speed Presets, Speed Trainer
    if ($('metronomeBtn')) $('metronomeBtn').onclick = toggleMetronomeUI;
    if ($('countInBtn')) $('countInBtn').onclick = toggleCountInUI;
    if ($('openSpeedTrainer')) $('openSpeedTrainer').onclick = () => { closeOpenMenus(); openSpeedTrainerDialog(); };
    document.querySelectorAll('[data-speed-pct]').forEach(btn => {
      btn.onclick = () => {
        closeOpenMenus();
        const pct = +btn.dataset.speedPct || 100;
        if (window.PracticeKit?.speedTrainer) {
          PracticeKit.speedTrainer.applyPreset(project, pct, bpm => tempo(bpm));
          PracticeKit.speedTrainer.updateBadge($('speedTrainerBadge'));
        } else {
          tempo(Math.round((project.base || project.bpm) * pct / 100));
        }
      };
    });
    if ($('speedTrainerBadge') && window.PracticeKit?.speedTrainer) {
      PracticeKit.speedTrainer.mountBadge($('speedTrainerBadge'));
    }

    // Bottom Mixer Dock Controls
    if ($('mixerAddGuitar')) $('mixerAddGuitar').onclick = () => doAddTrack('guitar');
    if ($('mixerAddPerc')) $('mixerAddPerc').onclick = () => doAddTrack('percussion');
    if ($('mixerGrandBtn')) $('mixerGrandBtn').onclick = () => setScoreView({ grandScore: !ScoreCanvas.getView().grandScore });

    // Right Track Inspector Controls
    if ($('trackTuningPreset')) {
      const sel = $('trackTuningPreset');
      const list = tuningList();
      sel.replaceChildren();
      list.forEach((t, idx) => sel.add(new Option(t.name, String(idx))));
      sel.add(new Option('自定义调弦', 'custom'));
      sel.onchange = () => {
        const idx = +sel.value;
        if (Number.isNaN(idx) || !list[idx]) return;
        const preset = list[idx];
        change(() => {
          const tr = activeTrackOf(project);
          tr.tuning = [...preset.tuning];
          project.tuning = tr.tuning;
        }, false);
        if (typeof paintNeck === 'function') paintNeck();
      };
    }
    if ($('trackNameInput')) $('trackNameInput').onchange = e => {
      change(() => { activeTrackOf(project).name = e.target.value.trim() || '钢弦吉他'; }, false);
    };
    if ($('trackKindSelect')) $('trackKindSelect').onchange = e => {
      const k = e.target.value === 'percussion' ? 'percussion' : 'guitar';
      change(() => {
        const tr = activeTrackOf(project);
        tr.kind = k;
        if (k === 'percussion') { tr.withBody = true; tr.pmBass = true; project.withBody = true; project.pmBass = true; }
      }, false);
    };
    if ($('trackCapoInput')) $('trackCapoInput').onchange = e => {
      const v = clamp(Math.round(+e.target.value || 0), 0, 12);
      change(() => {
        const tr = activeTrackOf(project);
        tr.capo = v; delete tr.capos;
        project.capo = v; delete project.capos;
      }, false);
      if (typeof paintNeck === 'function') paintNeck();
    };
    if ($('trackVolRange')) {
      $('trackVolRange').oninput = e => {
        const v = +e.target.value;
        activeTrackOf(project).volume = v;
        range('trackVolRange', v);
        if ($('trackVolV')) $('trackVolV').value = v + '%';
        dirty = true; showSaveState();
        renderMixerDock();
      };
      $('trackVolRange').onchange = () => { if (running) start(); };
    }
    if ($('trackPanRange')) {
      $('trackPanRange').oninput = e => {
        const v = +e.target.value;
        const en = window.GenmuI18n?.getLang?.() === 'en';
        activeTrackOf(project).pan = v;
        $('trackPanRange').style.setProperty('--v', ((v + 100) / 2) + '%');
        if ($('trackPanV')) $('trackPanV').value = en
          ? (v === 0 ? 'Center C' : (v < 0 ? 'Left L' + Math.abs(v) : 'Right R' + v))
          : (v === 0 ? '居中 C' : (v < 0 ? '左 L' + Math.abs(v) : '右 R' + v));
        dirty = true; showSaveState();
        renderMixerDock();
      };
      $('trackPanRange').onchange = () => { if (running) start(); };
    }
    if ($('trackOpenTuningBtn')) $('trackOpenTuningBtn').onclick = () => host.openTuning();
    if ($('trackMidCapoBtn')) $('trackMidCapoBtn').onclick = () => host.openBarCapo();

    // Right Sound Presets
    document.querySelectorAll('[data-sound-preset]').forEach(btn => {
      btn.onclick = () => {
        const preset = SOUND_PRESETS[btn.dataset.soundPreset];
        if (!preset) return;
        change(() => Object.assign(project, preset.values), false);
        document.querySelectorAll('[data-sound-preset]').forEach(b => b.classList.toggle('on', b === btn));
        notify('已切换音色预设：' + preset.label);
      };
    });

    // Global Command Palette, Stand Pedal, Drag-and-Drop, Auto-Draft Crash Recovery
    if (window.CommandKit) {
      CommandKit.bindShortcut(host);
      CommandKit.autoDraft.bindAutoSave(host);
      CommandKit.autoDraft.checkRecovery(host);
    }
    if (window.StudioTools) {
      StudioTools.setHost(host);
      StudioTools.standMode.bindPedal(host);
    }
    if (window.PracticeKit?.bindDropZone) {
      PracticeKit.bindDropZone(file => importScoreFile(file));
    }

    // Override #save to use Smart In-Place Save (Tauri / File System Access / Blob)
    if ($('save')) $('save').onclick = () => saveScoreSmart();

    // First-principles white-paper dominance: initialize Pro Desktop Layout (left/right sidebars, bottom drawer collapsed = 0px!)
    loadLayoutPrefs();
    syncLayoutDOM(false);

    // Native desktop menu dismissal: click outside or press Escape to close <details class="menu">
    document.addEventListener('pointerdown', e => {
      document.querySelectorAll('details.menu[open]').forEach(d => {
        if (!d.contains(e.target)) d.open = false;
      });
    }, true);
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const openMenus = [...document.querySelectorAll('details.menu[open]')];
      if (!openMenus.length) return;
      openMenus.forEach(d => { d.open = false; });
      openMenus[0].querySelector('summary')?.focus();
      e.preventDefault();
    }, true);

    // Keep .viewSwitch aria-pressed, standLocked menu state & scoreReading state synchronized
    new MutationObserver(() => {
      const homing = document.body.classList.contains('homing');
      const showcasing = document.body.classList.contains('showcasing');
      if (showcasing && document.body.classList.contains('scoreReading')) {
        document.body.classList.remove('scoreReading');
        $('reading')?.setAttribute('aria-pressed', 'false');
      }
      $('homeViewBtn')?.setAttribute('aria-pressed', String(homing));
      $('showcaseBtn')?.setAttribute('aria-pressed', String(showcasing));
      if (!homing && !showcasing && !document.body.classList.contains('scoreReading')) {
        $('editView')?.setAttribute('aria-pressed', 'true');
      } else {
        $('editView')?.setAttribute('aria-pressed', 'false');
      }
      const locked = document.body.classList.contains('standLocked');
      if ($('toggleStandLock')) {
        $('toggleStandLock').classList.toggle('on', locked);
        $('toggleStandLock').setAttribute('aria-pressed', String(locked));
      }
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

    // Register i18n language switch command in Ctrl+K Command Palette
    if (window.CommandKit?.registerCommand && window.GenmuI18n) {
      CommandKit.registerCommand({
        id: 'lang-toggle',
        cat: '界面与语言',
        enCat: 'Interface & Language',
        label: '切换界面语言 (中文 / English)',
        enLabel: 'Switch Interface Language (中文 / English)',
        keywords: 'language english chinese i18n en zh 语言 英文 中文',
        run: () => {
          GenmuI18n.toggleLang();
          redrawV2();
          GenmuI18n.applyDOM();
        }
      });
    }

    // Bind Home Workbench & apply user startup preference (default: clean Studio Home!)
    bindHomeWorkbench();

    // Initial full paint of score engine in background so switching to Edit is instantaneous
    redrawV2();

    let startupPref = 'home';
    try { startupPref = localStorage.getItem(STARTUP_MODE_KEY) || 'home'; } catch (_) {}
    if (startupPref === 'recent' && window.PracticeKit?.recent?.list) {
      setHomeView(true);
      window.PracticeKit.recent.list({ limit: 1 }).then(async rows => {
        if (hasOpenedScoreInSession) return;
        if (rows?.length) {
          const data = await window.PracticeKit.recent.load(rows[0].id);
          if (data && !hasOpenedScoreInSession) {
            host.openProject(data);
            return;
          }
        }
      }).catch(() => {});
    } else {
      setHomeView(true);
    }

    // Tauri desktop launch-file handoff (double-click .gp / .genmu.json in OS Explorer bypasses Home)
    if (window.GenmuDesktop?.consumeLaunchFile) {
      window.GenmuDesktop.consumeLaunchFile(file => importScoreFile(file));
    }
  }

  // Defer one microtask so app.js / studio.js / tabs.js / showcase.js finish initial bindings cleanly
  initWorkspaceV2();
})();
