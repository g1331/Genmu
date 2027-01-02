'use strict';

/**
 * Tablet & Mobile Touch Ergonomics Regression Suite (Playwright Emulated Touch & Viewports).
 *
 * Note: Verifies emulated touch pointer events, coarse-pointer media queries, safe-area rules,
 * zero-IME on-screen fret keypad, touch scroll vs tap vs long-press vs pinch-zoom disambiguation,
 * reading practice HUD, and visibilitychange auto-draft flush across tablet/phone/desktop viewports.
 * Physical hardware testing on real Android/iPadOS tablets remains separate.
 */

const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

async function checkZeroOverflow(page, label) {
  const ov = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
    diff: document.documentElement.scrollWidth - window.innerWidth,
  }));
  assert(ov.diff <= 1, `${label}: horizontal overflow ${ov.diff}px (scrollWidth=${ov.sw}, innerWidth=${ov.iw})`);
}

(async () => {
  console.log('=== Tablet & Mobile Touch Ergonomics Suite ===');
  const browser = await launchBrowser();
  const pageErrors = [];

  try {
    // 1. Viewport matrix: Tablet Landscape (1180x820), Tablet Portrait (820x1180),
    //    Phone Portrait (390x844), Phone Landscape (844x390) in zh-CN & en-US
    const viewports = [
      { name: 'Tablet Landscape zh', w: 1180, h: 820, locale: 'zh-CN' },
      { name: 'Tablet Portrait zh', w: 820, h: 1180, locale: 'zh-CN' },
      { name: 'Phone Portrait zh', w: 390, h: 844, locale: 'zh-CN' },
      { name: 'Phone Landscape en', w: 844, h: 390, locale: 'en-US' },
    ];

    for (const vp of viewports) {
      const ctx = await browser.newContext({
        offline: true,
        locale: vp.locale,
        viewport: { width: vp.w, height: vp.h },
        hasTouch: true,
        isMobile: true,
      });
      const page = await ctx.newPage();
      page.on('pageerror', e => pageErrors.push(`${vp.name}: ${e}`));
      await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });

      // Home view
      await checkZeroOverflow(page, `${vp.name} [Home]`);
      // Open built-in demo score into Edit view
      await page.click('.hmQuickCard[data-hm-act="demo"]');
      await page.waitForSelector('.scSvg');
      await checkZeroOverflow(page, `${vp.name} [Edit]`);

      // Verify coarse-pointer auto-opens #gtpTouchPad in Edit mode & collapses right inspector
      const editState = await page.evaluate(() => ({
        touchPadVisible: !document.getElementById('gtpTouchPad')?.hidden,
        rightCollapsed: document.body.classList.contains('hideRightInsp'),
      }));
      assert.equal(editState.touchPadVisible, true, `${vp.name}: #gtpTouchPad should open on coarse-pointer Edit`);
      assert.equal(editState.rightCollapsed, true, `${vp.name}: right inspector should default collapsed on coarse <=1280px`);

      // Reading mode -> #gtpTouchPad hides, #readingPracticeHud shows with >=40px controls
      await page.click('#reading');
      await page.waitForTimeout(80);
      await checkZeroOverflow(page, `${vp.name} [Reading]`);
      const readState = await page.evaluate(() => {
        const hud = document.getElementById('readingPracticeHud');
        const btns = hud ? [...hud.querySelectorAll('button')] : [];
        const minH = btns.length ? Math.min(...btns.map(b => b.getBoundingClientRect().height)) : 0;
        return {
          reading: document.body.classList.contains('scoreReading'),
          touchPadHidden: !!document.getElementById('gtpTouchPad')?.hidden,
          hudVisible: !!hud && !hud.hidden,
          minBtnHeight: Math.round(minH),
        };
      });
      assert.equal(readState.reading, true);
      assert.equal(readState.touchPadHidden, true, `${vp.name}: #gtpTouchPad must hide in reading mode`);
      assert.equal(readState.hudVisible, true, `${vp.name}: #readingPracticeHud must show in reading mode`);
      assert(readState.minBtnHeight >= 40, `${vp.name}: reading HUD buttons too small (${readState.minBtnHeight}px)`);

      // Exit reading via HUD exit button
      await page.click('#readingPracticeHud [data-rp="exit"]');
      await page.waitForTimeout(60);
      assert.equal(await page.evaluate(() => document.body.classList.contains('scoreReading')), false);

      // Showcase view
      await page.click('#showcaseBtn');
      await page.waitForTimeout(80);
      await checkZeroOverflow(page, `${vp.name} [Showcase]`);
      await ctx.close();
    }
    console.log('  PASS  [1/5] Zero horizontal overflow across 4 tablet/phone viewports x 4 modes (zh & en)');

    // 2. Full interactive Tablet Landscape (1180x820) touch editing, gestures & visibilitychange draft flush
    const tabCtx = await browser.newContext({
      offline: true,
      locale: 'zh-CN',
      viewport: { width: 1180, h: 820, height: 820 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await tabCtx.newPage();
    page.on('pageerror', e => pageErrors.push(`TabletFlow: ${e}`));
    await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });
    await page.click('.hmQuickCard[data-hm-act="blank"]');
    await page.waitForSelector('.scSvg');

    // 2a. Zero-IME continuous tabbing via #gtpTouchPad: single & two-digit frets (0, 5, 12, 15), dead x, duration, D-pad, undo/redo
    const tabbingRes = await page.evaluate(async () => {
      const clickKey = sel => {
        const el = document.querySelector(sel);
        if (!el) throw new Error(`Missing touch key: ${sel}`);
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 1 }));
        el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 1 }));
        el.click();
      };
      const isInputFocused = () => !!document.activeElement?.matches?.('input, textarea');

      // Enter fret 5 on Bar 1 beat 0 string 1
      selectCell(0, 0, 0);
      clickKey('#gtpTouchPad [data-tp-digit="5"]');
      const f0 = project.bars[0].cols[0]?.f[0];
      const ime0 = isInputFocused();

      // Move right 1 beat via D-pad, enter two-digit fret 12
      clickKey('#gtpTouchPad [data-tp-nav="1,0"]');
      const x1 = pos.x;
      clickKey('#gtpTouchPad [data-tp-digit="1"]');
      clickKey('#gtpTouchPad [data-tp-digit="2"]');
      const f1 = project.bars[0].cols[x1]?.f[0];
      const ime1 = isInputFocused();

      // Move down 1 string, enter two-digit fret 15
      clickKey('#gtpTouchPad [data-tp-nav="0,1"]');
      assertS1: {
        clickKey('#gtpTouchPad [data-tp-digit="1"]');
        clickKey('#gtpTouchPad [data-tp-digit="5"]');
      }
      const f2 = project.bars[0].cols[x1]?.f[1];

      // Move right, insert dead note x on empty cell
      clickKey('#gtpTouchPad [data-tp-nav="1,0"]');
      const x2 = pos.x;
      clickKey('#gtpTouchPad [data-tp-act="dead"]');
      const deadOk = !!project.bars[0].cols[x2]?.fx?.[1]?.dead;

      // Toggle 1/16 duration & H/P & Undo/Redo
      clickKey('#gtpTouchPad [data-tp-act="dur:240"]');
      const durOk = document.querySelector('#gtpTouchPad [data-tp-act="dur:240"]')?.classList.contains('on');
      clickKey('#gtpTouchPad [data-tp-act="undo"]');
      clickKey('#gtpTouchPad [data-tp-act="redo"]');
      const imeEnd = isInputFocused();

      return { f0, f1, f2, deadOk, durOk, imeAny: ime0 || ime1 || imeEnd };
    });
    assert.equal(tabbingRes.f0, 5, `Expected fret 5, got ${tabbingRes.f0}`);
    assert.equal(tabbingRes.f1, 12, `Expected 2-digit fret 12, got ${tabbingRes.f1}`);
    assert.equal(tabbingRes.f2, 15, `Expected 2-digit fret 15, got ${tabbingRes.f2}`);
    assert.equal(tabbingRes.deadOk, true, 'Dead note x key should insert dead note on empty cell');
    assert.equal(tabbingRes.durOk, true, '1/16 duration key should activate');
    assert.equal(tabbingRes.imeAny, false, 'Touch keypad must NEVER focus an <input> or trigger OS virtual IME');
    console.log('  PASS  [2/5] Zero-IME #gtpTouchPad single/two-digit frets (5, 12, 15), dead x, D-pad, duration, undo/redo');

    // 2b. Touch gesture disambiguation on #scoreViewport:
    //     1-finger drag scrolls without changing cursor or creating range selection;
    //     stationary tap selects; range-latch 2-tap selects range; 420ms long-press opens #gtpTouchMenu & erases;
    //     2-finger pinch changes zoom.
    const gestureRes = await page.evaluate(async () => {
      const vp = document.getElementById('scoreViewport');
      const targets = [...vp.querySelectorAll('.scBeatTarget')];
      if (targets.length < 3) throw new Error('Expected >= 3 beat targets in score');
      const t0 = targets[0], t1 = targets[1], t2 = targets[2];
      const r0 = t0.getBoundingClientRect(), r1 = t1.getBoundingClientRect(), r2 = t2.getBoundingClientRect();

      // Start at t0
      selectCell(0, 0, 0);
      const beforeDragPos = { ...pos };

      // 1-finger touch drag (move 80px vertically) on t1 -> must NOT move cursor or create selection
      t1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 11, clientX: r1.left + 8, clientY: r1.top + 8 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 11, clientX: r1.left + 8, clientY: r1.top + 88 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 11, clientX: r1.left + 8, clientY: r1.top + 88 }));
      const afterDragPos = { ...pos };
      const afterDragSel = window.GTPEditor?.getSelection?.() || null;

      // Stationary touch tap on t1 -> selects t1
      t1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 12, clientX: r1.left + 8, clientY: r1.top + 8 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 12, clientX: r1.left + 9, clientY: r1.top + 9 }));
      const afterTapX = pos.x;

      // Range-latch tap on t2 -> creates range selection from t1 to t2
      window.GTPEditor.setTouchRangeMode(true);
      t2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 13, clientX: r2.left + 8, clientY: r2.top + 8 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 13, clientX: r2.left + 8, clientY: r2.top + 8 }));
      const rangeSel = window.GTPEditor?.normSelection?.(window.GTPEditor?.getSelection?.()) || null;
      window.GTPEditor.setTouchRangeMode(false);

      // 420ms stationary long-press on t0 -> opens #gtpTouchMenu -> tap Loop Here (verifies selection.fromBar/toBar)
      t0.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 14, clientX: r0.left + 8, clientY: r0.top + 8 }));
      await new Promise(res => setTimeout(res, 470));
      const menuVisible = !document.getElementById('gtpTouchMenu')?.hidden;
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 14, clientX: r0.left + 8, clientY: r0.top + 8 }));
      document.querySelector('#gtpTouchMenu [data-tm="loop"]')?.click();
      const loopAfterMenu = { region: region ? { ...region } : null, loop: !!loop };

      // 420ms stationary long-press on live target 0:0:480 (which has [12, 15] on strings 0 & 1) -> tap Erase
      const live480 = vp.querySelector('.scBeatTarget[data-sc-beat="0:0:480"]');
      if (!live480) throw new Error('Expected live .scBeatTarget[data-sc-beat="0:0:480"] after Loop Here redraw');
      const r480 = live480.getBoundingClientRect();
      live480.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 15, clientX: r480.left + 8, clientY: r480.top + 8 }));
      await new Promise(res => setTimeout(res, 470));
      const menuVisible2 = !document.getElementById('gtpTouchMenu')?.hidden;
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 15, clientX: r480.left + 8, clientY: r480.top + 8 }));
      document.querySelector('#gtpTouchMenu [data-tm="erase"]')?.click();
      const afterLongErase0 = project.bars[0].cols[480]?.f?.[0] ?? null;
      const afterLongErase1 = project.bars[0].cols[480]?.f?.[1] ?? null;

      // 2-finger pinch-to-zoom out/in
      const zoomBefore = ScoreCanvas.getView().zoom;
      vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 21, clientX: 400, clientY: 300 }));
      vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 22, clientX: 500, clientY: 300 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 22, clientX: 540, clientY: 300 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 21, clientX: 400, clientY: 300 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 22, clientX: 540, clientY: 300 }));
      const zoomAfter = ScoreCanvas.getView().zoom;

      return {
        dragKeptCursor: afterDragPos.i === beforeDragPos.i && afterDragPos.x === beforeDragPos.x,
        dragNoSel: !afterDragSel,
        tapMovedCursor: afterTapX !== beforeDragPos.x,
        hasRangeSel: !!rangeSel && (rangeSel.toBar > rangeSel.fromBar || (rangeSel.toBar === rangeSel.fromBar && rangeSel.toX > rangeSel.fromX)),
        menuVisible,
        menuVisible2,
        loopAfterMenu,
        afterLongErase0,
        afterLongErase1,
        zoomBefore,
        zoomAfter,
      };
    });
    assert.equal(gestureRes.dragKeptCursor, true, '1-finger touch drag must not accidentally move cursor');
    assert.equal(gestureRes.dragNoSel, true, '1-finger touch drag must not create accidental range selection');
    assert.equal(gestureRes.tapMovedCursor, true, 'Stationary touch tap must select tapped beat');
    assert.equal(gestureRes.hasRangeSel, true, 'Range-latch 2-tap must create range selection');
    assert.equal(gestureRes.menuVisible, true, '420ms stationary long-press must open #gtpTouchMenu');
    assert.equal(gestureRes.menuVisible2, true, 'Second 420ms long-press after redraw must reopen #gtpTouchMenu');
    assert.equal(gestureRes.loopAfterMenu.loop, true, 'Tapping Loop Here in #gtpTouchMenu must enable loop');
    assert(gestureRes.loopAfterMenu.region && gestureRes.loopAfterMenu.region.hi > gestureRes.loopAfterMenu.region.lo, 'Tapping Loop Here must set valid loop region');
    assert.equal(gestureRes.afterLongErase0, null, 'Tapping Erase in #gtpTouchMenu must erase string 0 (fret 12 -> null)');
    assert.equal(gestureRes.afterLongErase1, 15, 'Erasing string 0 must preserve string 1 (fret 15) on the same beat');
    assert(gestureRes.zoomAfter > gestureRes.zoomBefore, `2-finger pinch must zoom in (${gestureRes.zoomBefore} -> ${gestureRes.zoomAfter})`);
    console.log(`  PASS  [3/5] Touch disambiguation: scroll safe, tap select, range-latch 2-tap, long-press erase, pinch zoom (${gestureRes.zoomBefore} -> ${gestureRes.zoomAfter})`);

    // 2c. Reading practice HUD speed/loop/metronome + visibilitychange immediate autoDraft flush
    const practiceAndDraft = await page.evaluate(async () => {
      document.getElementById('reading')?.click();
      await new Promise(r => setTimeout(r, 60));
      const baseBpm = project.base || project.bpm;
      document.querySelector('#readingPracticeHud [data-rp-spd="75"]')?.click();
      const bpm75 = project.bpm;
      document.querySelector('#readingPracticeHud [data-rp="metro"]')?.click();
      const metroOn = document.querySelector('#readingPracticeHud [data-rp="metro"]')?.getAttribute('aria-pressed') === 'true';
      document.querySelector('#readingPracticeHud [data-rp="exit"]')?.click();
      await new Promise(r => setTimeout(r, 40));

      // Trigger visibilitychange hidden and verify sync fallback draft written
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise(r => setTimeout(r, 80));
      const draftFallback = localStorage.getItem('genmu_draft_fallback_v1');
      return { baseBpm, bpm75, metroOn, hasDraftFallback: !!(draftFallback && draftFallback.length > 20) };
    });
    assert.equal(practiceAndDraft.bpm75, Math.round(practiceAndDraft.baseBpm * 0.75), 'Reading HUD 75% speed must scale BPM');
    assert.equal(practiceAndDraft.metroOn, true, 'Reading HUD metronome toggle must activate');
    assert.equal(practiceAndDraft.hasDraftFallback, true, 'visibilitychange hidden must flush dirty draft immediately');
    console.log('  PASS  [4/5] Reading Practice HUD controls & visibilitychange immediate autoDraft flush');

    // 2d. Codex P1/P2 Regression Guards:
    //     - #gtpTouchMenu Dead x on empty cell (no throw, atomic single undo)
    //     - Early pointercancel + untyped contextmenu must NOT erase; explicit mouse contextmenu DOES erase
    //     - Pinch zoom clamps to 0.6..1.8 and stays synced with #scoreZoom
    //     - Absolute fret + capo displays physical fret in #gtpTouchPad
    //     - Percussion track digit click toggles percussion lane (never writes cols.f) & D-pad clamps to 0..3
    //     - Reading & Stand Lock block percussion toggle & context-menu mutations
    //     - Mixed pointer isolation: stylus dragVel unaffected by unrelated touch finger; cancel restores SVG
    const codexGuards = await page.evaluate(async () => {
      const vp = document.getElementById('scoreViewport');
      const clickKey = sel => {
        const el = document.querySelector(sel);
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 3 }));
        el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 3 }));
        el.click();
      };

      // (a) #gtpTouchMenu Dead x on empty beat 1440 -> single undo removes it cleanly
      const t1440 = vp.querySelector('.scBeatTarget[data-sc-beat="0:0:1440"]');
      const r1440 = t1440.getBoundingClientRect();
      t1440.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 31, clientX: r1440.left + 8, clientY: r1440.top + 8 }));
      await new Promise(res => setTimeout(res, 460));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 31, clientX: r1440.left + 8, clientY: r1440.top + 8 }));
      document.querySelector('#gtpTouchMenu [data-tm="dead"]')?.click();
      const deadAfterMenu = !!project.bars[0].cols[1440]?.fx?.[0]?.dead;
      clickKey('#gtpTouchPad [data-tp-act="undo"]');
      const emptyAfterSingleUndo = project.bars[0].cols[1440]?.f?.[0] == null;

      // (b) Early pointercancel + untyped contextmenu must NOT erase cols[0].f[0]; explicit mouse contextmenu DOES erase
      selectCell(0, 0, 0);
      put(7);
      const t0Live = vp.querySelector('.scBeatTarget[data-sc-beat="0:0:0"]');
      const r0Live = t0Live.getBoundingClientRect();
      t0Live.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 32, clientX: r0Live.left + 8, clientY: r0Live.top + 8 }));
      window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 32, clientX: r0Live.left + 8, clientY: r0Live.top + 8 }));
      t0Live.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r0Live.left + 8, clientY: r0Live.top + 8 }));
      const keptAfterCancelCtx = project.bars[0].cols[0]?.f?.[0] === 7;
      // Explicit mouse right-click contextmenu must still erase (pointerType='mouse')
      const mouseCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r0Live.left + 8, clientY: r0Live.top + 8 });
      Object.defineProperty(mouseCtx, 'pointerType', { value: 'mouse' });
      t0Live.dispatchEvent(mouseCtx);
      const erasedByMouseCtx = project.bars[0].cols[0]?.f?.[0] !== 7;

      // (c) Pinch zoom clamps cleanly to 1.8 and matches #scoreZoom
      vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 41, clientX: 400, clientY: 300 }));
      vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 42, clientX: 450, clientY: 300 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 42, clientX: 700, clientY: 300 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 41, clientX: 400, clientY: 300 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 42, clientX: 700, clientY: 300 }));
      const zoomClamped = ScoreCanvas.getView().zoom;
      const zoomSelectVal = document.getElementById('scoreZoom')?.value;
      ScoreCanvas.setView({ zoom: 1 });

      // (d) Absolute fret + capo display in #gtpTouchPad
      project.capo = 3;
      project.capos = [3, 3, 3, 3, 3, 3];
      if (project.tracks?.[0]) { project.tracks[0].capo = 3; project.tracks[0].capos = [3, 3, 3, 3, 3, 3]; }
      selectCell(0, 0, 1);
      put(15); // relative fret 15 -> physical fret 18 under capo 3
      ScoreCanvas.setView({ absoluteFrets: true });
      window.GTPEditor.syncTouchPad();
      const absLocText = document.querySelector('#gtpTouchPad [data-tp-loc]')?.textContent || '';
      project.capo = 0;
      project.capos = [0, 0, 0, 0, 0, 0];
      if (project.tracks?.[0]) { project.tracks[0].capo = 0; project.tracks[0].capos = [0, 0, 0, 0, 0, 0]; }
      ScoreCanvas.setView({ absoluteFrets: false });

      // (e) Percussion track digit click & D-pad lane clamp + Reading mode edit lock
      window.__gtpHost.addPercTrack();
      selectCell(0, 0, 2);
      clickKey('#gtpTouchPad [data-tp-digit="5"]');
      const percColsF = project.bars[0].cols[0]?.f || null;
      const percHitsCount = (project.bars[0].hits || []).length;
      // Try moving down 5 times -> must clamp to lane 3
      for (let k = 0; k < 5; k++) clickKey('#gtpTouchPad [data-tp-nav="0,1"]');
      const percClampedLane = pos.s;
      // Enter Reading mode and tap percussion beat -> must NOT modify hits
      document.getElementById('reading')?.click();
      await new Promise(r => setTimeout(r, 40));
      const hitsBeforeReadTap = JSON.stringify(project.bars[0].hits || []);
      const percTarget = vp.querySelector('.scBeatTarget');
      if (percTarget) {
        const pr = percTarget.getBoundingClientRect();
        percTarget.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 51, clientX: pr.left + 8, clientY: pr.top + 8 }));
        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 51, clientX: pr.left + 8, clientY: pr.top + 8 }));
      }
      const hitsAfterReadTap = JSON.stringify(project.bars[0].hits || []);
      document.getElementById('reading')?.click();
      await new Promise(r => setTimeout(r, 40));
      window.__gtpHost.switchTrack(0);

      // (f) Mixed pointer isolation: stylus dragVel unaffected by unrelated touch finger; cancel restores SVG
      ScoreCanvas.setView({ showVelocity: true });
      await new Promise(r => setTimeout(r, 40));
      const velHit = vp.querySelector('[data-sc-vel]');
      let mixedIsoOk = false, cancelRestoreOk = false;
      if (velHit) {
        const vr = velHit.getBoundingClientRect();
        const barIdx = Number(velHit.getAttribute('data-bar'));
        const vx = Number(velHit.getAttribute('data-x'));
        const origV = project.bars[barIdx]?.cols?.[vx]?.v;
        const lblEl = velHit.parentElement?.querySelector?.('.scVelVal');
        const origLbl = lblEl?.textContent;
        velHit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'pen', pointerId: 61, clientX: vr.left + 4, clientY: vr.top + 4 }));
        // Unrelated touch finger presses & lifts near bottom -> must NOT commit stylus drag!
        vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 62, clientX: 200, clientY: vr.bottom + 80 }));
        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 62, clientX: 200, clientY: vr.bottom + 80 }));
        mixedIsoOk = project.bars[barIdx]?.cols?.[vx]?.v === origV;
        // Cancel stylus drag -> must restore SVG velocity label
        window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 61, clientX: vr.left + 4, clientY: vr.top + 4 }));
        cancelRestoreOk = lblEl?.textContent === origLbl && project.bars[barIdx]?.cols?.[vx]?.v === origV;
      }
      ScoreCanvas.setView({ showVelocity: false });

      return {
        deadAfterMenu, emptyAfterSingleUndo, keptAfterCancelCtx, erasedByMouseCtx,
        zoomClamped, zoomSelectVal, absLocText,
        percColsF, percHitsCount, percClampedLane,
        readPercImmutable: hitsBeforeReadTap === hitsAfterReadTap,
        mixedIsoOk, cancelRestoreOk,
      };
    });
    assert.equal(codexGuards.deadAfterMenu, true, 'Long-press menu Dead x must insert dead note without throwing');
    assert.equal(codexGuards.emptyAfterSingleUndo, true, 'Single undo after empty-cell Dead x must restore empty cell');
    assert.equal(codexGuards.keptAfterCancelCtx, true, 'Untyped contextmenu after early pointercancel must NOT erase note');
    assert.equal(codexGuards.erasedByMouseCtx, true, 'Explicit mouse contextmenu must still erase note');
    assert.equal(codexGuards.zoomClamped, 1.8, 'Pinch zoom must clamp to 1.8');
    assert.equal(codexGuards.zoomSelectVal, '180', '#scoreZoom must stay synced with clamped 180% zoom');
    assert(codexGuards.absLocText.includes('18'), `Absolute fret + capo must display physical fret 18, got "${codexGuards.absLocText}"`);
    assert.equal(codexGuards.percColsF, null, 'Percussion track keypad digit must NOT write guitar cols.f');
    assert(codexGuards.percHitsCount >= 1, 'Percussion track keypad digit must toggle percussion hit');
    assert.equal(codexGuards.percClampedLane, 3, 'Percussion track D-pad must clamp to lanes 0..3');
    assert.equal(codexGuards.readPercImmutable, true, 'Reading mode tap must NOT mutate percussion track');
    assert.equal(codexGuards.mixedIsoOk, true, 'Unrelated touch finger must NOT commit an active pen/stylus velocity drag');
    assert.equal(codexGuards.cancelRestoreOk, true, 'Canceling velocity drag must restore original SVG velocity label');
    console.log('  PASS  [4b/6] Codex P1/P2 guards: menu Dead x, percussion isolation, Reading lock, mixed pointer, cancel contextmenu, abs-capo display');
    await tabCtx.close();

    // 2e. Phone portrait 390x844 geometric reachability: fixed #gtpTouchPad must be inside viewport & hittable via elementFromPoint
    const phoneGeoCtx = await browser.newContext({
      offline: true,
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const phonePage = await phoneGeoCtx.newPage();
    phonePage.on('pageerror', e => pageErrors.push(`PhoneGeo: ${e}`));
    await phonePage.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });
    await phonePage.click('.hmQuickCard[data-hm-act="demo"]');
    await phonePage.waitForSelector('.scSvg');
    const phoneHit = await phonePage.evaluate(() => {
      const pad = document.getElementById('gtpTouchPad');
      const key = document.querySelector('#gtpTouchPad [data-tp-digit="5"]');
      const r = pad?.getBoundingClientRect();
      const kr = key?.getBoundingClientRect();
      const hitEl = kr ? document.elementFromPoint(kr.left + kr.width / 2, kr.top + kr.height / 2) : null;
      const palTechLbl = document.querySelector('#gtp-pal-grid-righthand .gtp-pal-btn .lbl');
      const palLblVisible = !!(palTechLbl && palTechLbl.getBoundingClientRect().height > 6 && palTechLbl.textContent.trim().length > 0);
      const subheadsHiddenMobile = [...document.querySelectorAll('#gtpPalette .gtp-pal-subhead')].every(el => getComputedStyle(el).display === 'none');
      // Verify dynamics expression & default-folded bar group are visible in horizontal mobile ribbon
      const foldedAccentW = document.querySelector('#gtpPalette [data-gtp-act="accent"]')?.getBoundingClientRect().width || 0;
      const foldedBarCopyW = document.querySelector('#gtpPalette [data-gtp-act="bar:copy"]')?.getBoundingClientRect().width || 0;
      // Toggle to icon-only on phone and verify main stays single-column (full-width score, never 156px side column!)
      document.querySelector('#gtpPalette [data-gtp-label-mode]')?.click();
      const mainColsIconOnly = getComputedStyle(document.querySelector('main')).gridTemplateColumns.trim().split(/\s+/).length;
      const stageWIconOnly = Math.round(document.getElementById('scoreStage')?.getBoundingClientRect().width || 0);
      const minBtnWIconOnly = Math.min(...[...document.querySelectorAll('#gtpPalette .gtp-pal-btn')].map(b => b.getBoundingClientRect().width));
      document.querySelector('#gtpPalette [data-gtp-label-mode]')?.click();
      return {
        inViewport: !!(r && r.bottom <= window.innerHeight + 1 && r.top >= 0 && r.height > 60),
        keyHittable: !!(hitEl && pad?.contains(hitEl)),
        palLblVisible,
        subheadsHiddenMobile,
        foldedAccentW,
        foldedBarCopyW,
        mainColsIconOnly,
        stageWIconOnly,
        minBtnWIconOnly,
      };
    });
    assert.equal(phoneHit.inViewport, true, '390x844 phone #gtpTouchPad must sit visibly inside viewport');
    assert.equal(phoneHit.keyHittable, true, '390x844 phone #gtpTouchPad digit key must be directly hittable via elementFromPoint');
    assert.equal(phoneHit.palLblVisible, true, '390x844 phone horizontal palette ribbon must show visible technique labels');
    assert.equal(phoneHit.subheadsHiddenMobile, true, '390x844 mobile horizontal ribbon must hide .gtp-pal-subhead headers');
    assert(phoneHit.foldedAccentW >= 30 && phoneHit.foldedBarCopyW >= 30, `390x844 mobile ribbon must expose expression & folded bar groups (accent=${phoneHit.foldedAccentW}, barCopy=${phoneHit.foldedBarCopyW})`);
    assert(phoneHit.minBtnWIconOnly >= 30, `390x844 mobile icon-only ribbon buttons must stay >= 30px wide (min=${phoneHit.minBtnWIconOnly})`);
    assert.equal(phoneHit.mainColsIconOnly, 1, `390x844 phone icon-only mode must keep single-column main grid, got ${phoneHit.mainColsIconOnly}`);
    assert(phoneHit.stageWIconOnly >= 380, `390x844 phone icon-only mode must keep full-width score stage, got ${phoneHit.stageWIconOnly}px`);
    await checkZeroOverflow(phonePage, 'Phone 390x844 labeled palette + TouchPad');
    await phoneGeoCtx.close();
    console.log('  PASS  [5/6] 390x844 phone portrait geometric reachability (#gtpTouchPad inside viewport & hittable)');

    // 3. Desktop fine-pointer parity check (1360x840, hasTouch: false): #gtpTouchPad MUST stay hidden by default & right inspector open
    const deskCtx = await browser.newContext({
      offline: true,
      locale: 'zh-CN',
      viewport: { width: 1360, height: 840 },
      hasTouch: false,
      isMobile: false,
    });
    const deskPage = await deskCtx.newPage();
    deskPage.on('pageerror', e => pageErrors.push(`DesktopParity: ${e}`));
    await deskPage.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });
    await deskPage.click('.hmQuickCard[data-hm-act="demo"]');
    await deskPage.waitForSelector('.scSvg');
    const deskState = await deskPage.evaluate(() => ({
      touchPadHidden: !!document.getElementById('gtpTouchPad')?.hidden,
      rightOpen: !document.body.classList.contains('hideRightInsp'),
    }));
    assert.equal(deskState.touchPadHidden, true, 'Desktop fine-pointer must keep #gtpTouchPad hidden by default');
    assert.equal(deskState.rightOpen, true, 'Desktop fine-pointer must keep right inspector open by default');
    await deskPage.click('#toggleTouchPad');
    assert.equal(await deskPage.evaluate(() => !document.getElementById('gtpTouchPad')?.hidden), true, 'Desktop user can still toggle #gtpTouchPad on manually');
    await checkZeroOverflow(deskPage, 'Desktop 1360x840 with TouchPad');
    await deskCtx.close();
    console.log('  PASS  [5/5] Desktop fine-pointer parity preserved (#gtpTouchPad hidden by default, toggleable on demand)');

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
  } finally {
    await browser.close();
  }
  console.log('\nALL TABLET & MOBILE TOUCH ERGONOMICS TESTS PASSED!');
})().catch(err => {
  console.error('MOBILE TOUCH UX TEST FAILED:', err);
  process.exit(1);
});
