/* Genmu Workspace — Theme/Layout Controller, Mixer Dock, Track Inspector & Home Workbench */
;(function (global) {
  'use strict';

  const W = (global.__genmuWorkspace = global.__genmuWorkspace || {});
  const S = W.state;
  const {
    UI_MODE_KEY, LAYOUT_KEY, STARTUP_MODE_KEY, DRAWER_TABS,
    escapeHtml, safeHexColor,
  } = W;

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
    S.uiThemeMode = ['dark', 'light', 'system'].includes(mode) ? mode : 'dark';
    if (persist) {
      try { localStorage.setItem(UI_MODE_KEY, S.uiThemeMode); } catch (_) {}
    }
    const resolved = resolveUiTheme(S.uiThemeMode);
    if (window.ScoreCanvas) {
      const cur = ScoreCanvas.getTheme();
      ScoreCanvas.setTheme({ ui: resolved, paper: cur.paper });
    } else {
      document.documentElement.dataset.uiTheme = resolved;
    }
    const btn = $('uiThemeBtn');
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (btn) {
      const lbl = S.uiThemeMode === 'dark' ? '界面主题：暗' : S.uiThemeMode === 'light' ? '界面主题：亮' : '界面主题：自动';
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
    let hasSaved = false;
    try {
      const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        hasSaved = true;
        if (typeof raw.leftOpen === 'boolean') S.layoutState.leftOpen = raw.leftOpen;
        if (typeof raw.rightOpen === 'boolean') S.layoutState.rightOpen = raw.rightOpen;
        if (DRAWER_TABS.includes(raw.lastDrawerTab)) S.layoutState.lastDrawerTab = raw.lastDrawerTab;
      }
    } catch (_) {}
    // On coarse-pointer tablets/phones with no explicit layout override, collapse the right
    // inspector by default so the white-paper score gets maximum horizontal canvas space.
    if (!hasSaved && window.matchMedia?.('(pointer: coarse)')?.matches && window.innerWidth <= 1280) {
      S.layoutState.rightOpen = false;
    }
    S.layoutState.drawerTab = null; // Always start collapsed on boot for canvas-first workspace
  }

  function saveLayoutPrefs() {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify({
        leftOpen: S.layoutState.leftOpen,
        rightOpen: S.layoutState.rightOpen,
        lastDrawerTab: S.layoutState.lastDrawerTab
      }));
    } catch (_) {}
  }

  function syncLayoutDOM(triggerResize = false) {
    const pal = $('gtpPalette');
    const insp = $('rightInspector') || document.querySelector('aside.panel');
    const drawer = $('bottomDrawer');
    const activeTab = S.layoutState.drawerTab;
    const isDrawerOpen = DRAWER_TABS.includes(activeTab);

    if (pal) pal.hidden = !S.layoutState.leftOpen;
    if (insp) insp.hidden = !S.layoutState.rightOpen;
    document.body.classList.toggle('hideLeftPal', !S.layoutState.leftOpen);
    document.body.classList.toggle('hideRightInsp', !S.layoutState.rightOpen);
    document.body.classList.toggle('drawerOpen', isDrawerOpen);

    const btnL = $('toggleLeftPal');
    if (btnL) {
      btnL.setAttribute('aria-pressed', String(S.layoutState.leftOpen));
      btnL.classList.toggle('on', S.layoutState.leftOpen);
    }
    const btnR = $('toggleRightInsp');
    if (btnR) {
      btnR.setAttribute('aria-pressed', String(S.layoutState.rightOpen));
      btnR.classList.toggle('on', S.layoutState.rightOpen);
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

    const boardEl = document.querySelector('.board');
    if (boardEl) {
      boardEl.classList.remove('folded');
      $('foldBoard')?.setAttribute('aria-expanded', String(activeTab === 'fretboard'));
    }

    S.audioSyncVisible = activeTab === 'audiosync';
    const syncDock = $('audioSyncDock');
    if (syncDock) {
      syncDock.hidden = !S.audioSyncVisible;
      if (S.audioSyncVisible && !syncDock.dataset.mounted && window.StudioTools?.audioSync) {
        StudioTools.audioSync.mountBar(syncDock, W.host);
        syncDock.dataset.mounted = '1';
      }
    }
    if ($('toggleAudioSync')) {
      $('toggleAudioSync').classList.toggle('on', S.audioSyncVisible);
      $('toggleAudioSync').setAttribute('aria-pressed', String(S.audioSyncVisible));
    }

    if (isDrawerOpen) {
      if (activeTab === 'overview') {
        requestAnimationFrame(() => {
          if (typeof paintOverview === 'function') paintOverview();
          if (typeof clock === 'function' && (typeof running !== 'boolean' || !running)) clock(nowAt());
        });
      } else if (activeTab === 'mixer') {
        W.renderMixerDock();
      } else if (activeTab === 'fretboard') {
        requestAnimationFrame(() => {
          if (typeof paintNeck === 'function') paintNeck();
        });
      }
    }

    if (triggerResize) {
      requestAnimationFrame(() => {
        if (S.scoreMounted && window.ScoreCanvas) W.redrawV2();
      });
    }
  }

  const GenmuLayout = {
    toggleLeft(force) {
      const next = typeof force === 'boolean' ? force : !S.layoutState.leftOpen;
      S.layoutState.leftOpen = next;
      saveLayoutPrefs();
      syncLayoutDOM(true);
      return next;
    },
    toggleRight(force) {
      const next = typeof force === 'boolean' ? force : !S.layoutState.rightOpen;
      S.layoutState.rightOpen = next;
      saveLayoutPrefs();
      syncLayoutDOM(true);
      return next;
    },
    openDrawer(tab, opts) {
      const target = DRAWER_TABS.includes(tab) ? tab : (S.layoutState.lastDrawerTab || 'overview');
      if (!opts?.forceOpen && S.layoutState.drawerTab === target) {
        return GenmuLayout.closeDrawer();
      }
      S.layoutState.drawerTab = target;
      S.layoutState.lastDrawerTab = target;
      saveLayoutPrefs();
      syncLayoutDOM(false);
      return target;
    },
    closeDrawer() {
      S.layoutState.drawerTab = null;
      syncLayoutDOM(false);
      return null;
    },
    toggleDrawer(force) {
      if (typeof force === 'boolean') {
        return force ? GenmuLayout.openDrawer(S.layoutState.lastDrawerTab || 'overview', { forceOpen: true }) : GenmuLayout.closeDrawer();
      }
      if (S.layoutState.drawerTab) return GenmuLayout.closeDrawer();
      return GenmuLayout.openDrawer(S.layoutState.lastDrawerTab || 'overview', { forceOpen: true });
    },
    getState() {
      return {
        leftOpen: S.layoutState.leftOpen,
        rightOpen: S.layoutState.rightOpen,
        drawerTab: S.layoutState.drawerTab,
        lastDrawerTab: S.layoutState.lastDrawerTab
      };
    }
  };
  window.GenmuLayout = GenmuLayout;


  // ---- Percussion Track Click Editing (4-lane pure acoustic guitar body percussion) ----
  function togglePercussionLane(barIdx, x, laneIdx) {
    const lane = clamp(laneIdx, 0, 3);
    const type = percussionLanes[lane];
    change(() => {
      const b = project.bars[barIdx];
      if (!b) return;
      const hits = (b.hits || []).filter(h => h[0] === x);
      const existingIdx = hits.indexOf(percussionHitAt(b, x, lane));
      if (existingIdx >= 0) {
        hits.splice(existingIdx, 1);
      } else {
        const defaultHit = type === 'pm' ? [x, 82, 'pm', 2, 0]
          : type === 'slap' ? [x, 78, 'slap', 3, 1]
          : type === 'tap' ? [x, 68, 'tap', 3, 2]
          : [x, 80, 'body', 0, 1];
        hits.push(defaultHit);
      }
      replaceHitsAt(b, x, hits, step);
      project.withBody = true;
    }, false);
    audition(column(), true);
  }

  // ---- Track Management & Bottom Mixer Dock ----
  function doSelectTrack(idx) {
    if (typeof ensureMultiTrack !== 'function') return;
    ensureMultiTrack(project);
    const nextIdx = clamp(idx, 0, project.tracks.length - 1);
    if (nextIdx === project.activeTrack) return;
    const wasRunning = running;
    selectTrack(project, nextIdx);
    S.selection = null;
    window.genmuFretInput?.clearPending?.();
    window.GTPEditor?.resetDigitBuffer?.();
    const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
    pos = { i: clamp(pos.i, 0, project.bars.length - 1), x: pos.x, s: clamp(pos.s, 0, tr?.kind === 'percussion' ? 3 : 5) };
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
      S.selection = null;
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
          S.selection = null;
        }, false);
        if (typeof paintNeck === 'function') paintNeck();
      }
    );
  }

  function syncBipolarPanEl(el, val) {
    if (!el) return;
    const v = Math.max(-100, Math.min(100, Number(val) || 0));
    const l = v < 0 ? (50 + v / 2) : 50;
    const r = v > 0 ? (50 + v / 2) : 50;
    el.style.setProperty('--pan-l', l + '%');
    el.style.setProperty('--pan-r', r + '%');
    el.dataset.panSide = v < 0 ? 'L' : v > 0 ? 'R' : 'C';
  }

  function renderMixerDock() {
    const list = $('mixerTracks');
    if (!list) return;
    if (typeof ensureMultiTrack === 'function') ensureMultiTrack(project);
    const tracks = project.tracks || [];
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const t = s => window.GenmuI18n?.t ? GenmuI18n.t(s) : s;
    const countText = en ? (tracks.length + (tracks.length === 1 ? ' Track' : ' Tracks')) : (tracks.length + ' 轨');
    const dockCountEl = $('mixerDockCount');
    if (dockCountEl) dockCountEl.textContent = countText;
    const tabBadge = $('drawerMixerBadge');
    if (tabBadge) tabBadge.textContent = String(tracks.length);
    const offCol = getComputedStyle(document.documentElement).getPropertyValue('--ui-meter-off').trim() || '#30373e';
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

      const meterCvs = document.createElement('canvas');
      meterCvs.className = 'trackMeterCanvas';
      meterCvs.width = 72;
      meterCvs.height = 10;
      meterCvs.dataset.trackMeter = String(ti);
      meterCvs.setAttribute('aria-label', nameEl.textContent + ' ' + (en ? 'Level' : '电平'));
      if (typeof drawTrackMeterCanvas === 'function') {
        drawTrackMeterCanvas(meterCvs, preview?.trackAnalysers?.get(ti)?.peak || 0, offCol);
      }

      const volWrap = document.createElement('label');
      volWrap.className = 'trackControl trackVolControl';
      volWrap.onclick = e => e.stopPropagation();
      const volIn = document.createElement('input');
      volIn.type = 'range'; volIn.min = '0'; volIn.max = '100'; volIn.value = String(tr.volume ?? 85);
      volIn.style.setProperty('--v', (tr.volume ?? 85) + '%');
      volIn.setAttribute('aria-label', nameEl.textContent + ' ' + t('音量'));
      const volOut = document.createElement('output');
      volOut.textContent = String(tr.volume ?? 85);
      volIn.oninput = () => {
        tr.volume = +volIn.value;
        volIn.style.setProperty('--v', tr.volume + '%');
        volOut.textContent = volIn.value;
        scoreTabs?.markEdited?.();
        dirty = true; showSaveState();
        if (window.CommandKit?.autoDraft) CommandKit.autoDraft.schedule(project, { skipEditBump: true });
      };
      volIn.onchange = () => { if (running) start(); };
      volWrap.append(document.createTextNode(t('音量')), volIn, volOut);

      const panWrap = document.createElement('label');
      panWrap.className = 'trackControl trackPanControl';
      panWrap.onclick = e => e.stopPropagation();
      const panTrack = document.createElement('span');
      panTrack.className = 'panTrackWrap';
      const panIn = document.createElement('input');
      panIn.type = 'range'; panIn.min = '-100'; panIn.max = '100'; panIn.value = String(tr.pan ?? 0);
      panIn.className = 'bipolarPan';
      panIn.title = en ? 'Double-click to center (C)' : '双击归中 (C)';
      syncBipolarPanEl(panIn, tr.pan ?? 0);
      panIn.setAttribute('aria-label', nameEl.textContent + ' ' + t('声像'));
      const panOut = document.createElement('output');
      const fmtPan = v => v === 0 ? 'C' : (v < 0 ? 'L' + Math.abs(v) : 'R' + v);
      panOut.textContent = fmtPan(tr.pan ?? 0);
      panIn.oninput = () => {
        tr.pan = +panIn.value;
        syncBipolarPanEl(panIn, tr.pan);
        panOut.textContent = fmtPan(tr.pan);
        scoreTabs?.markEdited?.();
        dirty = true; showSaveState();
        if (window.CommandKit?.autoDraft) CommandKit.autoDraft.schedule(project, { skipEditBump: true });
      };
      panIn.ondblclick = () => {
        panIn.value = '0';
        panIn.dispatchEvent(new Event('input', { bubbles: true }));
        panIn.dispatchEvent(new Event('change', { bubbles: true }));
      };
      panIn.onchange = () => { if (running) start(); };
      panTrack.append(panIn);
      panWrap.append(document.createTextNode(t('声像')), panTrack, panOut);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon trackDelBtn';
      delBtn.title = t('删除轨道');
      delBtn.textContent = '×';
      delBtn.disabled = tracks.length <= 1;
      delBtn.onclick = e => { e.stopPropagation(); doRemoveTrack(ti); };

      row.onclick = () => doSelectTrack(ti);
      row.append(sw, meta, tunePill, meterCvs, ms, volWrap, panWrap, delBtn);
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
      syncBipolarPanEl($('trackPanRange'), pVal);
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
      const effTuning = typeof effectiveTuningAt === 'function'
        ? effectiveTuningAt(tr, pos.i, pos.x, { settled: true })
        : (tr.tuning || std);
      const pegChanged = !isPerc && effTuning.join(',') !== (tr.tuning || std).join(',');
      $('trackTuningDisplay').textContent = isPerc
        ? (en ? 'Guitar Body Perc (PM / Body / Slap / Tap)' : '吉他琴箱打击乐（PM / 琴箱 / 拍弦 / 面板）')
        : effTuning.map(pitch).reverse().join(' ') + (pegChanged ? (en ? ' (Peg)' : '（拧弦）') : '') + (baseLbl ? '  ·  ' + baseLbl : '');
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
    if ($('trackAcousticsBlock')) {
      $('trackAcousticsBlock').hidden = isPerc;
      if (!isPerc) {
        const ac = typeof acousticsValues === 'function'
          ? acousticsValues(tr.acoustics)
          : { bodyPreset: 'neutral', bodyWarmth: 50, topBrightness: 50, airResonance: 50, stringCoupling: 50 };
        if ($('acousticsPreset')) $('acousticsPreset').value = ac.bodyPreset;
        if ($('acBodyWarmth')) range('acBodyWarmth', ac.bodyWarmth);
        if ($('acTopBrightness')) range('acTopBrightness', ac.topBrightness);
        if ($('acAirResonance')) range('acAirResonance', ac.airResonance);
        if ($('acStringCoupling')) range('acStringCoupling', ac.stringCoupling);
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
    if (typeof window.__genmuSyncReadingHud === 'function') window.__genmuSyncReadingHud();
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
      W.GenmuLayout.openDrawer('audiosync', { forceOpen: true });
    } else if (force === false) {
      if (S.layoutState.drawerTab === 'audiosync') W.GenmuLayout.closeDrawer();
    } else {
      W.GenmuLayout.openDrawer('audiosync');
    }
  }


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

  const homePreviewCache = new Map();
  const homePreviewPending = new Set();
  const HOME_PREVIEW_MAX = 64;

  function cacheHomePreview(key, svg) {
    if (!key || !svg) return;
    if (homePreviewCache.has(key)) homePreviewCache.delete(key);
    homePreviewCache.set(key, svg);
    while (homePreviewCache.size > HOME_PREVIEW_MAX) {
      const oldest = homePreviewCache.keys().next().value;
      if (oldest == null) break;
      homePreviewCache.delete(oldest);
    }
  }

  function makeStaffSkeletonSvg() {
    return `<svg class="hmMiniScoreSvg hmMiniSkeleton" viewBox="0 0 540 126" fill="none" aria-hidden="true">
      <path d="M8 18h524M8 29h524M8 40h524M8 51h524M8 62h524M8 73h524" stroke="var(--ui-border-strong)" stroke-opacity="0.45" stroke-width="0.9"/>
      <path d="M8 18v55M280 18v55M532 18v55" stroke="var(--ui-border-strong)" stroke-opacity="0.55" stroke-width="1.2"/>
    </svg>`;
  }

  function hydrateQuickCardPreviews() {
    if (!window.ScoreCanvas?.renderPreviewSVG) return;
    const styleKey = ScoreCanvas.getView?.().notationStyle || 'standard';
    const starters = {
      blank: () => { const p = blank(); p.bars = [bar(4, 4), bar(4, 4)]; if (p.tracks?.[0]) p.tracks[0].bars = p.bars; return p; },
      dadgad: () => createDadgadTemplate(),
      demo: () => (typeof example === 'function' ? example() : null),
      duo: () => (typeof exampleDuo === 'function' ? exampleDuo() : null),
    };
    document.querySelectorAll('#homeView .hmQuickCard[data-hm-act]').forEach(card => {
      const act = card.dataset.hmAct;
      const factory = starters[act];
      if (!factory) return;
      const cacheKey = `quick:${act}::${styleKey}`;
      let svg = homePreviewCache.get(cacheKey);
      if (!svg) {
        try {
          const proj = factory();
          if (proj) svg = ScoreCanvas.renderPreviewSVG(proj, { maxBars: 2 });
          if (svg) cacheHomePreview(cacheKey, svg);
        } catch (_) {}
      }
      if (!svg) return;
      let thumb = card.querySelector('.hmQuickThumb');
      if (!thumb) {
        thumb = document.createElement('div');
        thumb.className = 'hmQuickThumb';
        card.append(thumb);
      }
      thumb.innerHTML = svg;
    });
  }

  function queueHomeCardPreview(row, cacheKey) {
    if (homePreviewPending.has(cacheKey) || !window.ScoreCanvas?.renderPreviewSVG) return;
    const recentApi = window.PracticeKit?.recent;
    if (!recentApi || typeof recentApi.load !== 'function') return;
    homePreviewPending.add(cacheKey);
    recentApi.load(row.id).then(loaded => {
      if (!loaded) return;
      const svg = ScoreCanvas.renderPreviewSVG(loaded, { maxBars: 2 });
      if (!svg) return;
      cacheHomePreview(cacheKey, svg);
      const grid = $('hmLibGrid');
      if (!grid || !grid.isConnected) return;
      const cards = grid.querySelectorAll('.hmScoreCard');
      for (const card of cards) {
        if (card.dataset.hmId === String(row.id) && card.dataset.hmPrevKey === cacheKey) {
          const thumb = card.querySelector('.hmCardThumb');
          if (thumb) thumb.innerHTML = svg;
          break;
        }
      }
    }).catch(() => {}).finally(() => {
      homePreviewPending.delete(cacheKey);
    });
  }

  function paintHomeCards() {
    hydrateQuickCardPreviews();
    const grid = $('hmLibGrid');
    const dropZone = $('hmDropZone');
    const countEl = $('hmLibCount');
    if (!grid) return;
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const esc = escapeHtml;
    const q = ($('hmSearch')?.value || '').trim().toLowerCase();
    const sortMode = $('hmSort')?.value || 'recent';
    const styleKey = window.ScoreCanvas?.getView?.().notationStyle || 'standard';

    let rows = [...S.homeRowsCache];
    if (q) {
      rows = rows.filter(r => String(r.title || '').toLowerCase().includes(q) || String(r.fileName || '').toLowerCase().includes(q));
    }
    if (sortMode === 'title') {
      rows.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), en ? 'en' : 'zh-CN'));
    } else {
      rows.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    }

    if (countEl) {
      countEl.textContent = S.homeRowsCache.length
        ? (en ? `${S.homeRowsCache.length} score${S.homeRowsCache.length > 1 ? 's' : ''}` : `${S.homeRowsCache.length} 首`)
        : '';
    }

    if (!S.homeRowsCache.length) {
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

    const skeletonSvg = makeStaffSkeletonSvg();
    const pendingToLoad = [];

    grid.innerHTML = rows.map(r => {
      const title = r.title || (en ? 'Untitled' : '未命名曲谱');
      const meta = en
        ? `${r.barsCount || 0} bars · ${r.tracksCount || 1} ${(r.tracksCount || 1) === 1 ? 'track' : 'tracks'}`
        : `${r.barsCount || 0} 小节 · ${r.tracksCount || 1} 轨`;
      const when = fmtHomeRelTime(r.updatedAt, en);
      const cacheKey = `${r.id}::${r.updatedAt || 0}::${styleKey}`;
      const cachedSvg = homePreviewCache.get(cacheKey);
      if (!cachedSvg) pendingToLoad.push([r, cacheKey]);
      return `<div class="hmScoreCard" data-hm-id="${esc(r.id)}" data-hm-prev-key="${esc(cacheKey)}" role="button" tabindex="0">
        <div class="hmCardThumb">${cachedSvg || skeletonSvg}</div>
        <div class="hmCardTitle" title="${esc(title)}">${esc(title)}</div>
        <div class="hmCardMeta"><span>${esc(meta)}</span><span>${esc(when)}</span></div>
        <button type="button" class="hmCardDel" data-hm-del="${esc(r.id)}" title="${en ? 'Remove from library' : '从曲谱库删除'}" aria-label="${en ? 'Remove' : '移除'}">×</button>
      </div>`;
    }).join('');

    for (const [row, cacheKey] of pendingToLoad) {
      queueHomeCardPreview(row, cacheKey);
    }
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
      $('hmContinueBtn').hidden = !S.hasOpenedScoreInSession;
    }

    if (!recentApi || typeof recentApi.list !== 'function') {
      S.homeRowsCache = [];
      paintHomeCards();
      return;
    }
    try {
      S.homeRowsCache = await recentApi.list();
    } catch (_) {
      S.homeRowsCache = [];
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
          requestAnimationFrame(() => W.redrawV2());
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
    if ($('hmNewBtn')) $('hmNewBtn').onclick = () => W.host.openProject(blank());
    if ($('hmImportBtn')) $('hmImportBtn').onclick = () => W.host.openFilePicker();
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
        if (act === 'blank') W.host.openProject(blank());
        else if (act === 'dadgad') W.host.openProject(createDadgadTemplate());
        else if (act === 'demo') W.host.openProject(example());
        else if (act === 'duo' && typeof exampleDuo === 'function') W.host.openProject(exampleDuo());
        else if (act === 'showcase') {
          setHomeView(false, { silent: true });
          W.host.openShowcase();
        }
      };
    });

    const openLibEntry = async id => {
      const en = window.GenmuI18n?.getLang?.() === 'en';
      const data = await window.PracticeKit?.recent?.load?.(id);
      if (data) {
        W.host.openProject(data);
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
          const row = S.homeRowsCache.find(r => r.id === delId);
          const en = window.GenmuI18n?.getLang?.() === 'en';
          const title = escapeHtml(row?.title || (en ? 'Untitled' : '未命名曲谱'));
          dialog(
            en ? 'Remove from Library?' : '从曲谱库移除？',
            en
              ? `<p>Remove "<b>${title}</b>" from your local library?</p>`
              : `<p>确定将「<b>${title}</b>」从本地曲谱库中移除吗？</p>`,
            en ? 'Remove' : '移除',
            async () => {
              try {
                await window.PracticeKit?.recent?.remove?.(delId);
              } catch (err) {
                notify((en ? 'Failed to remove score: ' : '移除曲谱失败：') + (err?.message || String(err)));
              }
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
      dropZone.onclick = () => W.host.openFilePicker();
      dropZone.onkeydown = ev => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          W.host.openFilePicker();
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
        if (f) W.importScoreFile(f);
      });
    }
  }


  Object.assign(W, {
    SOUND_PRESETS,
    resolveUiTheme, applyUiMode, applyPaperTheme, closeOpenMenus,
    loadLayoutPrefs, saveLayoutPrefs, syncLayoutDOM, GenmuLayout,
    togglePercussionLane, doSelectTrack, doAddTrack, doRemoveTrack,
    syncBipolarPanEl, renderMixerDock, tuningList, syncTrackInspector,
    setScoreView, syncViewButtons, syncFollowUI,
    toggleMetronomeUI, toggleCountInUI, openSpeedTrainerDialog, toggleAudioSyncDock,
    updatePhysicalHints,
    fmtHomeRelTime, createDadgadTemplate, cacheHomePreview, makeStaffSkeletonSvg,
    hydrateQuickCardPreviews, queueHomeCardPreview, paintHomeCards,
    renderHomeLibrary, setHomeView, bindHomeWorkbench,
  });
})(typeof window !== 'undefined' ? window : globalThis);
