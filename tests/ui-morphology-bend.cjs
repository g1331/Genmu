'use strict';
const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

(async () => {
  console.log('=== PR #39: UI Control Morphology, Home 2-Bar SVG Previews & Interactive 2D Bend Editor ===');
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ offline: true, locale: 'zh-CN', viewport: { width: 1360, height: 840 } });
    const errors = [];
    page.on('pageerror', err => errors.push(String(err)));

    await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });
    await page.waitForSelector('#homeView:not([hidden])');

    // -----------------------------------------------------------------------
    // 1. Home Screen: Real 2-Bar ScoreCanvas Miniature SVG Previews
    // -----------------------------------------------------------------------
    await page.evaluate(async () => {
      const d1 = example(); d1.title = '暮色里的风';
      const d2 = exampleDuo(); d2.title = '晨光 · 双吉他';
      const d3 = blank(); d3.title = 'DADGAD 练习'; d3.tuning = [62, 57, 55, 50, 45, 38]; d3.tracks[0].tuning = [...d3.tuning];
      d3.bars = [bar(4, 4), bar(4, 4)]; d3.tracks[0].bars = d3.bars; syncActiveTrack(d3);
      d3.bars[0].cols[0] = { mode: 'pick', v: 84, f: [0, null, 2, 0, null, 0], fx: { 0: { len: 960 }, 2: { len: 960 }, 3: { len: 960 }, 5: { len: 960 } } };
      d3.bars[1].cols[0] = { mode: 'pick', v: 84, f: [7, null, 5, null, null, 0], fx: { 0: { len: 1920 }, 2: { len: 1920 }, 5: { len: 1920 } } };
      await PracticeKit.recent.save(validate(clone(d1)), { id: 'pr39_home_1' });
      await PracticeKit.recent.save(validate(clone(d2)), { id: 'pr39_home_2' });
      await PracticeKit.recent.save(validate(clone(d3)), { id: 'pr39_home_3' });
      setHomeView(true);
    });
    await page.waitForFunction(() => {
      const thumbs = [...document.querySelectorAll('#hmLibGrid .hmCardThumb svg.hmMiniScoreSvg:not(.hmMiniSkeleton)')];
      return thumbs.length >= 3;
    }, { timeout: 10000 });

    const homeCheck = await page.evaluate(() => {
      const libSvgs = [...document.querySelectorAll('#hmLibGrid .hmScoreCard')].map(card => ({
        title: card.querySelector('.hmCardTitle')?.textContent?.trim(),
        hasMini: !!card.querySelector('.hmCardThumb svg.hmMiniScoreSvg:not(.hmMiniSkeleton)'),
        fretTexts: [...card.querySelectorAll('.hmCardThumb text')].map(t => t.textContent.trim()).join(','),
      }));
      const quickThumbs = [...document.querySelectorAll('#homeView .hmQuickCard .hmQuickThumb svg.hmMiniScoreSvg')].length;
      const ov = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return { libSvgs, quickThumbs, ov };
    });
    assert.equal(homeCheck.libSvgs.length, 3, 'Expected 3 library score cards');
    assert(homeCheck.libSvgs.every(c => c.hasMini && c.fretTexts.length > 0), `Library cards must render real 2-bar SVGs: ${JSON.stringify(homeCheck.libSvgs)}`);
    assert.notEqual(homeCheck.libSvgs[0].fretTexts, homeCheck.libSvgs[1].fretTexts, 'Different scores must render distinct 2-bar SVG fret contents');
    assert(homeCheck.quickThumbs >= 4, `Expected >=4 quick-start 2-bar previews, got ${homeCheck.quickThumbs}`);
    assert(homeCheck.ov <= 0, `Home view horizontal overflow: ${homeCheck.ov}`);

    // 1b. Malformed desktop score with huge bar len (1e9) must be rejected cleanly without freezing;
    //     cross-bar hammer-on from bar 1 -> bar 2 must extend into bar 2 in renderPreviewSVG!
    const previewEdgeCheck = await page.evaluate(() => {
      const bad = blank();
      bad.bars = [{ ...bar(4, 4), len: 1000000000 }];
      bad.tracks[0].bars = bad.bars;
      const t0 = performance.now();
      const badSvg = ScoreCanvas.renderPreviewSVG(bad, { maxBars: 2 });
      const badMs = performance.now() - t0;

      const xbar = blank();
      xbar.bars = [bar(4, 4), bar(4, 4)];
      xbar.bars[0].cols[2880] = { mode: 'pick', v: 84, f: [3, null, null, null, null, null], fx: { 0: { len: 960 } } };
      xbar.bars[1].cols[0] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: { 0: { len: 960, link: 'hammer' } } };
      xbar.tracks[0].bars = xbar.bars;
      syncActiveTrack(xbar);
      const xbarSvg = ScoreCanvas.renderPreviewSVG(xbar, { maxBars: 2 });
      const host = document.createElement('div');
      host.innerHTML = xbarSvg;
      // Find the cubic Bezier cross-bar H/P slur spanning from Bar 1 into Bar 2 (non-wrapsLine path uses C, broken wrapsLine uses Q)
      const paths = [...host.querySelectorAll('path')].map(p => p.getAttribute('d') || '');
      const barlineXs = paths
        .map(d => d.match(/^M\s*([0-9.]+)\s+18\s+V\s+73$/))
        .filter(Boolean)
        .map(m => Number(m[1]))
        .sort((a, b) => a - b);
      const midBarline = barlineXs.length >= 2 ? barlineXs[1] : 289;
      const arcMatch = paths.find(d => {
        const m = d.match(/^M\s*([0-9.]+)\s+[0-9.]+\s+C\s*[0-9.]+\s+[0-9.]+,\s*[0-9.]+\s+[0-9.]+,\s*([0-9.]+)\s+[0-9.]+$/);
        return m && Number(m[1]) < midBarline && Number(m[2]) > midBarline;
      });
      return { badSvg, badMs, hasCrossBarArc: !!arcMatch, arcMatch, midBarline };
    });
    assert.equal(previewEdgeCheck.badSvg, '', 'Malformed score with huge bar len must return empty preview');
    assert(previewEdgeCheck.badMs < 100, `Malformed preview must bail quickly, took ${previewEdgeCheck.badMs.toFixed(1)}ms`);
    assert.equal(previewEdgeCheck.hasCrossBarArc, true, `2-bar preview must preserve cross-bar hammer-on arc: ${JSON.stringify(previewEdgeCheck)}`);
    console.log('  PASS  [1/5] Home screen 2-bar SVG previews (distinct renders, malformed score guard, cross-bar arc)');

    // -----------------------------------------------------------------------
    // 2. Left Palette: Hybrid Icon + Short-Label Default + Compact Icon-Only Toggle
    // -----------------------------------------------------------------------
    await page.click('#editView');
    await page.waitForSelector('#scoreViewport .scSvg');
    await page.click('#fileMenu summary');
    await page.click('#demoDuo');
    await page.waitForTimeout(150);

    const palCheck = await page.evaluate(() => {
      // Capture default folded state BEFORE unfolding
      const defaultFoldedGroups = [...document.querySelectorAll('.gtp-pal-group.folded')].map(g => g.dataset.group);

      // Verify legacy localStorage folded group IDs are ignored cleanly on remount/reload logic
      localStorage.setItem('genmu_pal_folded_v1', JSON.stringify(['bar', 'articulation', 'harmonics', 'fingerstyle']));
      const host = window.__gtpHost || null;
      window.GTPEditor.mountPalette(document.getElementById('gtpPalette'), host);
      const legacySanitizedFolded = window.GTPEditor.getFoldedGroups();
      localStorage.removeItem('genmu_pal_folded_v1');

      document.querySelectorAll('.gtp-pal-group.folded .gtp-pal-ghead').forEach(b => b.click());
      const pal = document.getElementById('gtpPalette');
      const btns = [...pal.querySelectorAll('.gtp-pal-btn')];
      const allHaveSvg = btns.every(b => !!b.querySelector('svg.gtp-pal-ico'));
      const pureBtns = [...pal.querySelectorAll('#gtp-pal-grid-duration .gtp-pal-btn, #gtp-pal-grid-dynamics .gtp-pal-btn.dyn')];
      const pureHaveNoLbl = pureBtns.every(b => !b.querySelector('.lbl'));
      const techBtns = btns.filter(b => b.closest('.gtp-pal-group')?.dataset.group !== 'duration' && !b.classList.contains('dyn'));
      const techAllLabeled = techBtns.length >= 50 && techBtns.every(b => {
        const l = b.querySelector('.lbl');
        return l && getComputedStyle(l).display !== 'none' && l.textContent.trim().length > 0;
      });
      const truncLbls = techBtns
        .map(b => b.querySelector('.lbl'))
        .filter(l => l && l.scrollWidth > l.clientWidth + 1.5)
        .map(l => l.textContent.trim());
      const allHaveAriaTitle = btns.every(b => (b.title || '').length > 0 && (b.getAttribute('aria-label') || '').length > 0);
      const palW = Math.round(pal.getBoundingClientRect().width);
      const grids = [...pal.querySelectorAll('.gtp-pal-grid')].map(g => ({
        id: g.id,
        cols: getComputedStyle(g).gridTemplateColumns.trim().split(/\s+/).length,
      }));
      const dynBtns = [...document.querySelectorAll('#gtp-pal-grid-dynamics .gtp-pal-btn.dyn')];
      const allDynBravura = dynBtns.length === 8 && dynBtns.every(b => b.querySelector('svg path') && !b.querySelector('svg circle'));

      // Verify Issue #70 Left-Hand / Right-Hand / Dynamics hierarchy & sub-categories
      const actGroupSub = act => {
        const b = pal.querySelector(`[data-gtp-act="${act}"]`);
        return b ? { group: b.closest('.gtp-pal-group')?.dataset.group || null, sub: b.dataset.gtpSub || null } : null;
      };
      const hierarchy = {
        ras: actGroupSub('ras'),
        palmMute: actGroupSub('palmMute'),
        nh: actGroupSub('nh'),
        ah: actGroupSub('ah'),
        th: actGroupSub('th'),
        accent: actGroupSub('accent'),
        staccato: actGroupSub('staccato'),
        ghost: actGroupSub('ghost'),
        clearFx: actGroupSub('clearFx'),
        vibrato: actGroupSub('vibrato'),
        wideVib: actGroupSub('wideVib'),
        neckVib: actGroupSub('neckVib'),
      };

      // Verify .gtp-pal-subhead localized text in ZH & EN and visibility in expanded mode
      const subheadsZh = [...pal.querySelectorAll('.gtp-pal-subhead')].map(el => ({
        id: el.dataset.subhead,
        text: el.textContent.trim(),
        vis: getComputedStyle(el).display !== 'none',
      }));
      window.GenmuI18n?.setLang('en');
      const groupTitlesEn = [...pal.querySelectorAll('.gtp-pal-ghead .gtp-pal-gtitle')].map(el => el.textContent.trim());
      const subheadsEn = [...pal.querySelectorAll('.gtp-pal-subhead')].map(el => ({
        id: el.dataset.subhead,
        text: el.textContent.trim(),
        vis: getComputedStyle(el).display !== 'none',
      }));
      const truncLblsEn = techBtns
        .map(b => b.querySelector('.lbl'))
        .filter(l => l && l.scrollWidth > l.clientWidth + 1.5)
        .map(l => l.textContent.trim());
      window.GenmuI18n?.setLang('zh');

      const palTitle = pal.querySelector('.gtp-pal-title');
      const titleNoEllipsis = !!(palTitle && palTitle.scrollWidth <= palTitle.clientWidth + 1);
      const colBtn = pal.querySelector('[data-gtp-collapse]');
      // Collapse from labeled mode -> hides labels, subheads & mode button at 44px rail
      colBtn.click();
      const labeledRailW = Math.round(pal.getBoundingClientRect().width);
      const labeledRailNoLbl = techBtns.every(b => {
        const l = b.querySelector('.lbl');
        return !l || getComputedStyle(l).display === 'none';
      });
      const labeledRailSubheadsHidden = [...pal.querySelectorAll('.gtp-pal-subhead')].every(el => getComputedStyle(el).display === 'none');
      const labeledRailModeHidden = getComputedStyle(pal.querySelector('[data-gtp-label-mode]')).display === 'none';
      colBtn.click();

      // Toggle to compact icon-only mode & verify persistence + width + hidden labels/subheads + 4-col tech grids
      const modeBtn = pal.querySelector('[data-gtp-label-mode]');
      modeBtn.click();
      const iconOnlyClass = pal.classList.contains('icon-only');
      const iconOnlyStored = localStorage.getItem('genmu_pal_labels_v1');
      const iconOnlyPalW = Math.round(pal.getBoundingClientRect().width);
      const iconOnlyTitleFit = !!(palTitle && palTitle.scrollWidth <= palTitle.clientWidth + 1);
      const iconOnlyNoVisLbl = techBtns.every(b => {
        const l = b.querySelector('.lbl');
        return !l || getComputedStyle(l).display === 'none';
      });
      const iconOnlySubheadsHidden = [...pal.querySelectorAll('.gtp-pal-subhead')].every(el => getComputedStyle(el).display === 'none');
      const iconOnlyRhCols = getComputedStyle(document.getElementById('gtp-pal-grid-righthand')).gridTemplateColumns.trim().split(/\s+/).length;
      const iconOnlyLhCols = getComputedStyle(document.getElementById('gtp-pal-grid-lefthand')).gridTemplateColumns.trim().split(/\s+/).length;

      // Collapse from icon-only mode -> 44px rail
      colBtn.click();
      const railW = Math.round(pal.getBoundingClientRect().width);
      const railModeHidden = getComputedStyle(modeBtn).display === 'none';
      colBtn.click();

      // Restore default hybrid labeled mode
      modeBtn.click();
      const restoredLabeled = !pal.classList.contains('icon-only') && localStorage.getItem('genmu_pal_labels_v1') === 'labeled';

      return {
        defaultFoldedGroups, legacySanitizedFolded,
        count: btns.length, allHaveSvg, pureHaveNoLbl, techAllLabeled, truncLbls, truncLblsEn,
        allHaveAriaTitle, palW, grids, allDynBravura, hierarchy, subheadsZh, groupTitlesEn, subheadsEn, titleNoEllipsis,
        labeledRailW, labeledRailNoLbl, labeledRailSubheadsHidden, labeledRailModeHidden,
        iconOnlyClass, iconOnlyStored, iconOnlyPalW, iconOnlyTitleFit, iconOnlyNoVisLbl, iconOnlySubheadsHidden, iconOnlyRhCols, iconOnlyLhCols,
        railW, railModeHidden, restoredLabeled,
      };
    });
    assert.deepEqual(palCheck.defaultFoldedGroups, ['bar'], `Only 'bar' must be folded by default, got ${JSON.stringify(palCheck.defaultFoldedGroups)}`);
    assert.deepEqual(palCheck.legacySanitizedFolded, ['bar'], `Legacy folded group IDs must be ignored cleanly, got ${JSON.stringify(palCheck.legacySanitizedFolded)}`);
    assert(palCheck.count >= 70, `Expected >=70 palette symbol buttons, got ${palCheck.count}`);
    assert.equal(palCheck.allHaveSvg, true, 'Every palette button must render an inline Bravura/fingerstyle SVG icon');
    assert.equal(palCheck.allDynBravura, true, 'All 8 dynamic buttons (ppp..fff) must render real Bravura SMuFL <path> glyphs');
    assert.equal(palCheck.pureHaveNoLbl, true, 'Duration and dynamic velocity presets must stay pure-symbol without .lbl spans');
    assert.equal(palCheck.techAllLabeled, true, 'Expression, Left-Hand, Right-Hand, and Bar groups must display visible .lbl short labels by default');
    assert.deepEqual(palCheck.truncLbls, [], `ZH palette .lbl texts must not truncate: ${palCheck.truncLbls.join(', ')}`);
    assert.deepEqual(palCheck.truncLblsEn, [], `EN palette .lbl texts must not truncate: ${palCheck.truncLblsEn.join(', ')}`);
    assert.equal(palCheck.allHaveAriaTitle, true, 'Every palette button must keep descriptive title & aria-label');
    assert.equal(palCheck.titleNoEllipsis, true, 'Palette header title must fit without ellipsis in hybrid labeled mode');
    assert(palCheck.palW <= 184, `Hybrid labeled palette should stay <=184px wide, got ${palCheck.palW}px`);
    const gridMap = Object.fromEntries(palCheck.grids.map(g => [g.id, g.cols]));
    assert.deepEqual(gridMap, {
      'gtp-pal-grid-duration': 4,
      'gtp-pal-grid-dynamics': 4,
      'gtp-pal-grid-lefthand': 3,
      'gtp-pal-grid-righthand': 3,
      'gtp-pal-grid-bar': 3,
    }, `Unexpected per-group grid columns: ${JSON.stringify(gridMap)}`);
    assert.deepEqual(palCheck.hierarchy.ras, { group: 'righthand', sub: 'rh-strums' }, 'ras must live under righthand / rh-strums');
    assert.deepEqual(palCheck.hierarchy.palmMute, { group: 'righthand', sub: 'rh-pluck' }, 'palmMute must live under righthand / rh-pluck');
    assert.deepEqual(palCheck.hierarchy.nh, { group: 'righthand', sub: 'rh-harmonics' }, 'nh must live under righthand / rh-harmonics');
    assert.deepEqual(palCheck.hierarchy.ah, { group: 'righthand', sub: 'rh-harmonics' }, 'ah must live under righthand / rh-harmonics');
    assert.deepEqual(palCheck.hierarchy.th, { group: 'righthand', sub: 'rh-harmonics' }, 'th must live under righthand / rh-harmonics');
    assert.deepEqual(palCheck.hierarchy.accent, { group: 'dynamics', sub: 'expression' }, 'accent must live under dynamics / expression');
    assert.deepEqual(palCheck.hierarchy.staccato, { group: 'dynamics', sub: 'expression' }, 'staccato must live under dynamics / expression');
    assert.deepEqual(palCheck.hierarchy.ghost, { group: 'dynamics', sub: 'expression' }, 'ghost must live under dynamics / expression');
    assert.deepEqual(palCheck.hierarchy.clearFx, { group: 'dynamics', sub: 'expression' }, 'clearFx must live under dynamics / expression');
    assert.deepEqual(palCheck.hierarchy.vibrato, { group: 'lefthand', sub: 'lh-vib-bend' }, 'vibrato must live under lefthand / lh-vib-bend');
    assert.equal(palCheck.hierarchy.wideVib, null, 'Redundant standalone wideVib palette button must be removed');
    assert.equal(palCheck.hierarchy.neckVib, null, 'Redundant standalone neckVib palette button must be removed');
    assert.deepEqual(palCheck.subheadsZh, [
      { id: 'expression', text: '记谱表情', vis: true },
      { id: 'lh-legato', text: '连音与滑音', vis: true },
      { id: 'lh-vib-bend', text: '揉推与点弦', vis: true },
      { id: 'lh-fret', text: '虚按与品丝', vis: true },
      { id: 'rh-strums', text: '拨扫与轮指', vis: true },
      { id: 'rh-pluck', text: '触弦与止音', vis: true },
      { id: 'rh-harmonics', text: '泛音触点', vis: true },
      { id: 'rh-body', text: '打板与琴箱', vis: true },
    ], `Unexpected ZH sub-headings: ${JSON.stringify(palCheck.subheadsZh)}`);
    assert.deepEqual(palCheck.groupTitlesEn, ['Duration', 'Dynamics & Marks', 'Left Hand', 'Right Hand', 'Bar & Structure']);
    assert.deepEqual(palCheck.subheadsEn, [
      { id: 'expression', text: 'Expression', vis: true },
      { id: 'lh-legato', text: 'Legato & Slides', vis: true },
      { id: 'lh-vib-bend', text: 'Vib, Bend & Tap', vis: true },
      { id: 'lh-fret', text: 'Fret & Dead', vis: true },
      { id: 'rh-strums', text: 'Strums & Rolls', vis: true },
      { id: 'rh-pluck', text: 'Pluck & Stops', vis: true },
      { id: 'rh-harmonics', text: 'Harmonics', vis: true },
      { id: 'rh-body', text: 'Body & Perc', vis: true },
    ], `Unexpected EN sub-headings: ${JSON.stringify(palCheck.subheadsEn)}`);
    assert.equal(palCheck.labeledRailW, 44, `Collapsed rail from labeled mode must be 44px, got ${palCheck.labeledRailW}px`);
    assert.equal(palCheck.labeledRailNoLbl, true, 'Collapsed rail from labeled mode must hide .lbl spans');
    assert.equal(palCheck.labeledRailSubheadsHidden, true, 'Collapsed rail must hide .gtp-pal-subhead headers');
    assert.equal(palCheck.labeledRailModeHidden, true, 'Collapsed rail from labeled mode must hide mode button');
    assert.equal(palCheck.iconOnlyClass, true, 'Clicking mode toggle must activate icon-only mode');
    assert.equal(palCheck.iconOnlyStored, 'icons', 'Icon-only mode must persist to localStorage');
    assert(palCheck.iconOnlyPalW <= 172, `Icon-only compact palette must shrink to <=172px, got ${palCheck.iconOnlyPalW}px`);
    assert.equal(palCheck.iconOnlyTitleFit, true, 'Palette header title must fit without ellipsis in icon-only mode');
    assert.equal(palCheck.iconOnlyNoVisLbl, true, 'Icon-only mode must hide all .lbl text spans');
    assert.equal(palCheck.iconOnlySubheadsHidden, true, 'Icon-only mode must hide all .gtp-pal-subhead headers');
    assert.equal(palCheck.iconOnlyRhCols, 4, 'Icon-only mode must restore 4-column right-hand grid');
    assert.equal(palCheck.iconOnlyLhCols, 4, 'Icon-only mode must restore 4-column left-hand grid');
    assert.equal(palCheck.railW, 44, `Collapsed palette rail must be 44px wide, got ${palCheck.railW}px`);
    assert.equal(palCheck.railModeHidden, true, 'Collapsed 44px rail must hide mode toggle button');
    assert.equal(palCheck.restoredLabeled, true, 'Clicking mode toggle again must restore hybrid labeled mode');
    console.log(`  PASS  [2/4] Left palette LH/RH hierarchy & sub-categories (${palCheck.palW}px default -> ${palCheck.iconOnlyPalW}px icon-only -> ${palCheck.railW}px rail, ${palCheck.count} keys, 0 truncations)`);

    // -----------------------------------------------------------------------
    // 3. Three Slider Morphologies, Live Per-Track Meters & Duplicate Status-Bar Removed
    // -----------------------------------------------------------------------
    await page.click('#toggleBottomDrawer');
    await page.click('#bottomDrawer [data-drawer-head-tab="mixer"]');
    await page.waitForTimeout(120);

    const sliderCheck = await page.evaluate(async () => {
      const dupTabs = document.querySelectorAll('#statusBar [data-drawer-tab]').length;
      const mixerRows = document.querySelectorAll('#mixerTracks .mixerRow').length;
      const trackMeters = document.querySelectorAll('#mixerTracks canvas.trackMeterCanvas[data-track-meter]').length;
      const panInputs = [...document.querySelectorAll('#mixerTracks input.bipolarPan')];
      const inspPan = document.getElementById('trackPanRange');
      const inspectPan = (el, val) => {
        el.value = String(val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return {
          l: el.style.getPropertyValue('--pan-l'),
          r: el.style.getPropertyValue('--pan-r'),
          side: el.dataset.panSide,
        };
      };
      const panL = inspectPan(panInputs[0], -40);
      const panC = inspectPan(panInputs[0], 0);
      const panR = inspectPan(panInputs[0], 60);
      panInputs[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const panAfterDbl = Number(panInputs[0].value);
      const inspL = inspectPan(inspPan, -50);

      // Verify offline renderWav() allocates ZERO AnalyserNodes for BOTH wood228 & classic engines!
      const origCreateAnalyser = OfflineAudioContext.prototype.createAnalyser;
      let offlineAnalyserCalls = 0;
      OfflineAudioContext.prototype.createAnalyser = function () {
        offlineAnalyserCalls++;
        return origCreateAnalyser.apply(this, arguments);
      };
      let woodOffCalls = 0, classicOffCalls = 0;
      try {
        const pw = clone(project);
        pw.bars = pw.bars.slice(0, 1);
        pw.tracks.forEach(tr => { tr.bars = tr.bars.slice(0, 1); tr.firstString = 'wood228'; });
        pw.firstString = 'wood228';
        await renderWav(pw);
        woodOffCalls = offlineAnalyserCalls;

        offlineAnalyserCalls = 0;
        const pc = clone(pw);
        pc.firstString = 'classic';
        pc.tracks.forEach(tr => { tr.firstString = 'classic'; });
        await renderWav(pc);
        classicOffCalls = offlineAnalyserCalls;
      } finally {
        OfflineAudioContext.prototype.createAnalyser = origCreateAnalyser;
      }

      // Verify downstream body-percussion meter tap: hitVolume=0 produces 0 peak, hitVolume=85 > 0
      async function measurePercMeterPeak(hitVol) {
        const pHit = blank();
        pHit.bars = [bar(4, 4)];
        pHit.bars[0].hits = [[0, 100, 'pm', 2, 0]];
        pHit.withBody = true;
        pHit.hitVolume = hitVol;
        pHit.tracks[0].bars = pHit.bars;
        pHit.tracks[0].withBody = true;
        pHit.tracks[0].hitVolume = hitVol;
        const clock = timing(pHit);
        const evs = arrangeAll(pHit, clock, 0);
        const octx = new OfflineAudioContext(2, 24000, 48000);
        const meteredBus = bus(octx, pHit, true, octx.destination, true);
        const bufs = await Promise.all(evs.map(eventAudio));
        evs.forEach((e, idx) => voice(octx, meteredBus, e, bufs[idx], 0.01));
        let maxPk = 0;
        const entry = meteredBus.trackAnalysers.get(0);
        if (entry) {
          octx.suspend(0.05).then(() => {
            entry.analyser.getFloatTimeDomainData(entry.data);
            for (let i = 0; i < entry.data.length; i++) maxPk = Math.max(maxPk, Math.abs(entry.data[i]));
            octx.resume();
          });
        }
        await octx.startRendering();
        return maxPk;
      }
      const percPeakZero = await measurePercMeterPeak(0);
      const percPeakLoud = await measurePercMeterPeak(85);

      // Verify 0px horizontal overflow at current 1360x840
      const ov1360 = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return {
        dupTabs, mixerRows, trackMeters, panCount: panInputs.length,
        panL, panC, panR, panAfterDbl, inspL, woodOffCalls, classicOffCalls,
        percPeakZero, percPeakLoud, ov1360,
        hasSeek: !!document.querySelector('.clock #seek'),
      };
    });
    assert.equal(sliderCheck.dupTabs, 0, 'Duplicate #statusBar drawer switcher tabs must be completely removed');
    assert.equal(sliderCheck.mixerRows, 3);
    assert.equal(sliderCheck.trackMeters, 3, 'Every mixer track row must embed a live level meter canvas');
    assert.equal(sliderCheck.panCount, 3, 'Every mixer track row must use a .bipolarPan slider');
    assert.deepEqual(sliderCheck.panL, { l: '30%', r: '50%', side: 'L' }, 'Left pan -40 must light 30%..50%');
    assert.deepEqual(sliderCheck.panC, { l: '50%', r: '50%', side: 'C' }, 'Center pan 0 must light 50%..50%');
    assert.deepEqual(sliderCheck.panR, { l: '50%', r: '80%', side: 'R' }, 'Right pan +60 must light 50%..80%');
    assert.equal(sliderCheck.panAfterDbl, 0, 'Double-clicking bipolar Pan must reset to 0 (C)');
    assert.deepEqual(sliderCheck.inspL, { l: '25%', r: '50%', side: 'L' }, 'Inspector #trackPanRange must also use bipolar Pan fill');
    assert.equal(sliderCheck.woodOffCalls, 0, 'renderWav() on wood228 must allocate 0 AnalyserNodes');
    assert.equal(sliderCheck.classicOffCalls, 0, 'renderWav() on classic must allocate 0 AnalyserNodes');
    assert(sliderCheck.percPeakZero < 1e-6, `hitVolume=0 must read 0 on track meter, got ${sliderCheck.percPeakZero}`);
    assert(sliderCheck.percPeakLoud > 0.01, `hitVolume=85 must drive track meter > 0.01, got ${sliderCheck.percPeakLoud}`);
    assert.equal(sliderCheck.hasSeek, true);
    assert(sliderCheck.ov1360 <= 0, `Overflow with mixer open at 1360x840: ${sliderCheck.ov1360}`);

    // Verify compact mixer bounding boxes & non-overlap at 768px, 700px, and 520px
    for (const w of [768, 700, 520]) {
      await page.setViewportSize({ width: w, height: 840 });
      await page.waitForTimeout(80);
      const boxCheck = await page.evaluate(() => {
        const row = document.querySelector('#mixerTracks .mixerRow');
        const rect = sel => {
          const el = row.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height };
        };
        const overlaps = (a, b) => a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
        const sw = rect('.trackSwatch'), vol = rect('.trackVolControl'), pan = rect('.trackPanControl'),
          mtr = rect('.trackMeterCanvas'), ms = rect('.trackMS'), del = rect('.trackDelBtn');
        const ov = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        return {
          ov, volW: vol?.w || 0, panW: pan?.w || 0,
          volPastSwatch: vol && sw ? vol.l >= sw.r - 1 : false,
          volPanOverlap: overlaps(vol, pan),
          volDelOverlap: overlaps(vol, del),
          panDelOverlap: overlaps(pan, del),
          mtrMsOverlap: overlaps(mtr, ms),
        };
      });
      assert(boxCheck.ov <= 0, `Horizontal overflow at ${w}px: ${boxCheck.ov}`);
      assert(boxCheck.volW >= 80, `Volume control too narrow at ${w}px: ${boxCheck.volW}px`);
      assert(boxCheck.panW >= 80, `Pan control too narrow at ${w}px: ${boxCheck.panW}px`);
      assert.equal(boxCheck.volPastSwatch, true, `Volume control must sit right of swatch column at ${w}px`);
      assert.equal(boxCheck.volPanOverlap, false, `Volume & Pan overlap at ${w}px`);
      assert.equal(boxCheck.volDelOverlap, false, `Volume & Delete overlap at ${w}px`);
      assert.equal(boxCheck.panDelOverlap, false, `Pan & Delete overlap at ${w}px`);
      assert.equal(boxCheck.mtrMsOverlap, false, `Meter & M/S overlap at ${w}px`);
    }

    // Verify 1024x768 + Light theme + EN zero overflow
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(100);
    const ov1024 = await page.evaluate(() => {
      if (window.GenmuI18n?.setLang) GenmuI18n.setLang('en');
      if (window.ScoreCanvas?.setTheme) ScoreCanvas.setTheme({ ui: 'light', paper: 'white' });
      const ov = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      if (window.GenmuI18n?.setLang) GenmuI18n.setLang('zh');
      if (window.ScoreCanvas?.setTheme) ScoreCanvas.setTheme({ ui: 'dark', paper: 'white' });
      return ov;
    });
    assert(ov1024 <= 0, `Overflow at 1024x768 light/EN: ${ov1024}`);
    await page.setViewportSize({ width: 1360, height: 840 });
    await page.click('#bottomDrawerClose');
    console.log('  PASS  [3/4] 3 slider morphologies, embedded live track meters, duplicate status-bar removed & 0px overflow');

    // -----------------------------------------------------------------------
    // 4. Interactive Draggable 2D Bend Curve SVG Editor
    // -----------------------------------------------------------------------
    // 4a. Lossless preservation when opening existing complex 5-pt bend and clicking Apply untouched
    await page.evaluate(() => {
      pos.i = 0; pos.x = 0; pos.s = 0;
      project.bars[0].cols[0].f[0] = 7;
      project.bars[0].cols[0].fx = project.bars[0].cols[0].fx || {};
      project.bars[0].cols[0].fx[0] = { len: 960, bend: [[0, 0], [0.22, 137], [0.51, 213], [0.77, 63], [1, 0]] };
      redraw();
      document.querySelector('[data-gtp-act="bend"]').click();
    });
    await page.waitForSelector('#gtpBendSvg');
    await page.click('#ok');
    const untouchedBend = await page.evaluate(() => project.bars[0].cols[0].fx[0].bend);
    assert.deepEqual(untouchedBend, [[0, 0], [0.22, 137], [0.51, 213], [0.77, 63], [1, 0]], 'Untouched Apply must preserve existing bend losslessly');

    // 4b. Fresh bend: drag interior handle, drag endpoint pre-bend (x stays 0), Shift fine drag, click-to-insert, right-click delete, keyboard arrows
    await page.evaluate(() => {
      delete project.bars[0].cols[0].fx[0].bend;
      redraw();
      document.querySelector('[data-gtp-act="bend"]').click();
    });
    await page.waitForSelector('#gtpBendSvg');

    const getSvgBox = () => page.locator('#gtpBendSvg').boundingBox();
    const box = await getSvgBox();
    // Convert normalized plot (u, vNorm where vNorm=0 is bottom yMin=0, 1 is top yMax=200) to page coords
    const plotXY = (u, vNorm) => ({
      x: box.x + ((36 + u * 334) / 384) * box.width,
      y: box.y + ((14 + (1 - vNorm) * 132) / 168) * box.height,
    });

    // Default preset is Full Bend: [0, 0], [0.45, 200], [1, 200]
    // Drag interior point #1 (0.45, 200) -> (0.60, 100c = half step, vNorm=0.5)
    const p1From = plotXY(0.45, 1.0);
    const p1To = plotXY(0.60, 0.5);
    await page.mouse.move(p1From.x, p1From.y);
    await page.mouse.down();
    await page.mouse.move(p1To.x, p1To.y, { steps: 6 });
    await page.mouse.up();
    let curPts = await page.evaluate(() => [...document.querySelectorAll('#gtpBendPoints [data-pt-row]')].map(r => [
      Number(r.querySelector('[data-pt-x]').value),
      Number(r.querySelector('[data-pt-st]').value),
    ]));
    assert.equal(curPts.length, 3);
    assert.equal(curPts[1][0], 60, `Dragged interior point X expected 60%, got ${curPts[1][0]}`);
    assert.equal(curPts[1][1], 1, `Dragged interior point Y expected 1 st (100c), got ${curPts[1][1]}`);

    // Drag endpoint #0 (0, 0) up-right -> X MUST remain pinned at 0%, Y moves to +0.5 st (50c)
    const p0From = plotXY(0, 0);
    const p0To = plotXY(0.25, 0.25);
    await page.mouse.move(p0From.x, p0From.y);
    await page.mouse.down();
    await page.mouse.move(p0To.x, p0To.y, { steps: 4 });
    await page.mouse.up();
    curPts = await page.evaluate(() => [...document.querySelectorAll('#gtpBendPoints [data-pt-row]')].map(r => [
      Number(r.querySelector('[data-pt-x]').value),
      Number(r.querySelector('[data-pt-st]').value),
    ]));
    assert.equal(curPts[0][0], 0, 'Start endpoint X must stay pinned at 0%');
    assert.equal(curPts[0][1], 0.5, `Start endpoint Y expected 0.5 st, got ${curPts[0][1]}`);

    // Click blank area around (0.80, 0.75 = 150c) -> inserts 4th point!
    const insPt = plotXY(0.80, 0.75);
    await page.mouse.click(insPt.x, insPt.y);
    curPts = await page.evaluate(() => [...document.querySelectorAll('#gtpBendPoints [data-pt-row]')].map(r => [
      Number(r.querySelector('[data-pt-x]').value),
      Number(r.querySelector('[data-pt-st]').value),
    ]));
    assert.equal(curPts.length, 4, `Clicking blank plot area must insert point (3 -> 4), got ${curPts.length}`);
    assert.equal(curPts[2][0], 80, `Inserted point X expected 80%, got ${curPts[2][0]}`);
    assert.equal(curPts[2][1], 1.5, `Inserted point Y expected 1.5 st, got ${curPts[2][1]}`);

    // Keyboard ArrowUp (+25c -> 1.75 st) and ArrowRight (+5% -> 85%) on focused interior handle #2
    await page.focus('#gtpBendSvg [data-bend-pt="2"]');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    curPts = await page.evaluate(() => [...document.querySelectorAll('#gtpBendPoints [data-pt-row]')].map(r => [
      Number(r.querySelector('[data-pt-x]').value),
      Number(r.querySelector('[data-pt-st]').value),
    ]));
    assert.equal(curPts[2][0], 85, `ArrowRight must step X to 85%, got ${curPts[2][0]}`);
    assert.equal(curPts[2][1], 1.75, `ArrowUp must step Y to 1.75 st, got ${curPts[2][1]}`);

    // Genuine Playwright dblclick() on interior handle #2 -> deletes back to 3 points
    await page.locator('#gtpBendSvg [data-bend-pt="2"]').dblclick();
    curPts = await page.evaluate(() => [...document.querySelectorAll('#gtpBendPoints [data-pt-row]')].map(r => [
      Number(r.querySelector('[data-pt-x]').value),
      Number(r.querySelector('[data-pt-st]').value),
    ]));
    assert.equal(curPts.length, 3, `Double-click interior handle must delete exactly 1 point (4 -> 3), got ${curPts.length}`);

    // Re-insert & verify right-click deletion still works too
    await page.mouse.click(insPt.x, insPt.y);
    await page.locator('#gtpBendSvg [data-bend-pt="2"]').click({ button: 'right' });
    curPts = await page.evaluate(() => [...document.querySelectorAll('#gtpBendPoints [data-pt-row]')].map(r => [
      Number(r.querySelector('[data-pt-x]').value),
      Number(r.querySelector('[data-pt-st]').value),
    ]));
    assert.equal(curPts.length, 3, `Right-click interior handle must delete point (4 -> 3), got ${curPts.length}`);

    // Numeric controls: endpoints locked/no delete btn; interior clamps cleanly; narrow 1% interval rejects duplicate insert
    const numGuard = await page.evaluate(() => {
      const x0 = document.querySelector('#gtpBendPoints [data-pt-x="0"]');
      const xLast = document.querySelector('#gtpBendPoints [data-pt-x="2"]');
      const del0 = document.querySelector('#gtpBendPoints [data-pt-del="0"]');
      const delLast = document.querySelector('#gtpBendPoints [data-pt-del="2"]');
      return {
        x0Disabled: !!(x0?.disabled && x0?.readOnly),
        xLastDisabled: !!(xLast?.disabled && xLast?.readOnly),
        hasEndDel: !!(del0 || delLast),
      };
    });
    assert.equal(numGuard.x0Disabled, true, 'Endpoint #0 X numeric input must be readonly/disabled');
    assert.equal(numGuard.xLastDisabled, true, 'Last endpoint X numeric input must be readonly/disabled');
    assert.equal(numGuard.hasEndDel, false, 'Endpoints must not render numeric delete buttons');

    // Narrow-interval guard: add a 4th point, push #1 to 50% and #2 to 51%, try clicking blank area at 50%
    await page.click('#gtpBendAddPt');
    await page.evaluate(() => {
      const x1 = document.querySelector('#gtpBendPoints [data-pt-x="1"]');
      const x2 = document.querySelector('#gtpBendPoints [data-pt-x="2"]');
      x1.value = '50'; x1.dispatchEvent(new Event('input', { bubbles: true })); x1.dispatchEvent(new Event('change', { bubbles: true }));
      x2.value = '51'; x2.dispatchEvent(new Event('input', { bubbles: true })); x2.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const tightPt = plotXY(0.505, 0.25);
    await page.mouse.click(tightPt.x, tightPt.y);
    curPts = await page.evaluate(() => [...document.querySelectorAll('#gtpBendPoints [data-pt-row]')].map(r => [
      Number(r.querySelector('[data-pt-x]').value),
      Number(r.querySelector('[data-pt-st]').value),
    ]));
    assert.equal(curPts.length, 4, `Clicking inside a 1% gap (50%..51%) must reject duplicate insertion, got ${JSON.stringify(curPts)}`);
    assert.equal(new Set(curPts.map(pt => pt[0])).size, curPts.length, 'No duplicate X timestamps allowed');
    // Delete the extra point back to 3 and restore #1 to (60%, 1 st) for Shift fine drag check
    await page.locator('#gtpBendPoints [data-pt-del="2"]').click();
    await page.evaluate(() => {
      const x1 = document.querySelector('#gtpBendPoints [data-pt-x="1"]');
      x1.value = '60'; x1.dispatchEvent(new Event('input', { bubbles: true })); x1.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Shift fine drag on interior handle #1 -> non-25c / non-5% fine precision!
    const fineFrom = plotXY(0.60, 0.50);
    const fineTo = plotXY(0.63, 0.56);
    await page.keyboard.down('Shift');
    await page.mouse.move(fineFrom.x, fineFrom.y);
    await page.mouse.down();
    await page.mouse.move(fineTo.x, fineTo.y, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Shift');

    await page.click('#ok');
    const savedBend = await page.evaluate(() => project.bars[0].cols[0].fx[0].bend);
    assert.equal(savedBend.length, 3);
    assert.equal(savedBend[0][0], 0);
    assert.equal(savedBend[0][1], 50);
    assert(savedBend[1][0] > 0.60 && savedBend[1][0] < 0.65, `Shift fine drag X expected ~0.63, got ${savedBend[1][0]}`);
    assert(savedBend[1][1] > 100 && savedBend[1][1] < 125, `Shift fine drag Y expected ~112c, got ${savedBend[1][1]}`);
    assert.equal(savedBend[2][0], 1);
    console.log(`  PASS  [4/4] Interactive 2D Bend Curve Editor (drag, endpoint pin, Shift fine=${savedBend[1].join('/')}, insert, keyboard, delete, lossless Apply)`);

    // -----------------------------------------------------------------------
    // 5. TAB Internal Cross-String Strum & Arpeggio Arrowhead Direction
    // -----------------------------------------------------------------------
    const arrowCheck = await page.evaluate(() => {
      const p = blank();
      p.title = 'Arrow Check';
      p.bars = [bar(4, 4)];
      p.tracks[0].bars = p.bars;
      syncActiveTrack(p);
      const chordF = [0, 0, 0, 2, 2, 0];
      const chordFx = { 0: { len: 960 }, 1: { len: 960 }, 2: { len: 960 }, 3: { len: 960 }, 4: { len: 960 }, 5: { len: 960 } };
      p.bars[0].cols[0] = { mode: 'down', v: 86, f: [...chordF], fx: clone(chordFx) };
      p.bars[0].cols[960] = { mode: 'up', v: 86, f: [...chordF], fx: clone(chordFx) };
      p.bars[0].cols[1920] = { mode: 'pick', arpeggio: 'down', v: 86, f: [...chordF], fx: clone(chordFx) };
      p.bars[0].cols[2880] = { mode: 'pick', arpeggio: 'up', v: 86, f: [...chordF], fx: clone(chordFx) };
      project = validate(clone(p));
      if (window.ScoreCanvas?.setView) ScoreCanvas.setView({ notationStyle: 'standard', showStaff: false });
      pos.i = 0; pos.x = 0; pos.s = 0; redraw();

      const parseHead = sel => {
        const el = document.querySelector(`#scoreViewport ${sel}`);
        if (!el) return null;
        const d = el.getAttribute('d') || '';
        const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) || [];
        // M x1 yBase L xTip yTip L x2 yBase
        return { d, yBase: nums[1], yTip: nums[3] };
      };
      const strumDown = parseHead('.scTabStrumHead[data-dir="down"]');
      const strumUp = parseHead('.scTabStrumHead[data-dir="up"]');
      const arpDown = parseHead('.scTabArpHead[data-dir="down"]');
      const arpUp = parseHead('.scTabArpHead[data-dir="up"]');

      // Also verify fingerstyle mode keeps above-staff mini arrows without internal .scTabStrumHead
      if (window.ScoreCanvas?.setView) ScoreCanvas.setView({ notationStyle: 'fingerstyle' });
      redraw();
      const fsInternalStrumCount = document.querySelectorAll('#scoreViewport .scTabStrumHead').length;
      const fsMiniArrows = [...document.querySelectorAll('#scoreViewport svg path')].some(pa => /M\s*-?\d/.test(pa.getAttribute('d') || ''));
      if (window.ScoreCanvas?.setView) ScoreCanvas.setView({ notationStyle: 'standard' });
      return { strumDown, strumUp, arpDown, arpUp, fsInternalStrumCount, fsMiniArrows };
    });
    assert(arrowCheck.strumDown && arrowCheck.strumDown.yTip < arrowCheck.strumDown.yBase, `TAB downstroke arrow must point UP at topY: ${JSON.stringify(arrowCheck.strumDown)}`);
    assert(arrowCheck.strumUp && arrowCheck.strumUp.yTip > arrowCheck.strumUp.yBase, `TAB upstroke arrow must point DOWN at botY: ${JSON.stringify(arrowCheck.strumUp)}`);
    assert(arrowCheck.strumDown.yTip < arrowCheck.strumUp.yTip, 'TAB downstroke tip (topY) must sit above upstroke tip (botY)');
    assert(arrowCheck.arpDown && arrowCheck.arpDown.yTip < arrowCheck.arpDown.yBase, `TAB arpeggio down arrow must point UP at topY: ${JSON.stringify(arrowCheck.arpDown)}`);
    assert(arrowCheck.arpUp && arrowCheck.arpUp.yTip > arrowCheck.arpUp.yBase, `TAB arpeggio up arrow must point DOWN at botY: ${JSON.stringify(arrowCheck.arpUp)}`);
    assert(arrowCheck.arpDown.yTip < arrowCheck.arpUp.yTip, 'TAB arpeggio down tip (topY) must sit above up tip (botY)');
    assert.equal(arrowCheck.fsInternalStrumCount, 0, 'Fingerstyle mode must keep above-staff drawMiniStrumArrow instead of internal TAB strum line');
    assert.equal(arrowCheck.fsMiniArrows, true);
    console.log('  PASS  [5/5] TAB internal strum & arpeggio arrowheads (down->topY up, up->botY down; fingerstyle mini arrows unchanged)');

    assert.equal(errors.length, 0, `Page errors: ${errors.join('; ')}`);
    await page.close();
  } finally {
    await browser.close();
  }
  console.log('\nALL PR #39 UI MORPHOLOGY & BEND EDITOR TESTS PASSED!');
})().catch(err => {
  console.error('PR #39 TEST FAILED:', err);
  process.exit(1);
});
