/* Genmu Workspace — Unified Coordinator Facade (window.__v2Redraw, __gtpHost, initWorkspaceV2) */
;(function (global) {
  'use strict';

  const W = (global.__genmuWorkspace = global.__genmuWorkspace || {});
  const S = W.state;
  const {
    UI_MODE_KEY, STARTUP_MODE_KEY,
    escapeHtml, safeHexColor,
    togglePercussionLane, syncBipolarPanEl, tuningList,
  } = W;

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
    getSelection: () => S.selection,
    setSelection: sel => {
      S.selection = sel;
      if (S.scoreMounted && window.ScoreCanvas) ScoreCanvas.updateCursor(pos, S.selection);
    },
    getRegion: () => region,
    setRegion: r => setRegion(r),
    change: (fn, editBeat = true) => {
      change(fn, editBeat);
      if (window.CommandKit?.autoDraft) CommandKit.autoDraft.schedule(project);
    },
    put: f => {
      const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
      if (f != null && tr && tr.kind === 'percussion') {
        togglePercussionLane(pos.i, pos.x, pos.s);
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
      if (S.scoreMounted && window.ScoreCanvas) ScoreCanvas.updateCursor(pos, S.selection);
    },
    move: (dx, ds) => {
      S.selection = null;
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
      scoreTabs.open(p, aliasOrOpts || '');
      S.hasOpenedScoreInSession = true;
      W.setHomeView(false);
      const isObj = aliasOrOpts && typeof aliasOrOpts === 'object';
      if (window.PracticeKit?.recent && !(isObj && (aliasOrOpts.recovered || aliasOrOpts.skipRecent))) {
        PracticeKit.recent.save(p).catch(() => {});
      }
    },
    openFilePicker: () => $('open')?.click(),
    importFile: file => window.importScoreFile?.(file),
    saveInPlace: () => W.saveScoreSmart(),
    exportWavMix: () => $('export')?.click(),
    exportStems: () => window.CommandKit?.exportStemsDialog?.(host),
    exportGP: () => W.doExportGP(),
    exportMusicXML: () => W.doExportMusicXML(),
    exportMidi: () => W.doExportMidi(),
    locateProblem: dir => window.locateProblem?.(dir),
    openProblemsDialog: () => window.openProblemsDialog?.(),
    printScore: () => window.ScoreCanvas ? ScoreCanvas.print() : window.print(),
    setUiTheme: m => W.applyUiMode(m),
    setPaperTheme: p => W.applyPaperTheme(p),
    setView: patch => W.setScoreView(patch),
    openTuner: () => window.StudioTools?.openTuner?.(host),
    toggleAudioSync: () => W.toggleAudioSyncDock(),
    openCreator: () => window.StudioTools?.openCreatorStudio?.(host),
    toggleStandLock: () => window.StudioTools?.standMode?.toggleLock?.(),
    openWelcome: () => W.setHomeView(true),
    openHome: () => W.setHomeView(true),
    openShowcase: () => window.setShowcaseView?.(true),
    switchTrack: idx => W.doSelectTrack(idx),
    addGuitarTrack: () => W.doAddTrack('guitar'),
    addPercTrack: () => W.doAddTrack('percussion'),
    openTimeSig: () => window.GTPEditor?.openTimeSigDialog?.(host),
    openTuning: () => window.GTPEditor?.openTuningDialog?.(host),
    openBarCapo: () => window.GTPEditor?.openBarCapoDialog?.(host),
    openSection: () => window.GTPEditor?.openSectionDialog?.(host),
    openChord: () => window.GTPEditor?.openChordDialog?.(host),
    setTempo: bpm => tempo(bpm),
    toggleMetronome: () => W.toggleMetronomeUI(),
    toggleCountIn: () => W.toggleCountInUI(),
    openSpeedTrainer: () => W.openSpeedTrainerDialog(),
    getPlayState: () => ({
      running,
      paused,
      time: running && Number.isFinite(zero) ? Math.max(0, audio.currentTime - zero) : (paused ?? nowAt()),
      speedRatio: (project.bpm || 86) / (project.base || project.bpm || 86)
    }),
    getAudioContext: () => { context(); return { audio, preview }; },
    beginSave: tabId => scoreTabs?.beginSave?.(tabId) || null,
    commitSave: (token, savedJson) => scoreTabs?.commitSave?.(token, savedJson) || null,
    abortSave: token => scoreTabs?.abortSave?.(token),
    markSaved: (opts = {}) => {
      const tok = opts.saveToken || scoreTabs?.beginSave?.(opts.tabId);
      if (!tok) return;
      const jsonText = typeof opts.jsonText === 'string' ? opts.jsonText : tok.jsonText;
      const committed = scoreTabs?.commitSave?.(tok, jsonText);
      const isCommitted = Boolean(committed && committed.committed && !committed.stale);
      const isClean = Boolean(isCommitted && committed.clean);
      if (isClean && window.CommandKit?.autoDraft) {
        CommandKit.autoDraft.clear(tok.tabId).catch(() => {});
      }
      if (isCommitted && window.PracticeKit?.recent) {
        PracticeKit.recent.save(JSON.parse(jsonText), { id: tok.project?.scoreId }).catch(() => {});
      }
    },
    getTabId: () => scoreTabs?.getActiveId?.() || ('fallback:' + (project?.scoreId || project?.title || 'untitled')),
    getActiveTabKey: () => scoreTabs?.getActiveId?.() || ('fallback:' + (project?.scoreId || project?.title || 'untitled'))
  };
  window.__gtpHost = host;


  W.host = host;

  // ---- Sync Hooks Called by app.js ----
  function redrawV2() {
    if (!S.scoreMounted || !window.ScoreCanvas) return;
    if (typeof syncActiveTrack === 'function') syncActiveTrack(project);
    ScoreCanvas.render(project, tm, {
      pos,
      selection: S.selection,
      step,
      running,
      parts,
      scoreVoices
    });
    W.renderMixerDock();
    W.syncViewButtons();
    if (window.GTPEditor?.syncPalette) GTPEditor.syncPalette(host);
    W.updatePhysicalHints();
    if (window.GenmuI18n?.getLang() === 'en') GenmuI18n.applyDOM();
  }

  function refreshV2() {
    if (S.scoreMounted && window.ScoreCanvas) ScoreCanvas.updateCursor(pos, S.selection);
    if (window.GTPEditor?.syncPalette) GTPEditor.syncPalette(host);
    W.syncTrackInspector();
    W.updatePhysicalHints();
  }

  function followV2(i, x, force = false) {
    if (S.scoreMounted && window.ScoreCanvas) ScoreCanvas.followPlayback(i, x, force);
  }

  window.__v2Redraw = redrawV2;
  window.__v2Refresh = refreshV2;
  window.__v2Follow = followV2;
  window.__v2Save = W.saveScoreSmart;
  W.redrawV2 = redrawV2;
  W.refreshV2 = refreshV2;
  W.followV2 = followV2;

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
    let touchMenuEl = null;
    function isStandLocked() {
      return document.body.classList.contains('standLocked');
    }
    function isScoreReadLocked() {
      const cl = document.body.classList;
      return cl.contains('scoreReading') || cl.contains('reading') || cl.contains('standLocked');
    }
    function closeTouchMenu() {
      if (touchMenuEl) {
        touchMenuEl.hidden = true;
      }
    }
    function openTouchContextMenu(trackIdx, barIdx, x, s, clientX, clientY) {
      if (isScoreReadLocked()) return;
      if (typeof trackIdx === 'number' && project.tracks && trackIdx !== project.activeTrack) {
        selectTrack(project, trackIdx);
      }
      const existingNorm = window.GTPEditor?.normSelection?.(S.selection);
      if (existingNorm) {
        const inside = (barIdx > existingNorm.fromBar || (barIdx === existingNorm.fromBar && x >= existingNorm.fromX))
          && (barIdx < existingNorm.toBar || (barIdx === existingNorm.toBar && x <= existingNorm.toX));
        if (!inside) S.selection = null;
      }
      const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
      selectCell(barIdx, x, clamp(s, 0, tr?.kind === 'percussion' ? 3 : 5));

      if (!touchMenuEl) {
        touchMenuEl = document.createElement('div');
        touchMenuEl.id = 'gtpTouchMenu';
        touchMenuEl.className = 'gtpTouchMenu';
        touchMenuEl.setAttribute('role', 'menu');
        document.body.appendChild(touchMenuEl);
        touchMenuEl.addEventListener('pointerdown', ev => ev.stopPropagation());
        document.addEventListener('pointerdown', ev => {
          if (touchMenuEl && !touchMenuEl.hidden && !touchMenuEl.contains(ev.target)) closeTouchMenu();
        }, true);
        window.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeTouchMenu(); }, true);
        $('scoreViewport')?.addEventListener('scroll', closeTouchMenu, { passive: true });
      }
      const en = window.GenmuI18n?.getLang?.() === 'en';
      const isPerc = tr?.kind === 'percussion';
      touchMenuEl.innerHTML = `
        <button type="button" role="menuitem" data-tm="erase">${en ? 'Erase' : '擦除'}</button>
        <button type="button" role="menuitem" data-tm="range">${en ? 'Range Select' : '区间选择'}</button>
        <button type="button" role="menuitem" data-tm="loop">${en ? 'Loop Here' : '循环此段'}</button>
        ${isPerc ? '' : `<button type="button" role="menuitem" data-tm="dead">${en ? 'Dead ×' : '闷音 ×'}</button>`}
        <button type="button" role="menuitem" data-tm="insp">${en ? 'Inspector' : '属性'}</button>
      `;
      touchMenuEl.onclick = ev => {
        const btn = ev.target.closest('[data-tm]');
        if (!btn) return;
        const act = btn.dataset.tm;
        closeTouchMenu();
        if (isScoreReadLocked() && (act === 'erase' || act === 'dead' || act === 'range')) return;
        if (act === 'erase') {
          if (window.genmuFretInput?.erase) window.genmuFretInput.erase();
          else put(null);
        } else if (act === 'range') {
          const next = !window.GTPEditor?.isTouchRangeMode?.();
          window.GTPEditor?.setTouchRangeMode?.(next);
          notify(en ? (next ? 'Range select active — tap end beat' : 'Range select off') : (next ? '已设区间起点 — 点击结束拍点完成框选' : '已关闭框选'));
        } else if (act === 'loop') {
          const norm = window.GTPEditor?.normSelection?.(S.selection);
          const lo = norm ? Math.min(norm.fromBar, norm.toBar) : barIdx;
          const hi = norm ? Math.max(norm.fromBar, norm.toBar) + 1 : barIdx + 1;
          if (typeof setRegion === 'function') setRegion({ lo, hi });
          if (typeof loop !== 'undefined' && !loop) $('loop')?.click();
          notify(en ? `Looping Bar ${lo + 1}${hi - lo > 1 ? `–${hi}` : ''}` : `已循环第 ${lo + 1}${hi - lo > 1 ? `–${hi}` : ''} 小节`);
        } else if (act === 'dead') {
          if (window.GTPEditor?.toggleDeadAtCursor) {
            GTPEditor.toggleDeadAtCursor(host);
          } else if (window.GTPEditor?.applyTechnique) {
            GTPEditor.applyTechnique(host, 'dead', {});
          }
        } else if (act === 'insp') {
          W.GenmuLayout.toggleRight(true);
        }
      };

      const vv = window.visualViewport;
      const vx = vv?.offsetLeft || 0;
      const vy = vv?.offsetTop || 0;
      const vw = vv?.width || window.innerWidth;
      const vh = vv?.height || window.innerHeight;
      touchMenuEl.style.maxWidth = `${Math.max(160, Math.round(vw - 20))}px`;
      touchMenuEl.hidden = false;
      const rect = touchMenuEl.getBoundingClientRect();
      const left = clamp(Math.round(clientX - rect.width / 2), Math.round(vx + 10), Math.max(Math.round(vx + 10), Math.round(vx + vw - rect.width - 10)));
      const top = (clientY - vy) > rect.height + 56
        ? Math.round(clientY - rect.height - 14)
        : clamp(Math.round(clientY + 18), Math.round(vy + 10), Math.max(Math.round(vy + 10), Math.round(vy + vh - rect.height - 14)));
      touchMenuEl.style.left = `${left}px`;
      touchMenuEl.style.top = `${top}px`;
    }

    const vp = $('scoreViewport');
    if (vp && window.ScoreCanvas) {
      ScoreCanvas.init(vp, {
        onSelect: (trackIdx, barIdx, x, s) => {
          closeTouchMenu();
          if (isStandLocked()) return;
          if (typeof trackIdx === 'number' && project.tracks && trackIdx !== project.activeTrack) {
            selectTrack(project, trackIdx);
          }
          const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
          S.selection = null;
          selectCell(barIdx, x, clamp(s, 0, tr?.kind === 'percussion' ? 3 : 5));
          if (tr?.kind === 'percussion') {
            if (!isScoreReadLocked()) W.togglePercussionLane(barIdx, x, s);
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
          closeTouchMenu();
          if (isScoreReadLocked()) return;
          if (typeof trackIdx === 'number' && project.tracks && trackIdx !== project.activeTrack) {
            selectTrack(project, trackIdx);
          }
          const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : null;
          selectCell(barIdx, x, clamp(s, 0, tr?.kind === 'percussion' ? 3 : 5));
          put(null);
        },
        onTouchContext: openTouchContextMenu,
        isTouchRangeMode: () => !!window.GTPEditor?.isTouchRangeMode?.(),
        onZoomChange: z => {
          const sel = $('scoreZoom');
          if (!sel) return;
          const pct = String(Math.round(z * 100));
          let opt = [...sel.options].find(o => o.value === pct);
          if (!opt) {
            opt = document.createElement('option');
            opt.value = pct;
            opt.textContent = `${pct}%`;
            sel.appendChild(opt);
          }
          sel.value = pct;
        },
        onRangeSelect: sel => {
          if (isScoreReadLocked()) return;
          S.selection = sel;
          ScoreCanvas.updateCursor(pos, S.selection);
        },
        onVelocityChange: (barIdx, x, v) => {
          if (isScoreReadLocked()) return;
          const b = project.bars[barIdx];
          if (!b?.cols?.[x]) return;
          selectCell(barIdx, x, pos.s);
          change(() => { b.cols[x].v = clamp(Math.round(v), 1, 127); }, false);
          audition(b.cols[x], true);
        },
        onBarClick: barIdx => {
          closeTouchMenu();
          navigateBar(barIdx);
        }
      });
      S.scoreMounted = true;
    }

    W.applyUiMode(savedUiMode, false);
    W.applyPaperTheme(savedPaper);
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
        if (S.uiThemeMode === 'system') W.applyUiMode('system', false);
      });
    }

    // 4. Mount Left Fingerstyle Palette & Zero-IME Touch Fret Keypad
    const palEl = $('gtpPalette');
    if (palEl && window.GTPEditor) {
      GTPEditor.mountPalette(palEl, host);
    }
    if (window.GTPEditor?.mountTouchPad) {
      GTPEditor.mountTouchPad(host);
    }
    if ($('toggleTouchPad') && window.GTPEditor?.setTouchPadOpen) {
      $('toggleTouchPad').onclick = () => {
        const next = !GTPEditor.isTouchPadOpen();
        GTPEditor.setTouchPadOpen(next, true);
      };
    }

    // 4b. Guitar-in-Lap Reading & Practice Floating HUD (`#readingPracticeHud`)
    let readHudEl = document.getElementById('readingPracticeHud');
    if (!readHudEl) {
      readHudEl = document.createElement('div');
      readHudEl.id = 'readingPracticeHud';
      readHudEl.className = 'readingPracticeHud';
      readHudEl.setAttribute('role', 'toolbar');
      readHudEl.setAttribute('aria-label', window.GenmuI18n?.getLang?.() === 'en' ? 'Reading Practice Controls' : '读谱练琴控制栏');
      readHudEl.hidden = true;
      readHudEl.innerHTML = `
        <button type="button" class="rpBtn rpPrimary" data-rp="play" aria-label="播放/暂停">▶</button>
        <button type="button" class="rpBtn" data-rp="home" aria-label="回到开头">⏮</button>
        <button type="button" class="rpBtn" data-rp="loop" aria-pressed="false">🔁</button>
        <div class="rpSpeedGroup" role="group" aria-label="速度">
          <button type="button" class="rpBtn rpSpd" data-rp-spd="50">50%</button>
          <button type="button" class="rpBtn rpSpd" data-rp-spd="75">75%</button>
          <button type="button" class="rpBtn rpSpd" data-rp-spd="85">85%</button>
          <button type="button" class="rpBtn rpSpd" data-rp-spd="100">100%</button>
        </div>
        <button type="button" class="rpBtn" data-rp="metro" aria-pressed="false">节拍器</button>
        <button type="button" class="rpBtn" data-rp="stand">锁谱</button>
        <button type="button" class="rpBtn rpExit" data-rp="exit">退出读谱</button>
      `;
      document.body.appendChild(readHudEl);
      readHudEl.addEventListener('click', ev => {
        const btn = ev.target.closest('button');
        if (!btn) return;
        const spd = btn.dataset.rpSpd;
        if (spd) {
          const pct = Number(spd) || 100;
          if (window.PracticeKit?.speedTrainer) {
            PracticeKit.speedTrainer.applyPreset(project, pct, bpm => tempo(bpm));
          } else {
            const baseBpm = project.base || project.bpm || 100;
            tempo(clamp(Math.round(baseBpm * pct / 100), 20, 400));
          }
          syncReadingHud();
          return;
        }
        const act = btn.dataset.rp;
        if (act === 'play') $('play')?.click();
        else if (act === 'home') $('home')?.click();
        else if (act === 'loop') $('loop')?.click();
        else if (act === 'metro') $('metronomeBtn')?.click();
        else if (act === 'stand') $('toggleStandLock')?.click();
        else if (act === 'exit') $('reading')?.click();
        syncReadingHud();
        setTimeout(syncReadingHud, 30);
      });
    }
    function syncReadingHud() {
      if (!readHudEl) return;
      const cl = document.body.classList;
      const show = cl.contains('scoreReading') && !cl.contains('standLocked') && !cl.contains('homing') && !cl.contains('showcasing');
      readHudEl.hidden = !show;
      if (!show) return;
      const en = window.GenmuI18n?.getLang?.() === 'en';
      readHudEl.setAttribute('aria-label', en ? 'Reading Practice Controls' : '读谱练琴控制栏');
      const spdGrp = readHudEl.querySelector('.rpSpeedGroup');
      if (spdGrp) spdGrp.setAttribute('aria-label', en ? 'Speed' : '速度');
      const homeBtn = readHudEl.querySelector('[data-rp="home"]');
      if (homeBtn) homeBtn.setAttribute('aria-label', en ? 'Back to Start' : '回到开头');
      const playBtn = readHudEl.querySelector('[data-rp="play"]');
      if (playBtn) {
        const isPlay = typeof running === 'boolean' && running;
        playBtn.textContent = isPlay ? '❚❚' : '▶';
        playBtn.setAttribute('aria-label', isPlay ? (en ? 'Pause' : '暂停') : (en ? 'Play' : '播放'));
      }
      const loopBtn = readHudEl.querySelector('[data-rp="loop"]');
      if (loopBtn) {
        const isLoop = !!$('loop')?.classList.contains('on');
        loopBtn.classList.toggle('on', isLoop);
        loopBtn.setAttribute('aria-pressed', String(isLoop));
        loopBtn.setAttribute('aria-label', en ? 'Loop' : '循环');
      }
      const metroBtn = readHudEl.querySelector('[data-rp="metro"]');
      if (metroBtn) {
        const isMetro = $('metronomeBtn')?.getAttribute('aria-pressed') === 'true';
        metroBtn.textContent = en ? 'Metro' : '节拍器';
        metroBtn.classList.toggle('on', isMetro);
        metroBtn.setAttribute('aria-pressed', String(isMetro));
      }
      const standBtn = readHudEl.querySelector('[data-rp="stand"]');
      if (standBtn) standBtn.textContent = en ? 'Stand Lock' : '锁谱';
      const exitBtn = readHudEl.querySelector('[data-rp="exit"]');
      if (exitBtn) exitBtn.textContent = en ? 'Exit Read' : '退出读谱';
      const baseBpm = Math.max(20, project?.base || project?.bpm || 100);
      const curPct = Math.round(((project?.bpm || baseBpm) / baseBpm) * 100);
      readHudEl.querySelectorAll('[data-rp-spd]').forEach(sb => {
        const target = Number(sb.dataset.rpSpd);
        sb.classList.toggle('on', Math.abs(curPct - target) <= 2);
      });
    }
    window.__genmuSyncReadingHud = syncReadingHud;
    $('loop')?.addEventListener('click', () => setTimeout(syncReadingHud, 0));

    // 5. Wire Header Menu Bar, Theme, Tools, Export, Practice & Panel Controls
    if ($('uiThemeBtn')) {
      $('uiThemeBtn').onclick = () => {
        const order = ['dark', 'light', 'system'];
        const next = order[(order.indexOf(S.uiThemeMode) + 1) % order.length];
        W.applyUiMode(next);
        if (window.GenmuI18n?.getLang() === 'en') GenmuI18n.applyDOM();
        W.closeOpenMenus();
      };
    }
    if ($('paperThemeSelect')) {
      $('paperThemeSelect').onchange = e => {
        W.applyPaperTheme(e.target.value);
        W.closeOpenMenus();
      };
    }
    if ($('langBtn') && window.GenmuI18n) {
      $('langBtn').onclick = () => {
        GenmuI18n.toggleLang();
        redrawV2();
        GenmuI18n.applyDOM();
        W.closeOpenMenus();
      };
      GenmuI18n.applyDOM();
    }
    if ($('menuUndo')) $('menuUndo').onclick = () => { W.closeOpenMenus(); $('undo')?.click(); };
    if ($('menuRedo')) $('menuRedo').onclick = () => { W.closeOpenMenus(); $('redo')?.click(); };
    if ($('statusCmdBtn')) $('statusCmdBtn').onclick = () => window.CommandKit?.openPalette?.(host);
    if ($('openWelcome')) $('openWelcome').onclick = () => { W.closeOpenMenus(); host.openWelcome(); };
    if ($('demoDuo')) $('demoDuo').onclick = () => {
      W.closeOpenMenus();
      if (typeof exampleDuo === 'function') host.openProject(exampleDuo());
    };
    if ($('newFromLib')) $('newFromLib').onclick = () => { W.closeOpenMenus(); $('new')?.click(); };
    if ($('openTuner')) $('openTuner').onclick = () => { W.closeOpenMenus(); host.openTuner(); };
    if ($('toggleAudioSync')) $('toggleAudioSync').onclick = () => { W.closeOpenMenus(); W.toggleAudioSyncDock(); };
    if ($('openCreator')) $('openCreator').onclick = () => { W.closeOpenMenus(); host.openCreator(); };
    if ($('toggleStandLock')) $('toggleStandLock').onclick = () => { W.closeOpenMenus(); host.toggleStandLock(); };
    if ($('openCmdPalette')) $('openCmdPalette').onclick = () => { W.closeOpenMenus(); window.CommandKit?.openPalette?.(host); };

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
        if (btn && !btn.disabled) W.closeOpenMenus();
      });
    }

    // Header Panel Toggle Buttons + Bottom Drawer Tabs & Status Bar Pills
    if ($('toggleLeftPal')) $('toggleLeftPal').onclick = () => W.GenmuLayout.toggleLeft();
    if ($('toggleBottomDrawer')) $('toggleBottomDrawer').onclick = () => W.GenmuLayout.toggleDrawer();
    if ($('toggleRightInsp')) $('toggleRightInsp').onclick = () => W.GenmuLayout.toggleRight();
    if ($('bottomDrawerClose')) $('bottomDrawerClose').onclick = () => W.GenmuLayout.closeDrawer();
    document.querySelectorAll('.drawerTabBtn[data-drawer-head-tab]').forEach(btn => {
      btn.onclick = () => W.GenmuLayout.openDrawer(btn.dataset.drawerHeadTab, { forceOpen: true });
    });

    if ($('exportProject')) $('exportProject').onclick = () => { W.closeOpenMenus(); W.doExportProject(); };
    if ($('exportGp')) $('exportGp').onclick = () => { W.closeOpenMenus(); W.doExportGP(); };
    if ($('saveAsProject')) $('saveAsProject').onclick = () => { W.closeOpenMenus(); W.doSaveAsProject(); };
    if ($('exportStems')) $('exportStems').onclick = () => { W.closeOpenMenus(); host.exportStems(); };
    if ($('exportXml')) $('exportXml').onclick = () => { W.closeOpenMenus(); W.doExportMusicXML(); };
    if ($('exportMidi')) $('exportMidi').onclick = () => { W.closeOpenMenus(); W.doExportMidi(); };
    if ($('printMenuBtn')) $('printMenuBtn').onclick = () => { W.closeOpenMenus(); host.printScore(); };
    if ($('printScore')) $('printScore').onclick = () => host.printScore();
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        W.doSaveAsProject();
      }
    });

    // Score Toolbar View Switches (3-way layout cycle: page -> spread -> flow -> page)
    if ($('layoutToggle')) $('layoutToggle').onclick = () => {
      const cur = ScoreCanvas.getView().layout;
      const next = cur === 'page' ? 'spread' : cur === 'spread' ? 'flow' : 'page';
      W.setScoreView({ layout: next });
      if (next === 'spread' && ScoreCanvas.getView().layout === cur) {
        W.setScoreView({ layout: 'flow' });
      }
    };
    if ($('staffToggle')) $('staffToggle').onclick = () => {
      W.setScoreView({ showStaff: !ScoreCanvas.getView().showStaff });
    };
    if ($('grandToggle')) $('grandToggle').onclick = () => {
      W.setScoreView({ grandScore: !ScoreCanvas.getView().grandScore });
    };
    if ($('absFretToggle')) $('absFretToggle').onclick = () => {
      if (!window.ScoreCanvas) return;
      const next = !ScoreCanvas.getView().absoluteFrets;
      W.setScoreView({ absoluteFrets: next });
      const en = window.GenmuI18n?.getLang?.() === 'en';
      notify(next
        ? (en ? 'Absolute Fret Mode: TAB displays physical frets (open/clamped = 0)' : '绝对品记谱：六线谱显示真实指板品数（夹后空弦仍记 0）')
        : (en ? 'Relative Fret Mode: TAB displays frets relative to capo' : '相对品记谱：六线谱按变调夹相对品数显示'));
    };
    if ($('notationStyleToggle')) $('notationStyleToggle').onclick = () => {
      if (!window.ScoreCanvas) return;
      const next = ScoreCanvas.getView().notationStyle === 'fingerstyle' ? 'standard' : 'fingerstyle';
      W.setScoreView({ notationStyle: next });
      const en = window.GenmuI18n?.getLang?.() === 'en';
      notify(next === 'fingerstyle'
        ? (en ? 'Japanese Fingerstyle Notation: arrow tunings, diamond harmonics, dual-voice stems & circled half notes' : '已切换「日系指弹记号」：调弦升降箭头、菱形拍泛音、双声部符干、二分圆圈与极简 + 底鼓')
        : (en ? 'Standard GP Notation restored' : '已切回「标准 GP 记号」'));
    };
    if ($('menuNotationStyle')) $('menuNotationStyle').onclick = () => $('notationStyleToggle')?.click();
    if ($('barMetaMenu')) $('barMetaMenu').addEventListener('click', e => {
      if (e.target.closest('button')) W.closeOpenMenus();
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
    window.addEventListener('genmu:followchange', W.syncFollowUI);
    document.addEventListener('genmu:langchange', () => {
      W.syncViewButtons();
      W.applyUiMode(S.uiThemeMode, false);
      W.renderMixerDock();
      W.updatePhysicalHints();
      if ($('meter')) {
        $('meter').title = window.GenmuI18n?.getLang?.() === 'en' ? 'Click to edit time signature' : '点击修改小节拍号';
      }
      if (document.body.classList.contains('homing')) W.renderHomeLibrary();
      if (window.PracticeKit?.speedTrainer) PracticeKit.speedTrainer.updateBadge($('speedTrainerBadge'));
      W.updateStatusPillUI();
      syncReadingHud();
    });
    if ($('scoreZoom')) $('scoreZoom').onchange = e => {
      W.setScoreView({ zoom: (+e.target.value || 100) / 100 });
    };
    if ($('velocityLane')) $('velocityLane').onclick = () => {
      W.setScoreView({ showVelocity: !ScoreCanvas.getView().showVelocity });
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
        if (document.body.classList.contains('homing')) W.setHomeView(false, { silent: true });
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
          S.hasOpenedScoreInSession = true;
          W.setHomeView(false);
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
    if ($('metronomeBtn')) $('metronomeBtn').onclick = W.toggleMetronomeUI;
    if ($('countInBtn')) $('countInBtn').onclick = W.toggleCountInUI;
    if ($('openSpeedTrainer')) $('openSpeedTrainer').onclick = () => { W.closeOpenMenus(); W.openSpeedTrainerDialog(); };
    document.querySelectorAll('[data-speed-pct]').forEach(btn => {
      btn.onclick = () => {
        W.closeOpenMenus();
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
    if ($('mixerAddGuitar')) $('mixerAddGuitar').onclick = () => W.doAddTrack('guitar');
    if ($('mixerAddPerc')) $('mixerAddPerc').onclick = () => W.doAddTrack('percussion');
    if ($('mixerGrandBtn')) $('mixerGrandBtn').onclick = () => W.setScoreView({ grandScore: !ScoreCanvas.getView().grandScore });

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
        scoreTabs?.markEdited?.();
        dirty = true; showSaveState();
        if (window.CommandKit?.autoDraft) CommandKit.autoDraft.schedule(project, { skipEditBump: true });
        W.renderMixerDock();
      };
      $('trackVolRange').onchange = () => { if (running) start(); };
    }
    if ($('trackPanRange')) {
      $('trackPanRange').oninput = e => {
        const v = +e.target.value;
        const en = window.GenmuI18n?.getLang?.() === 'en';
        activeTrackOf(project).pan = v;
        syncBipolarPanEl($('trackPanRange'), v);
        if ($('trackPanV')) $('trackPanV').value = en
          ? (v === 0 ? 'Center C' : (v < 0 ? 'Left L' + Math.abs(v) : 'Right R' + v))
          : (v === 0 ? '居中 C' : (v < 0 ? '左 L' + Math.abs(v) : '右 R' + v));
        scoreTabs?.markEdited?.();
        dirty = true; showSaveState();
        if (window.CommandKit?.autoDraft) CommandKit.autoDraft.schedule(project, { skipEditBump: true });
        W.renderMixerDock();
      };
      $('trackPanRange').ondblclick = () => {
        $('trackPanRange').value = '0';
        $('trackPanRange').dispatchEvent(new Event('input', { bubbles: true }));
        $('trackPanRange').dispatchEvent(new Event('change', { bubbles: true }));
      };
      $('trackPanRange').onchange = () => { if (running) start(); };
    }
    if ($('trackOpenTuningBtn')) $('trackOpenTuningBtn').onclick = () => host.openTuning();
    if ($('trackMidCapoBtn')) $('trackMidCapoBtn').onclick = () => host.openBarCapo();

    // Per-Track Guitar Body Acoustics (`tr.acoustics`)
    const readAcousticsCand = () => ({
      bodyPreset: $('acousticsPreset')?.value || 'neutral',
      bodyWarmth: +($('acBodyWarmth')?.value ?? 50),
      topBrightness: +($('acTopBrightness')?.value ?? 50),
      airResonance: +($('acAirResonance')?.value ?? 50),
      stringCoupling: +($('acStringCoupling')?.value ?? 50)
    });
    const applyTrackAcousticsState = cand => {
      const tr = typeof activeTrackOf === 'function' ? activeTrackOf(project) : project;
      if (!tr || tr.kind === 'percussion') return;
      const norm = typeof normalizeAcoustics === 'function' ? normalizeAcoustics(cand) : null;
      if (norm) {
        tr.acoustics = norm;
        if (project.tracks?.[project.activeTrack] === tr || tr === project) project.acoustics = { ...norm };
      } else {
        delete tr.acoustics;
        if (project.tracks?.[project.activeTrack] === tr || tr === project) delete project.acoustics;
      }
    };
    if ($('acousticsPreset')) {
      $('acousticsPreset').onchange = () => {
        const cand = readAcousticsCand();
        change(() => { applyTrackAcousticsState(cand); }, false);
        if (typeof updateTone === 'function') updateTone();
      };
    }
    for (const id of ['acBodyWarmth', 'acTopBrightness', 'acAirResonance', 'acStringCoupling']) {
      const el = $(id);
      if (!el) continue;
      let prevSnap = null;
      el.oninput = () => {
        if (!prevSnap && typeof snapshot === 'function') prevSnap = snapshot();
        range(id, +el.value);
        applyTrackAcousticsState(readAcousticsCand());
        scoreTabs?.markEdited?.();
        dirty = true; showSaveState();
        if (window.CommandKit?.autoDraft) CommandKit.autoDraft.schedule(project, { skipEditBump: true });
        if (typeof updateTone === 'function') updateTone();
      };
      el.onchange = () => {
        const cand = readAcousticsCand();
        if (prevSnap) {
          undo.push(prevSnap);
          if (undo.length > 100) undo.shift();
          prevSnap = null;
          redo = [];
          if ($('undo')) $('undo').disabled = false;
          if ($('redo')) $('redo').disabled = true;
          if ($('menuUndo')) $('menuUndo').disabled = false;
          if ($('menuRedo')) $('menuRedo').disabled = true;
          applyTrackAcousticsState(cand);
          if (typeof syncActiveTrack === 'function') syncActiveTrack(project);
          dirty = JSON.stringify(project) !== savedScore;
          showSaveState();
          if (window.CommandKit?.autoDraft) CommandKit.autoDraft.schedule(project);
          if (typeof updateTone === 'function') updateTone();
        } else {
          range(id, +el.value);
          change(() => { applyTrackAcousticsState(cand); }, false);
          if (typeof updateTone === 'function') updateTone();
        }
      };
    }

    // Right Sound Presets
    document.querySelectorAll('[data-sound-preset]').forEach(btn => {
      btn.onclick = () => {
        const preset = W.SOUND_PRESETS[btn.dataset.soundPreset];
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
      PracticeKit.bindDropZone(file => W.importScoreFile(file));
    }

    // Override #save to use Smart In-Place Save (Tauri / File System Access / Blob)
    if ($('save')) $('save').onclick = () => W.saveScoreSmart();

    // First-principles white-paper dominance: initialize Pro Desktop Layout (left/right sidebars, bottom drawer collapsed = 0px!)
    W.loadLayoutPrefs();
    W.syncLayoutDOM(false);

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
      if (isScoreReadLocked() || homing || showcasing) closeTouchMenu();
      window.GTPEditor?.applyTouchPadVisibility?.();
      syncReadingHud();
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

    // Register i18n language switch, touch keypad & OTA update commands in Ctrl+K Command Palette
    if (window.CommandKit?.registerCommand && window.GTPEditor?.setTouchPadOpen) {
      CommandKit.registerCommand({
        id: 'touch-pad-toggle',
        cat: '视图',
        enCat: 'View',
        label: '开关触屏品位数字键盘',
        enLabel: 'Toggle Touch Fret Keypad',
        keywords: 'touch pad keypad tablet mobile fret numpad 触屏 品位 键盘 平板 手机',
        run: () => GTPEditor.setTouchPadOpen(!GTPEditor.isTouchPadOpen(), true)
      });
    }
    if (window.CommandKit?.registerCommand && window.GTPEditor?.setPaletteLabeled) {
      CommandKit.registerCommand({
        id: 'palette-label-mode',
        cat: '视图',
        enCat: 'View',
        label: '切换记号面板图文 / 纯图标模式',
        enLabel: 'Toggle Notation Palette Labels / Icons Only',
        keywords: 'palette label icon text symbol compact 记号面板 图文 纯图标 短签',
        run: () => GTPEditor.setPaletteLabeled(!GTPEditor.isPaletteLabeled(), true)
      });
    }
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
    if (window.CommandKit?.registerCommand) {
      CommandKit.registerCommand({
        id: 'check-updates',
        cat: '应用与更新',
        enCat: 'App & Updates',
        label: '检查软件更新 (OTA)',
        enLabel: 'Check for Updates (OTA)',
        keywords: 'update ota upgrade release version 更新 升级 版本',
        run: () => W.openUpdateDialog({ autoCheck: true })
      });
    }

    // Bind OTA Update triggers & silent 24h startup check (Desktop)
    if ($('checkUpdatesBtn')) $('checkUpdatesBtn').onclick = () => {
      W.closeOpenMenus();
      W.openUpdateDialog({ autoCheck: true });
    };
    if ($('updateAvailableBtn')) $('updateAvailableBtn').onclick = () => {
      W.openUpdateDialog({ autoCheck: false });
    };
    W.scheduleStartupUpdateCheck();

    // Bind Home Workbench & apply user startup preference (default: clean Studio Home!)
    W.bindHomeWorkbench();

    // Initial full paint of score engine in background so switching to Edit is instantaneous
    redrawV2();

    let startupPref = 'home';
    try { startupPref = localStorage.getItem(STARTUP_MODE_KEY) || 'home'; } catch (_) {}
    if (startupPref === 'recent' && window.PracticeKit?.recent?.list) {
      W.setHomeView(true);
      window.PracticeKit.recent.list({ limit: 1 }).then(async rows => {
        if (S.hasOpenedScoreInSession) return;
        if (rows?.length) {
          const data = await window.PracticeKit.recent.load(rows[0].id);
          if (data && !S.hasOpenedScoreInSession) {
            host.openProject(data);
            return;
          }
        }
      }).catch(() => {});
    } else {
      W.setHomeView(true);
    }

    // Tauri desktop launch-file handoff (double-click .gp / .genmu.json in OS Explorer bypasses Home)
    if (window.GenmuDesktop?.consumeLaunchFile) {
      window.GenmuDesktop.consumeLaunchFile(file => W.importScoreFile(file));
    }
  }


  // Defer one microtask so app.js / studio.js / tabs.js / showcase.js finish initial bindings cleanly
  initWorkspaceV2();
})(typeof window !== 'undefined' ? window : globalThis);
