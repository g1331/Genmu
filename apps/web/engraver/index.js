/* Genmu Score Engraver — Main ScoreCanvas Facade (window.ScoreCanvas) */
;(function (global) {
  'use strict';
  const E = (global.__genmuEngraver = global.__genmuEngraver || {});
  const {
    SVG_NS, THEME_STORAGE_KEY, VIEW_STORAGE_KEY, DEFAULT_THEME, DEFAULT_VIEW,
    VALID_UI, VALID_PAPER, VALID_LAYOUT, VALID_NOTATION_STYLE, PERC_LANES,
    _clamp, _std, _pitch, _pitchOctave, _shapes, _hasPitch, _boardStroke, _isEn,
    _normCapos, _baseCaposOf, _effectiveCapoAt, _isUniformCapo, _caposEqual, _formatCapoLabel,
    estimateTextWidth, analyzePolyphonicBar, _fallbackTiming, getProjectTracks, normSelection,
    svgEl, svgPath, svgText, readPaperPalette,
    buildTrackBarItems, computeBarLayoutData, drawPageHeader,
    drawCapoStringDots, planTrackSystemAnnotations, renderTrackSystemAnnotations,
    midiToTreble, drawTrebleClef, drawTimeSig, drawChordDiagram, drawBarlines, drawGrandBrace,
    drawStandardStaff, drawTabStaff, drawPercussionStaff,
    createEngraverInteraction,
  } = E;

  const ScoreCanvas = (function () {
    const S = {
      containerEl: null,
      viewportEl: null,
      callbacks: {},
      theme: { ...DEFAULT_THEME },
      view: { ...DEFAULT_VIEW },
      lastProject: null,
      lastTm: null,
      lastState: null,
      lastViewportW: 0,
      resizeObs: null,
      listenerAbort: null,
      beatMetaMap: new Map(),
      barBeatsMap: new Map(),
      systemsMeta: [],
      currentPlaySysIdx: -1,
      currentCursorSysIdx: -1,
      lastScrollSysIdx: -1,
      lastLayoutInfo: { pages: 0, systems: 0, bars: 0 },
      followMode: 'auto',
      followDetached: false,
      lastPlayTarget: null,
      programmaticScrollUntil: 0,
      lastVpScrollTop: 0,
      setView: null,
    };

    const {
      emitFollowChange,
      getFollowState,
      detachFollowOnUserScroll,
      scrollToSystem,
      findBeatMetaFor,
      scrollToBeat,
      recenter,
      setFollowMode,
      clientToSvgPoint,
      hitTestBeat,
      bindEvents,
      updateVelDrag,
      renderSelectionOverlay,
      updateCursor,
      clearPlayhead,
      followPlayback,
    } = createEngraverInteraction(S);

    function loadPrefs() {
      try {
        const rawT = localStorage.getItem(THEME_STORAGE_KEY);
        if (rawT) {
          const parsed = JSON.parse(rawT);
          if (VALID_UI.has(parsed.ui)) S.theme.ui = parsed.ui;
          if (VALID_PAPER.has(parsed.paper)) S.theme.paper = parsed.paper;
        }
      } catch (_) {}
      try {
        const rawV = localStorage.getItem(VIEW_STORAGE_KEY);
        if (rawV) {
          const parsed = JSON.parse(rawV);
          if (VALID_LAYOUT.has(parsed.layout)) S.view.layout = parsed.layout;
          if (typeof parsed.showStaff === 'boolean') S.view.showStaff = parsed.showStaff;
          if (typeof parsed.grandScore === 'boolean') S.view.grandScore = parsed.grandScore;
          if (typeof parsed.zoom === 'number' && Number.isFinite(parsed.zoom)) {
            S.view.zoom = _clamp(parsed.zoom, 0.6, 1.8);
          }
          if (typeof parsed.showVelocity === 'boolean') S.view.showVelocity = parsed.showVelocity;
          if (typeof parsed.absoluteFrets === 'boolean') S.view.absoluteFrets = parsed.absoluteFrets;
          if (parsed.notationStyle && VALID_NOTATION_STYLE.has(parsed.notationStyle)) {
            S.view.notationStyle = parsed.notationStyle;
          }
        }
      } catch (_) {}
    }

    function applyThemeToDOM() {
      if (typeof document === 'undefined' || !document.documentElement) return;
      document.documentElement.dataset.uiTheme = S.theme.ui;
      document.documentElement.dataset.paperTheme = S.theme.paper;
    }

    function savePrefs() {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(S.theme));
        localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(S.view));
      } catch (_) {}
    }

    function getStateDefaults(project, state) {
      const fallbackPos = (typeof pos !== 'undefined' && pos) ? pos : { i: 0, x: 0, s: 0 };
      const fallbackStep = (typeof step !== 'undefined' && step) ? step : 480;
      const p = state?.pos || fallbackPos;
      return {
        pos: {
          i: _clamp(p.i || 0, 0, Math.max(0, (project?.bars?.length || 1) - 1)),
          x: p.x || 0,
          s: _clamp(p.s ?? 0, 0, 5)
        },
        selection: normSelection(state?.selection),
        step: state?.step || fallbackStep,
        running: !!state?.running,
        playPos: state?.playPos || null
      };
    }


    // ----------------------------------------------------------------------
    // Complete Publication-Grade Vector Renderer
    // ----------------------------------------------------------------------
    function render(project, tm, state) {
      if (!S.viewportEl) return;
      S.lastProject = project;
      S.lastTm = tm;
      const st = getStateDefaults(project, state);
      S.lastState = st;

      S.beatMetaMap.clear();
      S.barBeatsMap.clear();
      S.systemsMeta = [];
      S.currentPlaySysIdx = -1;
      S.currentCursorSysIdx = -1;

      if (!project || !Array.isArray(project.bars) || !project.bars.length) {
        S.viewportEl.innerHTML = `<div class="scEmptyBanner">${_isEn()
          ? 'No bars yet. Click "+ Bar" to start composing or import a score.'
          : '暂无小节，请点击「加小节」开始创作或导入曲谱。'}</div>`;
        S.lastLayoutInfo = { pages: 0, systems: 0, bars: 0 };
        return;
      }

      const pal = readPaperPalette();
      const { tracks, activeIdx } = getProjectTracks(project);
      const isGrand = S.view.grandScore && tracks.length > 1;
      const visibleTracks = isGrand ? tracks : [tracks[activeIdx]];
      const visibleTrackTls = visibleTracks.map(tr => tr.kind !== 'percussion' && typeof buildTuningTimeline === 'function' ? buildTuningTimeline(tr) : null);
      const totalBars = Math.max(1, ...visibleTracks.map(t => t.bars.length));
      const safeTm = tm && tm.bars?.length >= totalBars ? tm : _fallbackTiming(project, visibleTracks[0].bars);

      // Responsive logical page width so mobile screens stay readable with 1-2 bars/system
      const vpW = S.viewportEl.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 960);
      S.lastViewportW = vpW;
      const narrow = vpW < 620;
      const PAGE_W = narrow ? 560 : 920;
      const PAD_X = narrow ? 18 : 42;
      const CLEF_W = isGrand ? 50 : 42;
      const CONTENT_W = PAGE_W - PAD_X * 2;
      const BARS_AREA_W = CONTENT_W - CLEF_W;
      const PAGE_MAX_H = narrow ? 920 : 1240;

      // Apply zoom width cleanly without causing horizontal overflow at <= 1.0x (including 2-page book spread!)
      const isSpread = S.view.layout === 'spread';
      const isPaged = S.view.layout === 'page' || isSpread;
      const zoomCssW = Math.round(PAGE_W * S.view.zoom);
      S.viewportEl.style.setProperty('--page-css-width', S.view.zoom <= 1.0 ? `min(100%, ${zoomCssW}px)` : `${zoomCssW}px`);
      S.viewportEl.style.setProperty('--page-max-width', S.view.zoom <= 1.0 ? '100%' : 'none');
      S.viewportEl.style.setProperty('--spread-page-width', `${zoomCssW}px`);
      S.viewportEl.style.setProperty('--spread-zoom', String(S.view.zoom));
      S.viewportEl.style.setProperty('--flow-css-width', S.view.zoom <= 1.0 ? '100%' : `${zoomCssW}px`);
      S.viewportEl.style.setProperty('--flow-max-width', S.view.zoom <= 1.0 ? '100%' : 'none');

      // 1. Pre-compute bar layout metrics + deduplicated tempo & mid-song capo changes
      const isEn = _isEn();
      const isFS = S.view.notationStyle === 'fingerstyle';
      const barDatas = [];
      let effTempo = project.base || project.bpm || 86;
      for (let i = 0; i < totalBars; i++) {
        const bd = computeBarLayoutData(visibleTracks, i, st.step, activeIdx, st.pos, isFS, !!S.view.absoluteFrets);
        const tList = Array.isArray(bd.masterBar.tempo)
          ? [...bd.masterBar.tempo].filter(e => Array.isArray(e) && Number.isFinite(Number(e[1])) && Number(e[1]) > 0).sort((a, z) => (Number(a[0]) || 0) - (Number(z[0]) || 0))
          : [];
        let tempoMark = null;
        const midTempoChanges = [];
        for (const [rawTx, rawVal] of tList) {
          const tx = Math.max(0, Math.round(Number(rawTx) || 0));
          const tv = Number(rawVal);
          if (tx === 0) {
            if (Math.round(tv) !== Math.round(effTempo) && i > 0) tempoMark = Math.round(tv);
            effTempo = tv;
          } else {
            if (Math.round(tv) !== Math.round(effTempo)) {
              midTempoChanges.push({ tick: tx, bpm: Math.round(tv) });
            }
            effTempo = tv;
          }
        }
        bd.tempoMark = tempoMark;
        bd.midTempoChanges = midTempoChanges;

        // Per-track effective capo, mid-bar capo changes & rhythm diagnostics
        let activeCapoChange = null;
        let fallbackCapoChange = null;
        let activeMidCapos = [];
        let fallbackMidCapos = [];
        let activeBarIssue = null;
        for (const pt of bd.perTrack) {
          if (pt.tr.kind === 'percussion') {
            pt.barCapos = [0, 0, 0, 0, 0, 0];
            pt.capoChange = null;
            pt.midCapoChanges = [];
            pt.rhythmIssue = null;
            continue;
          }
          const curCapos = _effectiveCapoAt(pt.tr, i, 0);
          const prevCapos = i > 0 ? _effectiveCapoAt(pt.tr, i - 1, (pt.tr.bars[i - 1]?.len || 3840)) : _baseCaposOf(pt.tr);
          pt.barCapos = curCapos;
          const changed = pt.bar?.capo != null && !_caposEqual(curCapos, prevCapos);
          pt.capoChange = changed ? curCapos : null;
          if (changed) {
            if (pt.tr.index === activeIdx) activeCapoChange = curCapos;
            else if (!fallbackCapoChange) fallbackCapoChange = curCapos;
          }
          pt.midCapoChanges = [];
          if (Array.isArray(pt.bar?.capoChanges) && pt.bar.capoChanges.length) {
            let runC = curCapos;
            for (const [tx, cs] of pt.bar.capoChanges) {
              const nextC = _normCapos(cs, runC);
              if (!_caposEqual(nextC, runC)) {
                pt.midCapoChanges.push({ tick: tx, capos: nextC });
                runC = nextC;
              }
            }
            if (pt.midCapoChanges.length) {
              if (pt.tr.index === activeIdx) activeMidCapos = pt.midCapoChanges;
              else if (!fallbackMidCapos.length) fallbackMidCapos = pt.midCapoChanges;
            }
          }
          let issue = null;
          if (typeof inspectRhythm === 'function') {
            const ri = inspectRhythm(pt.bar);
            if (ri && (ri.missing > 1 || ri.over > 1 || (ri.collisions && ri.collisions.length > 0))) {
              issue = ri;
            }
          }
          pt.rhythmIssue = issue;
          if (issue && pt.tr.index === activeIdx) activeBarIssue = issue;
        }
        bd.capoChange = activeCapoChange || fallbackCapoChange;
        bd.midCapoChanges = activeMidCapos.length ? activeMidCapos : fallbackMidCapos;
        bd.barIssue = activeBarIssue;
        if (bd.capoChange) {
          const cLbl = _formatCapoLabel(bd.capoChange, { compact: true, isMidChange: true, en: isEn });
          const isSp = !_isUniformCapo(bd.capoChange);
          const badgeW = Math.max(44, Math.ceil(estimateTextWidth(cLbl, 9.5)) + 12 + (isSp ? 40 : 0));
          bd.demand = Math.max(bd.demand, badgeW + 52);
        }
        barDatas.push(bd);
      }

      // 2. Pack bars into systems (1..4 bars per system, section-aware)
      const systems = [];
      let cursor = 0;
      const maxPerSys = narrow ? 2 : 4;
      while (cursor < totalBars) {
        const list = [];
        let sum = 0;
        while (cursor < totalBars && list.length < maxPerSys) {
          const bd = barDatas[cursor];
          const prevBar = cursor > 0 ? barDatas[cursor - 1].masterBar : null;
          const isNewSection = !!(bd.masterBar.section && bd.masterBar.section !== prevBar?.section);
          if (list.length > 0 && isNewSection) break;
          const extraTS = ((cursor === 0 && list.length === 0) || (prevBar && (bd.masterBar.n !== prevBar.n || bd.masterBar.d !== prevBar.d))) ? 30 : 0;
          const need = bd.demand + extraTS;
          if (list.length > 0 && sum + need > BARS_AREA_W * 1.06) break;
          list.push(bd);
          sum += need;
          cursor++;
        }
        const isLast = cursor >= totalBars;
        const fillRatio = sum / BARS_AREA_W;
        const justify = !isLast || fillRatio >= 0.56 || list.length >= 3;
        const availW = justify ? BARS_AREA_W : Math.min(BARS_AREA_W, Math.max(sum, BARS_AREA_W * 0.45));
        systems.push({ bars: list, sum, availW });
      }

      // 3. Pre-compute system horizontal bar geometry & measure exact vertical height (including multi-lane above/below TAB badges!)
      const STAFF_GAP = 8.5;
      const TAB_GAP = 14.5;
      const PERC_GAP = 13.5;
      const VEL_H = 44;
      const staffStartXConst = PAD_X + CLEF_W;
      const clampMinX = PAD_X + 2;
      const clampMaxX = PAGE_W - PAD_X - 2;

      const measuredSystems = systems.map((sys, sysIdx) => {
        // Pre-compute horizontal geometry for every bar in this system once (shared by planner + cross-bar slurs + renderer)
        let curX = staffStartXConst;
        const sysBarSet = new Set();
        const sysBeatCx = new Map();
        const barGeoms = sys.bars.map((bd, bPos) => {
          const barIdx = bd.barIdx;
          const mb = bd.masterBar;
          const prevMb = barIdx > 0 ? barDatas[barIdx - 1].masterBar : null;
          const showTS = (barIdx === 0 && bPos === 0) || (prevMb && (mb.n !== prevMb.n || mb.d !== prevMb.d));
          const extraTS = showTS ? 30 : 0;
          const span = ((bd.demand + extraTS) / sys.sum) * sys.availW;
          const barLeft = curX;
          const barRight = curX + span;
          curX = barRight;
          let firstBeatLeftPad = 16;
          for (const pt of bd.perTrack) {
            if (pt.tr.kind === 'percussion') continue;
            const b0 = pt.items[0];
            if (!b0 || b0.emptySlot) continue;
            if (b0.tie && !_hasPitch(b0.c)) { firstBeatLeftPad = Math.max(firstBeatLeftPad, 23); continue; }
            if (!b0.c || !_hasPitch(b0.c)) continue;
            const c0 = b0.c;
            const pitched0 = c0.f.filter((v, s) => v != null && !c0.fx?.[s]?.dead).length;
            const hasGrace0 = Object.values(c0.fx || {}).some(f => f?.grace && Number.isInteger(f.grace.fret));
            const hasArp0 = pitched0 >= 2 && (c0.arpeggio === 'down' || c0.arpeggio === 'up');
            const has2Dig0 = c0.f.some(v => v != null && v >= 10);
            if (hasGrace0 && hasArp0) firstBeatLeftPad = Math.max(firstBeatLeftPad, has2Dig0 ? 35 : 32);
            else if (hasGrace0) firstBeatLeftPad = Math.max(firstBeatLeftPad, has2Dig0 ? 27 : 24);
            else if (hasArp0) firstBeatLeftPad = Math.max(firstBeatLeftPad, 23);
            if (!isFS && !_boardStroke(c0) && (c0.mode === 'down' || c0.mode === 'up') && c0.f.filter(v => v != null).length >= 2) {
              firstBeatLeftPad = Math.max(firstBeatLeftPad, 23);
            }
            if (S.view.showStaff) {
              const capos0 = pt.barCapos || _effectiveCapoAt(pt.tr, barIdx);
              for (let s = 0; s < 6; s++) {
                if (c0.f[s] == null || c0.fx?.[s]?.dead) continue;
                const fx = c0.fx?.[s] || {};
                const snd = fx.pitch != null ? fx.pitch : (pt.tr.tuning[s] + (capos0[s] || 0) + c0.f[s]);
                if (midiToTreble(snd).acc) firstBeatLeftPad = Math.max(firstBeatLeftPad, 23);
              }
            }
          }
          const padLeft = (showTS ? 34 : 0) + (mb.repeatStart ? 14 : 0) + firstBeatLeftPad;
          const padRight = (mb.repeatEnd ? 14 : 0) + 12;
          const usableW = Math.max(24, span - padLeft - padRight);
          const totalWeight = bd.weights.reduce((a, b) => a + b, 0) || 1;
          const tickToCx = new Map();
          let walk = barLeft + padLeft;
          bd.ticks.forEach((tk, idx) => {
            tickToCx.set(tk, walk);
            sysBeatCx.set(`${barIdx}:${tk}`, walk);
            walk += (usableW * bd.weights[idx]) / totalWeight;
          });
          sysBarSet.add(barIdx);
          return { bd, barIdx, mb, prevMb, showTS, span, barLeft, barRight, padLeft, tickToCx };
        });
        const sysCtx = { barSet: sysBarSet, beatCx: sysBeatCx };

        const hasChordDiagram = sys.bars.some(bd => {
          const nm = bd.masterBar.name;
          return nm && _shapes()[nm];
        });
        const hasChordName = sys.bars.some(bd => !!bd.masterBar.name);
        const hasVolta = sys.bars.some(bd => !!bd.masterBar.ending);
        const hasMetaRow = sys.bars.some(bd => {
          const prev = bd.barIdx > 0 ? barDatas[bd.barIdx - 1].masterBar : null;
          return (bd.masterBar.section && bd.masterBar.section !== prev?.section) ||
            bd.tempoMark != null || (bd.midTempoChanges && bd.midTempoChanges.length > 0) || !!bd.capoChange || (bd.midCapoChanges && bd.midCapoChanges.length > 0);
        });
        const hasSectionOrVolta = hasVolta || hasMetaRow;
        const metaRowY = (hasVolta && hasMetaRow) ? 23 : 4;

        let topHead = 24;
        if (hasVolta && hasMetaRow) topHead += 41;
        else if (hasSectionOrVolta) topHead += 22;
        if (hasChordDiagram) topHead += 54;
        else if (hasChordName) topHead += 18;

        let yCursor = topHead;
        const trackLayouts = visibleTracks.map((tr, ti) => {
          const startY = yCursor;
          if (isGrand) yCursor += 16; // track name strip
          const isPerc = tr.kind === 'percussion';
          const showStd = S.view.showStaff && !isPerc;
          const trackTl = visibleTrackTls[ti] || null;

          // Pre-plan system above-TAB & below-TAB annotations using exact pixel X coordinates
          const annotPlan = !isPerc
            ? planTrackSystemAnnotations(tr, ti, barGeoms, sysCtx, safeTm, !!S.view.absoluteFrets, isFS, pal, clampMinX, clampMaxX, trackTl)
            : null;
          const hasDualInSys = !!annotPlan?.hasDualInSys;

          // Pre-scan system's note pitch range & high-note FS strum arrows so 5-line ledger lines & arrows NEVER collide!
          let minDiat = 30;
          let maxDiat = 38;
          let maxStaffStrumExt = 0;
          if (showStd) {
            for (const bd of sys.bars) {
              const pt = bd.perTrack[ti];
              if (!pt) continue;
              const capos = pt.barCapos || _effectiveCapoAt(tr, bd.barIdx);
              for (const it of pt.items) {
                const c = it.c;
                if (!c || !_hasPitch(c)) continue;
                let beatMaxDiat = 30;
                let noteCnt = 0;
                for (let s = 0; s < 6; s++) {
                  if (c.f[s] == null) continue;
                  noteCnt++;
                  const fx = c.fx?.[s] || {};
                  const sounding = fx.pitch != null ? fx.pitch : (tr.tuning[s] + (capos[s] || 0) + c.f[s]);
                  const { diat } = midiToTreble(sounding);
                  if (diat < minDiat) minDiat = diat;
                  if (diat > maxDiat) maxDiat = diat;
                  if (diat > beatMaxDiat) beatMaxDiat = diat;
                }
                if (isFS && !_boardStroke(c) && !c.roll && (c.mode === 'down' || c.mode === 'up') && noteCnt >= 2) {
                  const aboveTop = beatMaxDiat > 38 ? (beatMaxDiat - 38) * (STAFF_GAP / 2) : 0;
                  maxStaffStrumExt = Math.max(maxStaffStrumExt, aboveTop + 25);
                }
              }
            }
          }

          let staffTop = null;
          if (showStd) {
            const highExt = Math.max(maxDiat > 38 ? (maxDiat - 38) * (STAFF_GAP / 2) + 16 : 20, maxStaffStrumExt);
            const lowStemExtra = (isFS && hasDualInSys) ? 26 : 12;
            const lowExt = (minDiat < 30 ? (30 - minDiat) * (STAFF_GAP / 2) + 14 : 18) + lowStemExtra;
            staffTop = yCursor + Math.max(22, highExt);
            yCursor = staffTop + 4 * STAFF_GAP + Math.max(30, lowExt);
          }
          const baseAboveGap = isPerc ? 16 : (isFS ? (hasDualInSys ? 42 : 24) : 22);
          const tabAboveGap = isPerc ? 16 : Math.max(baseAboveGap, annotPlan?.maxAboveExtent || 0);
          const tabTop = yCursor + tabAboveGap;
          const rows = isPerc ? 4 : 6;
          const rowGap = isPerc ? PERC_GAP : TAB_GAP;
          const tabBot = tabTop + (rows - 1) * rowGap;
          // Stems + beams + stacked bottom articulation rows (guaranteed clear of next system & footer!)
          const bottomPad = isPerc ? 42 : Math.max(62, annotPlan?.maxBelowExtent || 0);
          yCursor = tabBot + bottomPad;
          return {
            tr,
            ti,
            isPerc,
            showStd,
            trackTl,
            startY,
            staffTop,
            tabTop,
            tabBot,
            rows,
            rowGap,
            annotPlan,
            endY: yCursor
          };
        });

        let velTop = null;
        if (S.view.showVelocity) {
          velTop = yCursor + 4;
          yCursor = velTop + VEL_H + 8;
        }
        const totalH = yCursor + 12;
        return { ...sys, sysIdx, topHead, hasVolta, hasMetaRow, metaRowY, hasSectionOrVolta, hasChordDiagram, barGeoms, sysCtx, trackLayouts, velTop, totalH };
      });

      // 4. Paginate systems into pages ('page' / 'spread') or single flow ('flow')
      const pages = [];
      if (isPaged) {
        let curPage = { pageNo: 1, hasHeader: true, systems: [], height: 118 };
        for (const ms of measuredSystems) {
          if (curPage.systems.length > 0 && curPage.height + ms.totalH + 34 > PAGE_MAX_H) {
            pages.push(curPage);
            curPage = { pageNo: pages.length + 1, hasHeader: false, systems: [], height: 28 };
          }
          curPage.systems.push(ms);
          curPage.height += ms.totalH;
        }
        pages.push(curPage);
      } else {
        pages.push({
          pageNo: 1,
          hasHeader: true,
          systems: measuredSystems,
          height: 118 + measuredSystems.reduce((s, m) => s + m.totalH, 0) + 16
        });
      }

      S.lastLayoutInfo = { pages: pages.length, systems: measuredSystems.length, bars: totalBars };

      // 5. Render DOM wrapper (.scorePages, .scoreSpread, or .scoreFlow)
      const rootWrap = document.createElement('div');
      rootWrap.className = isSpread ? 'scoreSpread' : (S.view.layout === 'page' ? 'scorePages' : 'scoreFlow');

      const renderSystemIntoSvg = (svg, ms, yOffset) => {
        const sysG = svgEl(svg, 'g', {
          class: 'scSystem',
          transform: `translate(0 ${yOffset.toFixed(1)})`,
          'data-sys': ms.sysIdx
        });

        const firstTrackL = ms.trackLayouts[0];
        const lastTrackL = ms.trackLayouts[ms.trackLayouts.length - 1];
        const playTop = (firstTrackL.staffTop ?? firstTrackL.tabTop) - 10;
        const playBot = lastTrackL.tabBot + 36;

        // Underlay groups: selection bands & playhead band
        const selGroup = svgEl(sysG, 'g', { class: 'scSelGroup' });
        const playheadGroup = svgEl(sysG, 'g', { class: 'scPlayheadGroup', display: 'none' });
        const playheadBand = svgEl(playheadGroup, 'rect', { class: 'scPlayheadBand', rx: 3 });
        const playheadLine = svgEl(playheadGroup, 'line', { class: 'scPlayheadLine' });

        // Left Grand Brace or System Barline
        const leftX = PAD_X;
        const staffStartX = PAD_X + CLEF_W;
        if (isGrand) {
          drawGrandBrace(sysG, leftX - 4, firstTrackL.staffTop ?? firstTrackL.tabTop, lastTrackL.tabBot, pal);
        } else if (firstTrackL.showStd) {
          svgPath(sysG, `M ${leftX} ${firstTrackL.staffTop} V ${firstTrackL.tabBot}`, pal.barline, 1.5);
        }

        // Draw Clef & String Hints per track at system start
        for (const tl of ms.trackLayouts) {
          if (isGrand) {
            const swatchY = tl.startY + 2;
            svgEl(sysG, 'rect', { x: leftX, y: swatchY, width: 4, height: 11, rx: 2, fill: tl.tr.color });
            const statusFlags = [tl.tr.mute ? 'M' : '', tl.tr.solo ? 'S' : ''].filter(Boolean).join('/');
            const trCapoLbl = tl.tr.kind !== 'percussion' ? _formatCapoLabel(_baseCaposOf(tl.tr), { en: isEn, compact: true }) : '';
            const capoTag = trCapoLbl && !/capo/i.test(tl.tr.name) ? ` · ${trCapoLbl}` : '';
            const lbl = `${tl.tr.index + 1}. ${tl.tr.name}${capoTag}` + (statusFlags ? ` [${statusFlags}]` : '');
            svgText(sysG, leftX + 8, swatchY + 9.5, lbl, tl.tr.index === activeIdx ? pal.ink : pal.muted, 10.5, 'start', tl.tr.index === activeIdx ? 700 : 600);
          }

          if (tl.showStd) {
            for (let l = 0; l < 5; l++) {
              svgPath(sysG, `M ${leftX} ${tl.staffTop + l * STAFF_GAP} H ${staffStartX}`, pal.staff, 0.85);
            }
            drawTrebleClef(sysG, leftX + 4, tl.staffTop, STAFF_GAP, pal.barline);
          }

          if (tl.isPerc) {
            const percLblX = leftX + (isGrand ? 29 : 26);
            for (let r = 0; r < 4; r++) {
              const ry = tl.tabTop + r * tl.rowGap;
              svgPath(sysG, `M ${leftX} ${ry} H ${staffStartX}`, pal.staff, 0.9);
              svgText(sysG, percLblX, ry + 3.2, isEn ? PERC_LANES[r].enLabel : PERC_LANES[r].label, pal.muted, 8.5, 'middle', 600, { class: 'scArcLabel' });
            }
            // Crisp percussion clef bars ||
            svgEl(sysG, 'rect', { x: leftX + 2.5, y: tl.tabTop + 6, width: 2.5, height: tl.tabBot - tl.tabTop - 12, fill: pal.barline });
            svgEl(sysG, 'rect', { x: leftX + 7, y: tl.tabTop + 6, width: 2.5, height: tl.tabBot - tl.tabTop - 12, fill: pal.barline });
          } else {
            for (let s = 0; s < 6; s++) {
              const sy = tl.tabTop + s * tl.rowGap;
              svgPath(sysG, `M ${leftX} ${sy} H ${staffStartX}`, pal.staff, 0.9);
            }
            // Crisp T A B vertical clef
            const tabMid = (tl.tabTop + tl.tabBot) / 2;
            const cxClef = leftX + 19;
            svgText(sysG, cxClef, tabMid - 17, 'T', pal.barline, 14, 'middle', 800, { 'font-family': 'Georgia, serif' });
            svgText(sysG, cxClef, tabMid + 5, 'A', pal.barline, 14, 'middle', 800, { 'font-family': 'Georgia, serif' });
            svgText(sysG, cxClef, tabMid + 27, 'B', pal.barline, 14, 'middle', 800, { 'font-family': 'Georgia, serif' });

            // Subtle open-string tuning hints on system 0 (shifted left of Grand Brace when in Grand Score)
            if (ms.sysIdx === 0 && !narrow) {
              const hintX = leftX - (isGrand ? 17 : 6);
              for (let s = 0; s < 6; s++) {
                const m = tl.tr.tuning[s];
                const nm = s === 0 && m === 64 ? 'e' : _pitch(m);
                svgText(sysG, hintX, tl.tabTop + s * tl.rowGap + 3.2, nm, pal.muted, 8.5, 'end', 600, {
                  'font-family': 'Consolas, monospace'
                });
              }
            }
          }
          svgPath(sysG, `M ${leftX} ${tl.showStd ? tl.staffTop : tl.tabTop} V ${tl.tabBot}`, pal.barline, 1.3);
        }

        // Reuse pre-computed horizontal bar geometry & cross-bar coordinate context from measuredSystems
        const barGeoms = ms.barGeoms;
        const sysCtx = ms.sysCtx;
        const velBeatPoints = [];

        for (let bPos = 0; bPos < barGeoms.length; bPos++) {
          const { bd, barIdx, mb, prevMb, showTS, span, barLeft, barRight, padLeft, tickToCx } = barGeoms[bPos];

          // Measure number + header hit target (+ red diagnostic badge when bar has missing/overfull beats)
          const headerY = ms.topHead - 8;
          svgEl(sysG, 'rect', {
            x: barLeft, y: 2, width: span, height: Math.max(18, headerY),
            class: 'scBarHeaderHit',
            'data-sc-barhead': barIdx
          });
          const barNumCol = bd.barIssue ? pal.danger : pal.muted;
          svgText(sysG, barLeft + 3, headerY, String(barIdx + 1), barNumCol, 10, 'start', 700, {
            'font-family': 'Consolas, monospace'
          });
          if (bd.barIssue && bd.barIssue.message) {
            const numW = String(barIdx + 1).length * 6.5 + 8;
            const rawMsg = isEn
              ? bd.barIssue.message
                .replace(/Short\s+([\d.]+)\s+beats?/gi, '-$1b')
                .replace(/Over\s+([\d.]+)\s+beats?/gi, '+$1b')
                .replace(/Duration overlap/gi, 'Overlap')
                .replace(/缺\s*([\d.]+)\s*拍/g, '-$1b')
                .replace(/超\s*([\d.]+)\s*拍/g, '+$1b')
                .replace(/时值重叠/g, 'Overlap')
              : bd.barIssue.message;
            const maxBadgeW = Math.max(0, span - numW - 6);
            if (maxBadgeW >= 28) {
              const bx = barLeft + numW;
              const bw = Math.min(maxBadgeW, Math.ceil(estimateTextWidth(rawMsg, 8.5)) + 10);
              const badgeG = svgEl(sysG, 'g', { class: 'scBarIssueGroup' });
              svgEl(badgeG, 'rect', {
                x: bx.toFixed(1),
                y: (headerY - 10).toFixed(1),
                width: bw.toFixed(1),
                height: 12.5,
                rx: 2.5,
                fill: pal.danger,
                'fill-opacity': 0.14,
                stroke: pal.danger,
                'stroke-opacity': 0.55,
                'stroke-width': 0.8
              });
              svgText(badgeG, bx + bw / 2, headerY - 0.8, rawMsg, pal.danger, 8.5, 'middle', 700);
            }
          }

          // Volta 1st / 2nd ending bracket (sits cleanly on its own top row above section/capo/tempo when co-occurring!)
          if (mb.ending) {
            const vy = (ms.hasVolta && ms.hasMetaRow) ? 5 : 8;
            svgPath(sysG, `M ${barLeft + 1} ${vy + 11} V ${vy} H ${barRight - 3}`, pal.teal, 1.15);
            svgText(sysG, barLeft + 6, vy + 10, mb.ending + '.', pal.teal, 9.5, 'start', 700);
          }

          // Section Rehearsal Box ([Intro], [A])
          const syMeta = ms.metaRowY;
          let sectionRightX = barLeft + 22;
          const hasSectionBox = !!(mb.section && mb.section !== prevMb?.section);
          if (hasSectionBox) {
            const secText = String(mb.section);
            const sw = Math.max(30, Math.ceil(estimateTextWidth(secText, 10)) + 14);
            const sx = barLeft + 22;
            svgEl(sysG, 'rect', {
              x: sx, y: syMeta, width: sw, height: 17, rx: 3,
              fill: pal.badgeBg, stroke: pal.barline, 'stroke-width': 1.1
            });
            svgText(sysG, sx + sw / 2, syMeta + 12, secText, pal.ink, 10, 'middle', 700);
            sectionRightX = sx + sw;
          }

          // Mid-Song Capo / Spider Capo Badge (placed cleanly after Section box, before Tempo mark)
          if (bd.capoChange) {
            const capoLbl = _formatCapoLabel(bd.capoChange, { compact: true, isMidChange: true, en: isEn });
            const isSpider = !_isUniformCapo(bd.capoChange);
            const textW = estimateTextWidth(capoLbl, 9.5);
            const dotsW = isSpider ? 40 : 0;
            const cw = Math.max(44, Math.ceil(textW) + 12 + dotsW);
            const cxBox = hasSectionBox ? (sectionRightX + 6) : (barLeft + 22);
            const capoCol = isFS ? pal.ink : pal.accent;
            const capoG = svgEl(sysG, 'g', { class: 'scCapoBadge' });
            svgEl(capoG, 'rect', {
              x: cxBox, y: syMeta, width: cw, height: 17, rx: 3,
              fill: pal.badgeBg, stroke: capoCol, 'stroke-width': 1
            });
            if (isSpider) {
              svgText(capoG, cxBox + 6, syMeta + 12, capoLbl, capoCol, 9.5, 'start', 700);
              drawCapoStringDots(capoG, cxBox + cw - 37, syMeta + 8.5, bd.capoChange, pal, capoCol);
            } else {
              svgText(capoG, cxBox + cw / 2, syMeta + 12, capoLbl, capoCol, 9.5, 'middle', 700);
            }
            sectionRightX = cxBox + cw;
          }

          // Bar-start tempo change marker (placed after section & bar-start capo badges)
          if (bd.tempoMark != null) {
            const tx = (hasSectionBox || bd.capoChange) ? (sectionRightX + 8) : (barLeft + 24);
            const tLbl = `♩=${bd.tempoMark}`;
            svgText(sysG, tx, syMeta + 12, tLbl, pal.accent, 10, 'start', 700, {
              class: 'scTempoMark',
              'font-family': 'Consolas, monospace'
            });
            sectionRightX = Math.max(sectionRightX, tx + estimateTextWidth(tLbl, 10) + 4);
          }

          // Chronological layout pass for mid-bar capo badges + mid-bar tempo markers (tick > 0)
          const midMetaEvents = [];
          if (bd.midCapoChanges && bd.midCapoChanges.length) {
            for (const mc of bd.midCapoChanges) midMetaEvents.push({ kind: 'capo', tick: mc.tick, data: mc });
          }
          if (bd.midTempoChanges && bd.midTempoChanges.length) {
            for (const mt of bd.midTempoChanges) midMetaEvents.push({ kind: 'tempo', tick: mt.tick, data: mt });
          }
          midMetaEvents.sort((a, z) => (a.tick - z.tick) || (a.kind === 'capo' ? -1 : 1));
          for (const ev of midMetaEvents) {
            const targetCx = tickToCx.get(ev.tick) ?? (barLeft + padLeft + (ev.tick / Math.max(1, mb.len || 3840)) * Math.max(16, span - padLeft - 12));
            if (ev.kind === 'capo') {
              const mc = ev.data;
              const mcLbl = _formatCapoLabel(mc.capos, { compact: true, isMidChange: true, en: isEn });
              const isSpider = !_isUniformCapo(mc.capos);
              const textW = estimateTextWidth(mcLbl, 9.5);
              const dotsW = isSpider ? 40 : 0;
              const cw = Math.max(44, Math.ceil(textW) + 12 + dotsW);
              const minX = Math.max(barLeft + 18, sectionRightX + 6);
              const maxX = Math.max(minX, barRight - cw - 3);
              const cxBox = _clamp(targetCx - cw / 2, minX, maxX);
              const capoCol = isFS ? pal.ink : pal.accent;
              const capoG = svgEl(sysG, 'g', { class: 'scCapoBadge' });
              svgEl(capoG, 'rect', {
                x: cxBox.toFixed(1), y: syMeta, width: cw, height: 17, rx: 3,
                fill: pal.badgeBg, stroke: capoCol, 'stroke-width': 1
              });
              if (isSpider) {
                svgText(capoG, cxBox + 6, syMeta + 12, mcLbl, capoCol, 9.5, 'start', 700);
                drawCapoStringDots(capoG, cxBox + cw - 37, syMeta + 8.5, mc.capos, pal, capoCol);
              } else {
                svgText(capoG, cxBox + cw / 2, syMeta + 12, mcLbl, capoCol, 9.5, 'middle', 700);
              }
              sectionRightX = Math.max(sectionRightX, cxBox + cw);
            } else {
              const mt = ev.data;
              const tLbl = `♩=${mt.bpm}`;
              const tw = estimateTextWidth(tLbl, 9.6) + 4;
              const minX = Math.max(barLeft + 20, sectionRightX + 6);
              const maxX = Math.max(minX, barRight - tw - 2);
              const tx = _clamp(targetCx - tw / 2, minX, maxX);
              svgText(sysG, tx, syMeta + 12, tLbl, pal.accent, 9.6, 'start', 700, {
                class: 'scMidTempoMark',
                'font-family': 'Consolas, monospace'
              });
              sectionRightX = Math.max(sectionRightX, tx + tw);
            }
          }

          // Chord Name & Mini Chord-Box Diagram
          if (mb.name) {
            const chordTopY = (ms.hasVolta && ms.hasMetaRow) ? 45 : (ms.hasSectionOrVolta ? 26 : 6);
            const chordCx = Math.max(barLeft + 34, barLeft + Math.min(44, span * 0.28));
            drawChordDiagram(sysG, chordCx, chordTopY, mb.name, pal);
          }

          // Draw Time Signature on bar if needed
          if (showTS) {
            const tsX = barLeft + (mb.repeatStart ? 24 : 16);
            for (const tl of ms.trackLayouts) {
              if (tl.showStd) drawTimeSig(sysG, tsX, tl.staffTop, 4 * STAFF_GAP, mb.n || 4, mb.d || 4, pal);
              drawTimeSig(sysG, tsX, tl.tabTop, (tl.rows - 1) * tl.rowGap, mb.n || 4, mb.d || 4, pal);
            }
          }

          // Draw per-track staff contents + interactive hit targets
          for (let tPos = 0; tPos < ms.trackLayouts.length; tPos++) {
            const tl = ms.trackLayouts[tPos];
            const pt = bd.perTrack[tPos];
            const trackItems = pt.items.map(it => ({ ...it, cx: tickToCx.get(it.x) ?? (barLeft + padLeft) }));

            // Interactive beat hit rectangles (underneath glyphs)
            const listForBar = [];
            for (let j = 0; j < trackItems.length; j++) {
              const it = trackItems[j];
              const colLeft = j === 0 ? barLeft + 2 : (trackItems[j - 1].cx + it.cx) / 2;
              const colRight = j + 1 < trackItems.length ? (it.cx + trackItems[j + 1].cx) / 2 : barRight - 2;
              const fullTop = (tl.staffTop ?? tl.tabTop) - 10;
              const fullBottom = tl.tabBot + 10;
              const key = `${tl.tr.index}:${barIdx}:${it.x}`;

              const firstStr = it.c?.f ? it.c.f.findIndex(v => v != null) : -1;
              const meta = {
                sysIdx: ms.sysIdx,
                sysTopY: yOffset,
                svg,
                trackIdx: tl.tr.index,
                barIdx,
                x: it.x,
                cx: it.cx,
                colLeft,
                colRight,
                tabTop: tl.tabTop,
                tabBot: tl.tabBot,
                fullTop,
                fullBottom,
                rowGap: tl.rowGap,
                rows: tl.rows,
                firstPlayedString: firstStr >= 0 ? firstStr : null
              };
              S.beatMetaMap.set(key, meta);
              listForBar.push(meta);

              const targetRect = svgEl(sysG, 'rect', {
                x: colLeft.toFixed(1),
                y: fullTop.toFixed(1),
                width: Math.max(8, colRight - colLeft).toFixed(1),
                height: (fullBottom - fullTop).toFixed(1),
                rx: 3,
                class: 'scBeatTarget',
                'data-sc-beat': key
              });

              // Informative tooltip (first-principle physical descriptions)
              const beatUnit = 3840 / (pt.bar.d || 4);
              const beatNo = Math.floor(it.x / beatUnit) + 1;
              let tip = isEn ? `Bar ${barIdx + 1} · Beat ${beatNo}` : `第 ${barIdx + 1} 小节 · 第 ${beatNo} 拍`;
              if (it.hits?.length && (tl.isPerc || (!it.rest && !it.tie && !_hasPitch(it.c)))) {
                for (const hit of it.hits) {
                  let kind = hit[2] || 'body';
                  if (kind === 'body' && tl.tr.pmBass && hit[3] == null) kind = 'pm';
                  const lane = PERC_LANES.find(l => l.key === kind) || PERC_LANES[2];
                  tip += isEn
                    ? ` · ${lane.enDesc} (Vel ${hit[1] || 68})`
                    : ` · ${lane.desc} (力度 ${hit[1] || 68})`;
                }
              } else if (it.tie && !_hasPitch(it.c)) {
                tip += isEn ? ' · Tied Sustain (press L to remove)' : ' · 连音延音 Tie（再按 L 移除）';
              } else if (it.rest && !_hasPitch(it.c)) {
                tip += isEn ? ' · Rest (press R to remove)' : ' · 休止符（按 R 移除）';
              } else if (it.c && _hasPitch(it.c)) {
                const notesDesc = [];
                const barCapos = pt.barCapos || _effectiveCapoAt(tl.tr, barIdx);
                for (let s = 0; s < 6; s++) {
                  if (it.c.f[s] == null) continue;
                  const fx = it.c.fx?.[s];
                  const sc = barCapos[s] || 0;
                  const m = fx?.pitch ?? (tl.tr.tuning[s] + sc + it.c.f[s]);
                  let fretText;
                  if (fx?.dead) {
                    fretText = '×';
                  } else if (S.view.absoluteFrets && sc > 0 && fx?.touch != null) {
                    fretText = isEn ? `Board ${fx.touch + sc}` : `实际指板 ${fx.touch + sc} 品`;
                  } else if (S.view.absoluteFrets && sc > 0 && it.c.f[s] > 0) {
                    fretText = isEn ? `Board ${it.c.f[s] + sc}` : `实际指板 ${it.c.f[s] + sc} 品`;
                  } else if (sc > 0 && it.c.f[s] > 0) {
                    fretText = isEn ? `Fret ${it.c.f[s]} (Board ${it.c.f[s] + sc})` : `${it.c.f[s]}品(实际指板 ${it.c.f[s] + sc} 品)`;
                  } else {
                    fretText = isEn ? `Fret ${it.c.f[s]}` : `${it.c.f[s]}品`;
                  }
                  notesDesc.push(isEn
                    ? `Str ${s + 1} ${fretText}${fx?.pitch != null ? '◇' : ''} (${_pitchOctave(m)})`
                    : `${s + 1}弦${fretText}${fx?.pitch != null ? '◇' : ''}(${_pitchOctave(m)})`);
                }
                tip += ' · ' + notesDesc.join(' ');
              } else {
                tip += isEn ? ' · Click to enter note' : ' · 点击录入音符';
              }
              svgEl(targetRect, 'title', null, tip);
            }
            S.barBeatsMap.set(`${tl.tr.index}:${barIdx}`, listForBar);

            const barCapos = pt.barCapos || _effectiveCapoAt(tl.tr, barIdx, 0);
            const poly = tl.annotPlan?.barPolys?.get(barIdx) ?? ((!tl.isPerc && isFS) ? analyzePolyphonicBar(trackItems) : null);

            // Screen-only red highlight for missing / overfull / colliding beat segments (hidden in @media print)
            if (pt.rhythmIssue && !tl.isPerc) {
              const ri = pt.rhythmIssue;
              const barLen = Math.max(1, pt.bar?.len || mb.len || 3840);
              const issueTop = (tl.staffTop ?? tl.tabTop) - 4;
              const issueBot = tl.tabBot + 4;
              const issueH = Math.max(12, issueBot - issueTop);
              const issueG = svgEl(sysG, 'g', { class: 'scBarIssueGroup', 'pointer-events': 'none' });
              const mapTickToX = (t) => {
                if (t <= 1) return barLeft + 1.5;
                if (t >= barLen - 1) return barRight - 1.5;
                if (tickToCx.has(t)) return _clamp(tickToCx.get(t) - 6, barLeft + 1.5, barRight - 4);
                // Interpolate between neighboring tick positions when gap boundary isn't an exact column
                const contentL = barLeft + padLeft;
                const contentR = Math.max(contentL + 8, barRight - 8);
                return _clamp(contentL + (t / barLen) * (contentR - contentL), barLeft + 1.5, barRight - 4);
              };
              for (const [gStart, gEnd] of ri.gaps || []) {
                const wholeEmpty = gStart <= 1 && gEnd >= barLen - 1;
                const gx1 = wholeEmpty ? (barLeft + 1.5) : mapTickToX(gStart);
                const gx2 = wholeEmpty ? (barRight - 1.5) : (gEnd >= barLen - 1 ? barRight - 1.5 : Math.max(gx1 + 10, mapTickToX(gEnd)));
                const gw = Math.max(8, gx2 - gx1);
                svgEl(issueG, 'rect', {
                  x: gx1.toFixed(1),
                  y: issueTop.toFixed(1),
                  width: gw.toFixed(1),
                  height: issueH.toFixed(1),
                  rx: 2,
                  fill: pal.danger,
                  'fill-opacity': 0.11,
                  stroke: pal.danger,
                  'stroke-opacity': 0.48,
                  'stroke-width': 1,
                  'stroke-dasharray': '4 2.5'
                });
                svgEl(issueG, 'rect', {
                  x: gx1.toFixed(1),
                  y: issueTop.toFixed(1),
                  width: gw.toFixed(1),
                  height: 2.5,
                  fill: pal.danger,
                  'fill-opacity': 0.82
                });
              }
              for (const [cStart, cEnd] of ri.collisions || []) {
                const cx1 = mapTickToX(cStart);
                const cx2 = Math.max(cx1 + 12, mapTickToX(cEnd));
                svgEl(issueG, 'rect', {
                  x: cx1.toFixed(1),
                  y: issueTop.toFixed(1),
                  width: Math.max(10, cx2 - cx1).toFixed(1),
                  height: issueH.toFixed(1),
                  rx: 2,
                  fill: pal.danger,
                  'fill-opacity': 0.15,
                  stroke: pal.danger,
                  'stroke-opacity': 0.65,
                  'stroke-width': 1
                });
              }
              if (ri.over > 1) {
                svgEl(issueG, 'rect', {
                  x: (barRight - 14).toFixed(1),
                  y: issueTop.toFixed(1),
                  width: 12.5,
                  height: issueH.toFixed(1),
                  fill: pal.danger,
                  'fill-opacity': 0.18
                });
                svgPath(issueG, `M ${(barRight - 1).toFixed(1)} ${issueTop.toFixed(1)} V ${issueBot.toFixed(1)}`, pal.danger, 2.2);
              }
            }

            // Engrave standard staff (if enabled)
            if (tl.showStd) {
              drawStandardStaff(sysG, pt.bar, trackItems, tl.tr.tuning, barCapos, tl.staffTop, STAFF_GAP, barLeft, barRight, pal, isFS, poly, tl.tr.bars, barIdx, tl.tr, tl.trackTl);
            }

            // Engrave TAB or Percussion staff
            if (tl.isPerc) {
              drawPercussionStaff(sysG, tl.tr, pt.bar, trackItems, tl.tabTop, tl.rowGap, barLeft, barRight, pal);
            } else {
              const hasStr0Slur = !!tl.annotPlan?.barStr0Slur?.get(barIdx);
              drawTabStaff(sysG, tl.tr, barIdx, pt.bar, trackItems, tl.tr.bars, safeTm, tl.tabTop, tl.rowGap, barLeft, barRight, pal, barCapos, !!S.view.absoluteFrets, isFS, poly, sysCtx, !!tl.annotPlan, padLeft, hasStr0Slur, tl.trackTl);
            }

            // Collect active-track beats for velocity lane
            if (S.view.showVelocity && tl.tr.index === activeIdx) {
              for (const it of trackItems) {
                const hasNote = _hasPitch(it.c) || (it.hits && it.hits.length > 0);
                const vel = it.c?.v ?? it.hits?.[0]?.[1] ?? 0;
                velBeatPoints.push({ barIdx, x: it.x, cx: it.cx, v: hasNote ? _clamp(vel || 76, 1, 127) : 0, hasNote });
              }
            }
          }

          // Measure barlines spanning all visible tracks cleanly
          const blTop = firstTrackL.staffTop ?? firstTrackL.tabTop;
          const blBot = lastTrackL.tabBot;
          if (mb.repeatStart) {
            drawBarlines(sysG, barLeft, blTop, blBot, { repeatStart: true }, pal);
          } else if (bPos > 0) {
            drawBarlines(sysG, barLeft, blTop, blBot, {}, pal);
          }
          const isVeryLast = barIdx === totalBars - 1;
          drawBarlines(sysG, barRight, blTop, blBot, {
            repeatEnd: !!mb.repeatEnd,
            repeatCount: mb.repeatEnd,
            isFinal: isVeryLast && !mb.repeatEnd
          }, pal);
        }

        // Render pre-packed, zero-collision above-TAB & below-TAB system annotations cleanly above barlines
        for (const tl of ms.trackLayouts) {
          if (!tl.isPerc && tl.annotPlan) {
            renderTrackSystemAnnotations(sysG, tl.tabTop, tl.tabBot, tl.annotPlan, pal, isFS);
          }
        }

        // Optional collapsible Velocity Bar Lane directly under system
        if (S.view.showVelocity && ms.velTop != null) {
          const velG = svgEl(sysG, 'g', { class: 'scVelGroup' });
          svgEl(velG, 'rect', {
            x: staffStartX, y: ms.velTop, width: ms.availW, height: VEL_H,
            rx: 4, fill: pal.velBg, stroke: pal.badgeBorder, 'stroke-width': 0.8
          });
          svgText(velG, leftX + 18, ms.velTop + VEL_H / 2 + 3.5, isEn ? 'Vel' : '力度', pal.muted, 9.5, 'middle', 600);
          // 50% dashed reference line
          svgPath(velG, `M ${staffStartX} ${ms.velTop + VEL_H * 0.5} H ${staffStartX + ms.availW}`, pal.badgeBorder, 0.7, { 'stroke-dasharray': '3 3' });

          for (const vb of velBeatPoints) {
            if (!vb.hasNote) continue;
            const colG = svgEl(velG, 'g', { class: 'scVelCol' });
            const bh = Math.max(3, (vb.v / 127) * (VEL_H - 8));
            const by = ms.velTop + VEL_H - 2 - bh;
            const isCur = vb.barIdx === st.pos.i && vb.x === st.pos.x;
            svgEl(colG, 'rect', {
              x: (vb.cx - 5).toFixed(1),
              y: by.toFixed(1),
              width: 10,
              height: bh.toFixed(1),
              rx: 2,
              fill: isCur ? pal.velActive : pal.velBar,
              class: 'scVelBar'
            });
            svgText(colG, vb.cx, ms.velTop + 9, vb.v, pal.muted, 8, 'middle', 600, { class: 'scVelVal' });
            svgEl(colG, 'rect', {
              x: (vb.cx - 9).toFixed(1),
              y: ms.velTop,
              width: 18,
              height: VEL_H,
              class: 'scVelHit',
              'data-sc-vel': '1',
              'data-bar': vb.barIdx,
              'data-x': vb.x,
              'data-vtop': ms.velTop,
              'data-vh': VEL_H
            });
          }
        }

        // Foreground focus cursor rectangle
        const cursorGroup = svgEl(sysG, 'g', { class: 'scCursorGroup', display: 'none' });
        const cursorRect = svgEl(cursorGroup, 'rect', { class: 'scCursorRect', rx: 3.5 });

        S.systemsMeta.push({
          sysIdx: ms.sysIdx,
          svg,
          sysTopY: yOffset,
          sysBotY: yOffset + ms.totalH,
          playTop,
          playBot,
          selGroup,
          playheadGroup,
          playheadBand,
          playheadLine,
          cursorGroup,
          cursorRect
        });
      };

      // Build page cards ('page' / 'spread') or seamless flow SVG stack ('flow')
      for (const pg of pages) {
        const pageDiv = document.createElement('div');
        pageDiv.className = isPaged ? 'scorePage' : 'scFlowInner';

        const footH = isPaged ? 30 : 12;
        const svgH = Math.max(220, pg.height + footH);
        const svg = svgEl(pageDiv, 'svg', {
          class: 'scSvg',
          viewBox: `0 0 ${PAGE_W} ${svgH}`,
          role: 'region',
          'aria-label': isEn ? `Score Page ${pg.pageNo}` : `乐谱第 ${pg.pageNo} 页`
        });

        let yOff = isPaged ? 14 : 8;
        if (pg.hasHeader) {
          yOff = drawPageHeader(svg, project, tracks, activeIdx, isGrand, PAGE_W, PAD_X, pal, isFS) + 8;
        }

        for (const ms of pg.systems) {
          renderSystemIntoSvg(svg, ms, yOff);
          yOff += ms.totalH;
        }

        // Page number footer in Page / Spread View
        if (isPaged) {
          const fy = svgH - 12;
          svgText(svg, PAD_X, fy, isEn ? 'Genmu · Acoustic Steel-String Fingerstyle' : '弦木 · 钢弦指弹', pal.muted, 9.5, 'start', 500);
          svgText(svg, PAGE_W - PAD_X, fy, isEn ? `Page ${pg.pageNo} / ${pages.length}` : `第 ${pg.pageNo} / ${pages.length} 页`, pal.muted, 9.5, 'end', 600, {
            'font-family': 'Consolas, monospace'
          });
        }

        rootWrap.appendChild(pageDiv);
      }

      S.viewportEl.replaceChildren(rootWrap);

      // Position focus cursor, range selection & playhead immediately
      updateCursor(st.pos, st.selection);
      if (st.running && st.playPos) {
        followPlayback(st.playPos.i, st.playPos.x, false);
      }
    }

    // ----------------------------------------------------------------------
    // Public API
    // ----------------------------------------------------------------------
    function init(el, cbs = {}) {
      if (S.resizeObs) {
        S.resizeObs.disconnect();
        S.resizeObs = null;
      }
      S.containerEl = el;
      S.callbacks = cbs || {};
      loadPrefs();
      applyThemeToDOM();

      if (S.containerEl) {
        // Use containerEl directly if it already has .scoreViewport, else mount one
        if (S.containerEl.classList.contains('scoreViewport')) {
          S.viewportEl = S.containerEl;
        } else {
          S.viewportEl = S.containerEl.querySelector(':scope > .scoreViewport');
          if (!S.viewportEl) {
            S.viewportEl = document.createElement('div');
            S.viewportEl.className = 'scoreViewport';
            S.viewportEl.tabIndex = 0;
            S.viewportEl.setAttribute('aria-label', _isEn() ? 'Interactive Vector Score' : '交互式矢量乐谱');
            S.containerEl.appendChild(S.viewportEl);
          }
        }
        bindEvents();

        if (typeof ResizeObserver === 'function') {
          S.resizeObs = new ResizeObserver(() => {
            if (!S.viewportEl || !S.lastProject) return;
            const w = S.viewportEl.clientWidth;
            // Re-render only when crossing desktop/mobile responsive threshold cleanly
            if (w > 40 && ((w < 620) !== (S.lastViewportW < 620))) {
              render(S.lastProject, S.lastTm, S.lastState);
            }
          });
          S.resizeObs.observe(S.viewportEl);
        }
      }
      return api;
    }

    function setTheme(opts = {}) {
      let changed = false;
      if (opts.ui && VALID_UI.has(opts.ui) && opts.ui !== S.theme.ui) {
        S.theme.ui = opts.ui;
        changed = true;
      }
      if (opts.paper && VALID_PAPER.has(opts.paper) && opts.paper !== S.theme.paper) {
        S.theme.paper = opts.paper;
        changed = true;
      }
      applyThemeToDOM();
      savePrefs();
      if (changed && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('genmu:themechange', { detail: { ...S.theme } }));
      }
      if (S.lastProject && S.viewportEl) {
        render(S.lastProject, S.lastTm, S.lastState);
      }
      return { ...S.theme };
    }

    function getTheme() {
      return { ...S.theme };
    }

    function setView(opts = {}) {
      let changed = false;
      if (opts.layout && VALID_LAYOUT.has(opts.layout) && opts.layout !== S.view.layout) {
        S.view.layout = opts.layout;
        changed = true;
      }
      if (typeof opts.showStaff === 'boolean' && opts.showStaff !== S.view.showStaff) {
        S.view.showStaff = opts.showStaff;
        changed = true;
      }
      if (typeof opts.grandScore === 'boolean' && opts.grandScore !== S.view.grandScore) {
        S.view.grandScore = opts.grandScore;
        changed = true;
      }
      if (typeof opts.zoom === 'number' && Number.isFinite(opts.zoom)) {
        const z = _clamp(opts.zoom, 0.6, 1.8);
        if (Math.abs(z - S.view.zoom) > 0.001) {
          S.view.zoom = z;
          changed = true;
        }
      }
      if (typeof opts.showVelocity === 'boolean' && opts.showVelocity !== S.view.showVelocity) {
        S.view.showVelocity = opts.showVelocity;
        changed = true;
      }
      if (typeof opts.absoluteFrets === 'boolean' && opts.absoluteFrets !== S.view.absoluteFrets) {
        S.view.absoluteFrets = opts.absoluteFrets;
        changed = true;
      }
      if (opts.notationStyle && VALID_NOTATION_STYLE.has(opts.notationStyle) && opts.notationStyle !== S.view.notationStyle) {
        S.view.notationStyle = opts.notationStyle;
        changed = true;
      }
      savePrefs();
      if (changed && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('genmu:viewchange', { detail: { ...S.view } }));
      }
      if (S.lastProject && S.viewportEl) {
        render(S.lastProject, S.lastTm, S.lastState);
      }
      return { ...S.view };
    }

    function getView() {
      return { ...S.view };
    }

    let _printRestoreLayout = null;
    function enterPrintMode() {
      if (_printRestoreLayout != null) return;
      if (S.view.layout !== 'page') {
        _printRestoreLayout = S.view.layout;
        S.view.layout = 'page';
        if (S.lastProject && S.viewportEl) render(S.lastProject, S.lastTm, S.lastState);
      }
    }
    function exitPrintMode() {
      if (_printRestoreLayout == null) return;
      S.view.layout = _printRestoreLayout;
      _printRestoreLayout = null;
      if (S.lastProject && S.viewportEl) render(S.lastProject, S.lastTm, S.lastState);
    }

    function print() {
      enterPrintMode();
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
      }
    }

    function getLayoutInfo() {
      return { ...S.lastLayoutInfo };
    }

    function renderPreviewSVG(rawProject, opts = {}) {
      if (typeof document === 'undefined' || !rawProject || typeof rawProject !== 'object') return '';
      try {
        const reqBars = Math.max(1, Math.min(Number(opts.maxBars) || 2, 8));
        if (Array.isArray(rawProject.tracks) && rawProject.tracks.length > 32) return '';
        const slim = {
          ...rawProject,
          bars: Array.isArray(rawProject.bars) ? rawProject.bars.slice(0, reqBars + 1) : rawProject.bars,
          tracks: Array.isArray(rawProject.tracks)
            ? rawProject.tracks.map(t => (t && typeof t === 'object'
              ? { ...t, bars: Array.isArray(t.bars) ? t.bars.slice(0, reqBars + 1) : t.bars }
              : t))
            : rawProject.tracks
        };
        const cloned = JSON.parse(JSON.stringify(slim));
        const project = typeof validate === 'function' ? validate(cloned) : cloned;
        const { tracks, activeIdx } = getProjectTracks(project);
        if (!tracks.length) return '';
        const tr = tracks.find(t => t.kind !== 'percussion' && Array.isArray(t.bars) && t.bars.length) || tracks[activeIdx] || tracks[0];
        if (!tr || !Array.isArray(tr.bars) || !tr.bars.length) return '';
        const maxBars = Math.max(1, Math.min(reqBars, tr.bars.length));
        for (let i = 0; i < maxBars; i++) {
          const b = tr.bars[i];
          if (!b || !Number.isFinite(b.len) || b.len < 1 || b.len > 245760 ||
              !Number.isFinite(b.n) || b.n < 1 || b.n > 64 ||
              !Number.isFinite(b.d) || b.d < 1 || b.d > 128) return '';
        }
        const isPerc = tr.kind === 'percussion';
        const isFS = S.view.notationStyle === 'fingerstyle';
        const W = 540, H = 126;
        const leftX = 8, clefW = 30, staffStartX = leftX + clefW, rightPad = 8;
        const availW = W - staffStartX - rightPad;
        const rowGap = isPerc ? 14 : 11;
        const rows = isPerc ? 4 : 6;
        const tabTop = 18;
        const tabBot = tabTop + (rows - 1) * rowGap;
        const pal = {
          ink: 'var(--ui-text, #eef1f4)',
          muted: 'var(--ui-text-secondary, #98a3ad)',
          staff: 'var(--ui-border-strong, #46505d)',
          staffLight: 'var(--ui-border, #2b313a)',
          barline: 'var(--ui-text-secondary, #98a3ad)',
          accent: 'var(--ui-accent, #f5a642)',
          teal: 'var(--ui-signal, #4fd1a5)',
          blue: 'var(--ui-accent, #f5a642)',
          danger: 'var(--ui-danger, #f87171)',
          halo: 'var(--ui-panel-alt, #171a1f)',
          badgeBg: 'var(--ui-elevated, #242930)',
          badgeBorder: 'var(--ui-border, #2b313a)',
          velBg: 'var(--ui-elevated, #242930)',
          velBar: 'var(--ui-text-secondary, #98a3ad)',
          velActive: 'var(--ui-accent, #f5a642)'
        };
        const safeTm = _fallbackTiming(project, tr.bars);
        const trackTl = !isPerc && typeof buildTuningTimeline === 'function' ? buildTuningTimeline(tr) : null;
        const noPos = { i: -1, x: -1, s: -1 };
        const barDatas = [];
        for (let i = 0; i < maxBars; i++) {
          barDatas.push(computeBarLayoutData([tr], i, 480, tr.index, noPos, isFS, false));
        }
        const totalDemand = barDatas.reduce((s, d) => s + Math.max(1, d.demand || 1), 0);
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('xmlns', SVG_NS);
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        svg.setAttribute('class', 'hmMiniScoreSvg');
        svg.setAttribute('aria-hidden', 'true');
        const g = svgEl(svg, 'g', { class: 'scMiniSys' });

        // Clef lines + T A B / percussion clef
        for (let r = 0; r < rows; r++) {
          const ry = tabTop + r * rowGap;
          svgPath(g, `M ${leftX} ${ry} H ${staffStartX}`, pal.staff, 0.9);
        }
        svgPath(g, `M ${leftX} ${tabTop} V ${tabBot}`, pal.barline, 1.3);
        if (isPerc) {
          svgEl(g, 'rect', { x: leftX + 7, y: tabTop + 4, width: 2.4, height: tabBot - tabTop - 8, fill: pal.barline });
          svgEl(g, 'rect', { x: leftX + 12, y: tabTop + 4, width: 2.4, height: tabBot - tabTop - 8, fill: pal.barline });
        } else {
          const tabMid = (tabTop + tabBot) / 2;
          svgText(g, leftX + 15, tabMid - 13, 'T', pal.barline, 11, 'middle', 800, { 'font-family': 'Georgia, serif' });
          svgText(g, leftX + 15, tabMid + 4, 'A', pal.barline, 11, 'middle', 800, { 'font-family': 'Georgia, serif' });
          svgText(g, leftX + 15, tabMid + 21, 'B', pal.barline, 11, 'middle', 800, { 'font-family': 'Georgia, serif' });
        }

        let curX = staffStartX;
        const barGeoms = [];
        const sysBarSet = new Set();
        const sysBeatCx = new Map();
        for (let i = 0; i < maxBars; i++) {
          const bd = barDatas[i];
          const mb = bd.masterBar;
          const prevMb = i > 0 ? barDatas[i - 1].masterBar : null;
          const showTS = i === 0 || (prevMb && (mb.n !== prevMb.n || mb.d !== prevMb.d));
          const span = maxBars === 1 ? availW : (availW * Math.max(1, bd.demand || 1) / totalDemand);
          const barLeft = curX;
          const barRight = i === maxBars - 1 ? (staffStartX + availW) : (curX + span);
          curX = barRight;
          const padLeft = (showTS ? 26 : 12) + (mb.repeatStart ? 10 : 0);
          const padRight = 12 + (mb.repeatEnd ? 8 : 0);
          const usable = Math.max(20, (barRight - barLeft) - padLeft - padRight);
          const tickToCx = new Map();
          const ticks = bd.ticks || [];
          const weights = bd.weights || [];
          const sumW = weights.reduce((a, b) => a + b, 0) || 1;
          let accW = 0;
          for (let ti = 0; ti < ticks.length; ti++) {
            const frac = ticks.length <= 1 ? 0.14 : (accW / sumW);
            const cx = barLeft + padLeft + frac * usable;
            tickToCx.set(ticks[ti], cx);
            sysBeatCx.set(`${i}:${ticks[ti]}`, cx);
            accW += weights[ti] || 1;
          }
          sysBarSet.add(i);
          barGeoms.push({ bd, barIdx: i, mb, showTS, barLeft, barRight, padLeft, tickToCx });
        }

        const sysCtx = {
          barSet: sysBarSet,
          beatCx: sysBeatCx,
          barGeoms,
          barMap: new Map(barGeoms.map(bg => [bg.barIdx, bg]))
        };

        for (let i = 0; i < barGeoms.length; i++) {
          const { bd, barIdx, mb, showTS, barLeft, barRight, padLeft, tickToCx } = barGeoms[i];
          const pt = bd.perTrack[0];
          const trackItems = pt.items.map(it => ({ ...it, cx: tickToCx.get(it.x) ?? (barLeft + padLeft) }));
          if (showTS) {
            drawTimeSig(g, barLeft + (mb.repeatStart ? 20 : 12), tabTop, (rows - 1) * rowGap, mb.n || 4, mb.d || 4, pal);
          }
          if (isPerc) {
            drawPercussionStaff(g, tr, pt.bar, trackItems, tabTop, rowGap, barLeft, barRight, pal);
          } else {
            const barCapos = _effectiveCapoAt(tr, barIdx, 0);
            const poly = isFS ? analyzePolyphonicBar(trackItems) : null;
            drawTabStaff(g, tr, barIdx, pt.bar, trackItems, tr.bars, safeTm, tabTop, rowGap, barLeft, barRight, pal, barCapos, false, isFS, poly, sysCtx, false, padLeft, false, trackTl);
          }
          if (mb.repeatStart) drawBarlines(g, barLeft, tabTop, tabBot, { repeatStart: true }, pal);
          else if (i > 0) drawBarlines(g, barLeft, tabTop, tabBot, {}, pal);
          drawBarlines(g, barRight, tabTop, tabBot, {
            repeatEnd: !!mb.repeatEnd,
            repeatCount: mb.repeatEnd,
            isFinal: (barIdx === tr.bars.length - 1) && !mb.repeatEnd
          }, pal);
        }
        return svg.outerHTML;
      } catch (_) {
        return '';
      }
    }

    function destroy() {
      if (S.resizeObs) {
        S.resizeObs.disconnect();
        S.resizeObs = null;
      }
      if (S.listenerAbort) {
        S.listenerAbort.abort();
        S.listenerAbort = null;
      }
      S.beatMetaMap.clear();
      S.barBeatsMap.clear();
      S.systemsMeta = [];
    }

    // Apply default attributes immediately on script load so FOUC never occurs
    loadPrefs();
    applyThemeToDOM();

    S.setView = setView;
    S.render = render;
    S.enterPrintMode = enterPrintMode;
    S.exitPrintMode = exitPrintMode;

    const api = {
      init,
      setTheme,
      getTheme,
      setView,
      getView,
      render,
      renderPreviewSVG,
      updateCursor,
      followPlayback,
      clearPlayhead,
      getFollowState,
      setFollowMode,
      recenter,
      scrollToBeat,
      print,
      getLayoutInfo,
      destroy
    };

    return api;
  })();

  if (typeof window !== 'undefined') {
    window.ScoreCanvas = ScoreCanvas;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ScoreCanvas;
  }
})(typeof window !== 'undefined' ? window : globalThis);
