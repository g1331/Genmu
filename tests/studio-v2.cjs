#!/usr/bin/env node
'use strict';

// Comprehensive Phase 2 Studio Test Suite:
//   - Zero embedded copyrighted scores (royalty-free demo on boot)
//   - Dual independent UI (dark/light/system) × Paper (white/warm/dark) themes
//   - Bilingual zh / en live switching (GenmuI18n)
//   - White-paper WYSIWYG score editing (click, 0-24 frets, GP8 shortcuts, Staff+TAB, Flow, Focus Read)
//   - Pure-guitar multi-track + all-guitar body percussion mixer & Grand Score
//   - Metronome, Count-in, Speed Trainer, Tuner, Audio Sync, Creator Studio, Stand Lock, Ctrl+K
//   - MusicXML 4.0 round-trip via alphaTab + Standard Multi-Track MIDI export
//   - Desktop (1360x840) & Mobile (390x844) zero horizontal overflow + optional --screenshots

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

const SHOT_ARG = process.argv.indexOf('--screenshots');
const SHOT_DIR = SHOT_ARG >= 0 ? process.argv[SHOT_ARG + 1] : null;

if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

(async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ offline: true, locale: 'zh-CN', viewport: { width: 1360, height: 840 } });
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('net: ' + r.url()); });

    await page.goto(standaloneUrl(), { timeout: 120000 });
    await page.waitForSelector('#homeView:not([hidden])');

    // 0. Default Studio Home Workbench on startup (replaces jumping straight into demo song!)
    const homeBoot = await page.evaluate(() => ({
      homing: document.body.classList.contains('homing'),
      homeVisible: !document.getElementById('homeView')?.hidden,
      quickCards: document.querySelectorAll('#homeView .hmQuickCard').length,
      startupVal: document.getElementById('hmStartupMode')?.value,
      homeOv: document.documentElement.scrollWidth - window.innerWidth,
      text: document.getElementById('homeView')?.textContent || '',
    }));
    console.log('HOME BOOT:', { ...homeBoot, text: undefined });
    assert.equal(homeBoot.homing, true, 'App must land on Home Workbench by default');
    assert.equal(homeBoot.homeVisible, true, '#homeView must be visible on default boot');
    assert.ok(homeBoot.quickCards >= 4, 'Home must show quick-start template cards');
    assert.equal(homeBoot.startupVal, 'home', 'Default startup mode must be home');
    assert.equal(homeBoot.homeOv, 0, 'Home workbench horizontal overflow must be 0');
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u2728]/u.test(homeBoot.text), 'Home view must have 0 emojis');

    // Enter Edit mode via header mode switch (or quick-start card)
    await page.click('#editView');
    await page.waitForSelector('#scoreViewport .scSvg');

    // 1. Copyright-free boot + default Dark UI × White Paper theme + Pro Canvas Dominance (>= 72%)
    const boot = await page.evaluate(() => {
      const vpH = document.getElementById('scoreViewport')?.getBoundingClientRect().height || 0;
      const drawerH = document.getElementById('bottomDrawer')?.getBoundingClientRect().height || 0;
      return {
        builtinLen: builtinData.length,
        title: project.title,
        format: project.format,
        tracks: project.tracks.length,
        uiTheme: document.documentElement.dataset.uiTheme,
        paperTheme: document.documentElement.dataset.paperTheme,
        lang: document.documentElement.dataset.lang,
        paperBg: getComputedStyle(document.documentElement).getPropertyValue('--paper-bg').trim(),
        deskOv: document.documentElement.scrollWidth - window.innerWidth,
        pages: document.querySelectorAll('#scoreViewport .scorePage').length,
        palBtns: document.querySelectorAll('#gtpPalette .gtp-pal-btn').length,
        vpHeight: Math.round(vpH),
        vpRatio: +(vpH / window.innerHeight).toFixed(3),
        drawerHeight: Math.round(drawerH),
        layoutState: window.GenmuLayout?.getState?.(),
      };
    });
    console.log('BOOT:', boot);
    assert.equal(boot.builtinLen, 0, 'Must have 0 embedded copyrighted scores');
    assert.equal(boot.format, 'genmu2', 'Project must be genmu2');
    assert.equal(boot.uiTheme, 'dark', 'Default UI theme should be dark');
    assert.equal(boot.paperTheme, 'white', 'Default score paper theme should be white');
    assert.equal(boot.paperBg, '#ffffff', 'White paper --paper-bg should be #ffffff');
    assert.equal(boot.deskOv, 0, 'Desktop initial horizontal overflow must be 0');
    assert.ok(boot.pages >= 1, 'Page view must render at least 1 crisp score page');
    assert.ok(boot.palBtns >= 30, 'Left fingerstyle palette must mount >= 30 action buttons');
    assert.ok(boot.vpHeight >= 570 && boot.vpRatio >= 0.72, `Canvas height at 1360x840 must be >= 72% & >= 570px (got ${boot.vpHeight}px = ${(boot.vpRatio * 100).toFixed(1)}%)`);
    assert.equal(boot.drawerHeight, 0, 'Bottom drawer must default closed (0px) on boot');
    assert.deepEqual(boot.layoutState, { leftOpen: true, rightOpen: true, drawerTab: null, lastDrawerTab: 'overview' });

    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '01_dark_white_default.png') });

    // 1b. Native Desktop Menu Bar hover-switch + Escape close + Left/Right Panel & Bottom Drawer Toggles
    await page.click('#fileMenu summary');
    assert.equal(await page.evaluate(() => document.getElementById('fileMenu').open), true, 'Clicking File opens File menu');
    await page.hover('#editMenu summary');
    assert.equal(await page.evaluate(() => !document.getElementById('fileMenu').open && document.getElementById('editMenu').open), true, 'Hovering Edit while File is open must switch seamlessly');
    await page.hover('#viewMenu summary');
    assert.equal(await page.evaluate(() => !document.getElementById('editMenu').open && document.getElementById('viewMenu').open), true, 'Hovering View while Edit is open must switch seamlessly');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.querySelectorAll('.menuBar details[open]').length), 0, 'Escape must close active menu');

    // Bottom Drawer open / switch tabs / close back to 0px (duplicate #statusBar drawer tabs removed)
    assert.equal(await page.evaluate(() => document.querySelectorAll('#statusBar [data-drawer-tab]').length), 0, 'Duplicate #statusBar drawer tab bar must be removed');
    await page.click('#toggleBottomDrawer');
    for (const tab of ['overview', 'mixer', 'fretboard', 'audiosync']) {
      await page.click(`#bottomDrawer [data-drawer-head-tab="${tab}"]`);
      await page.waitForTimeout(40);
      const st = await page.evaluate(t => ({
        tab: window.GenmuLayout.getState().drawerTab,
        drawerH: document.getElementById('bottomDrawer').getBoundingClientRect().height,
        paneVis: !document.querySelector(`[data-drawer-pane="${t}"]`).hidden,
      }), tab);
      assert.equal(st.tab, tab, `Drawer should switch to ${tab}`);
      assert.ok(st.drawerH > 40, `Drawer tab ${tab} must expand visibly`);
      assert.equal(st.paneVis, true, `Drawer pane ${tab} must be visible`);
    }
    await page.click('#bottomDrawerClose');
    assert.equal(await page.evaluate(() => document.getElementById('bottomDrawer').getBoundingClientRect().height), 0, 'Closing bottom drawer must collapse to 0px');

    // Left / Right / Bottom panel header toggles
    await page.click('#toggleLeftPal');
    assert.equal(await page.evaluate(() => window.GenmuLayout.getState().leftOpen), false);
    assert.equal(await page.isVisible('#gtpPalette'), false);
    await page.click('#toggleLeftPal');
    assert.equal(await page.isVisible('#gtpPalette'), true);

    await page.click('#toggleRightInsp');
    assert.equal(await page.evaluate(() => window.GenmuLayout.getState().rightOpen), false);
    assert.equal(await page.isVisible('#rightInspector'), false);
    await page.click('#toggleRightInsp');
    assert.equal(await page.isVisible('#rightInspector'), true);

    await page.click('#toggleBottomDrawer');
    assert.ok(await page.evaluate(() => document.getElementById('bottomDrawer').getBoundingClientRect().height > 40));
    await page.click('#toggleBottomDrawer');
    assert.equal(await page.evaluate(() => document.getElementById('bottomDrawer').getBoundingClientRect().height), 0);

    // 2. Dual-Axis Theme switching + zh/en i18n (inside View Menu)
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // dark -> light
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.uiTheme), 'light');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.paperTheme), 'white');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '02_light_white.png') });

    // Toggle English UI
    await page.click('#viewMenu summary');
    await page.click('#langBtn');
    await page.waitForTimeout(80);
    const enState = await page.evaluate(() => ({
      lang: document.documentElement.dataset.lang,
      file: document.querySelector('#fileMenu summary').textContent.trim(),
      read: document.getElementById('reading').textContent.trim(),
      mixer: document.querySelector('#mixerDock strong').textContent.trim(),
    }));
    console.log('EN STATE:', enState);
    assert.equal(enState.lang, 'en');
    assert.equal(enState.file, 'File');
    assert.equal(enState.read, 'Read');
    assert.equal(enState.mixer, 'Multi-Track Mixer');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '03_en_light_white.png') });

    // Switch back to Chinese & test warm/dark paper + dark UI
    await page.click('#viewMenu summary');
    await page.click('#langBtn');
    await page.click('#viewMenu summary');
    await page.selectOption('#paperThemeSelect', 'warm');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.paperTheme), 'warm');
    await page.click('#viewMenu summary');
    await page.selectOption('#paperThemeSelect', 'dark');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.paperTheme), 'dark');
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // light -> system
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // system -> dark
    await page.click('#viewMenu summary');
    await page.selectOption('#paperThemeSelect', 'white');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.uiTheme), 'dark');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.paperTheme), 'white');

    // 3. White-Paper WYSIWYG Editing + Contextual Right Inspector + GP8 Keyboard Flow
    await page.click('#fileMenu summary');
    await page.click('#new');
    await page.waitForTimeout(80);
    // Contextual right inspector: empty cell hides .noteOnlyBlock and shows #emptyNoteHint
    const emptyCtx = await page.evaluate(() => ({
      noteOnlyHidden: document.getElementById('noteOnlyBlock').hidden,
      emptyHintVisible: !document.getElementById('emptyNoteHint').hidden,
    }));
    assert.deepEqual(emptyCtx, { noteOnlyHidden: true, emptyHintVisible: true }, 'Empty cell must collapse note-only controls & show quiet hint');
    await page.click('#scoreViewport .scBeatTarget >> nth=0');
    await page.keyboard.press('5');
    await page.waitForTimeout(60);
    let fret0 = await page.evaluate(() => project.bars[0].cols[0]?.f[pos.s]);
    assert.equal(fret0, 5, 'Direct numeric key on white score must write fret 5');
    const filledCtx = await page.evaluate(() => ({
      noteOnlyHidden: document.getElementById('noteOnlyBlock').hidden,
      emptyHintVisible: !document.getElementById('emptyNoteHint').hidden,
    }));
    assert.deepEqual(filledCtx, { noteOnlyHidden: false, emptyHintVisible: false }, 'Selected note must reveal note-only controls & hide empty hint');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('12');
    await page.waitForTimeout(60);
    await page.keyboard.press('n'); // natural harmonic
    const nhCheck = await page.evaluate(() => {
      const c = project.bars[pos.i].cols[pos.x];
      return { f: c?.f[pos.s], h: c?.fx?.[pos.s]?.harmonicType, pitch: c?.fx?.[pos.s]?.pitch };
    });
    assert.equal(nhCheck.f, 12);
    assert.equal(nhCheck.h, 1, 'Pressing N on fret 12 must create natural harmonic');
    assert.ok(nhCheck.pitch > 40, 'Natural harmonic must have sounding pitch');

    // Alt+ArrowUp transpose & Ctrl+Z undo
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Alt+ArrowUp');
    assert.equal(await page.evaluate(() => project.bars[0].cols[0]?.f[pos.s]), 6, 'Alt+Up must transpose fret 5 -> 6');
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(() => project.bars[0].cols[0]?.f[pos.s]), 5, 'Ctrl+Z must undo transpose');

    // 3b. Left-Palette 1-Click Toggle-OFF & Clear FX Regression (all tricky techniques)
    const palToggleRes = await page.evaluate(() => {
      const clickPal = act => document.querySelector(`#gtpPalette [data-gtp-act="${act}"]`)?.click();
      const isOn = act => !!document.querySelector(`#gtpPalette [data-gtp-act="${act}"]`)?.classList.contains('on');
      // Set up 3 notes on string 0 at x=0 (fret 5), x=480 (fret 7), x=960 (fret 9) + chord on x=0 for rasgueado
      const b = project.bars[0];
      b.cols[0] = { ...column('pick', 80), f: [5, 5, null, null, null, null], fx: { 0: { len: 480 }, 1: { len: 480 } } };
      b.cols[480] = { ...column('pick', 80), f: [7, null, null, null, null, null], fx: { 0: { len: 480 } } };
      b.cols[960] = { ...column('pick', 80), f: [9, null, null, null, null, null], fx: { 0: { len: 480 } } };
      selectCell(0, 0, 0);

      // (a) Single-click toggle ON then 1-click toggle OFF for multi-state & single-state techniques
      const singleChecks = {};
      for (const act of ['slideIn', 'slideOut', 'vibrato', 'dead', 'palmMute', 'buzz', 'nh', 'ah', 'th', 'ras', 'down', 'up', 'am', 'amDown', 'ta', 'pm', 'letRing']) {
        clickPal(act);
        const afterOn = isOn(act);
        clickPal(act);
        const afterOff = isOn(act);
        singleChecks[act] = { afterOn, afterOff };
      }

      // (b) H/P & Slide toggled OFF from the LANDING note (x=480) even when a 3rd note (x=960) follows!
      selectCell(0, 0, 0);
      clickPal('hp');
      selectCell(0, 480, 0);
      const hpOnLanding = isOn('hp');
      clickPal('hp'); // MUST remove (0->480), NOT add (480->960)!
      const hpOffLanding = isOn('hp');
      const hpSpillTo960 = !!b.cols[960]?.fx?.[0]?.link;

      selectCell(0, 0, 0);
      clickPal('slideLegato');
      selectCell(0, 480, 0);
      const slideOnLanding = isOn('slideLegato');
      clickPal('slideLegato');
      const slideOffLanding = isOn('slideLegato');
      const slideSpillTo960 = !!b.cols[480]?.fx?.[0]?.slide;

      // (c) boardSlap & lightMute on empty beat x=1440 MUST delete auto-created dead column when toggled OFF
      delete b.cols[1440];
      selectCell(0, 1440, 0);
      clickPal('boardSlap');
      const bsOn = isOn('boardSlap') && !!b.cols[1440];
      clickPal('boardSlap');
      const bsOffClean = !isOn('boardSlap') && !b.cols[1440];

      clickPal('lightMute');
      const lmOn = isOn('lightMute') && !!b.cols[1440];
      clickPal('lightMute');
      const lmOffClean = !isOn('lightMute') && !b.cols[1440];

      // (d) clearFx strips stacked techniques while preserving pitch fret 5
      selectCell(0, 0, 0);
      clickPal('vibrato');
      clickPal('slideIn');
      clickPal('down');
      clickPal('pm');
      clickPal('clearFx');
      const clearFxRes = {
        fretKept: b.cols[0]?.f?.[0] === 5,
        vibGone: !b.cols[0]?.fx?.[0]?.vib,
        entryGone: !b.cols[0]?.fx?.[0]?.entry,
        modePick: b.cols[0]?.mode === 'pick',
        pmGone: !(b.hits || []).some(h => h[0] === 0),
      };

      return { singleChecks, hpOnLanding, hpOffLanding, hpSpillTo960, slideOnLanding, slideOffLanding, slideSpillTo960, bsOn, bsOffClean, lmOn, lmOffClean, clearFxRes };
    });
    for (const [act, st] of Object.entries(palToggleRes.singleChecks)) {
      assert.equal(st.afterOn, true, `Left palette ${act} must activate on 1st click`);
      assert.equal(st.afterOff, false, `Left palette ${act} must deactivate cleanly on 2nd click`);
    }
    assert.equal(palToggleRes.hpOnLanding, true, 'H/P must highlight on landing note');
    assert.equal(palToggleRes.hpOffLanding, false, 'Clicking H/P on landing note must remove it');
    assert.equal(palToggleRes.hpSpillTo960, false, 'Removing H/P on landing note must NOT add a new link forward');
    assert.equal(palToggleRes.slideOnLanding, true, 'Slide must highlight on landing note');
    assert.equal(palToggleRes.slideOffLanding, false, 'Clicking Slide on landing note must remove it');
    assert.equal(palToggleRes.slideSpillTo960, false, 'Removing Slide on landing note must NOT add a new slide forward');
    assert.equal(palToggleRes.bsOn && palToggleRes.bsOffClean, true, 'boardSlap must toggle off cleanly without leaving dead X column');
    assert.equal(palToggleRes.lmOn && palToggleRes.lmOffClean, true, 'lightMute must toggle off cleanly without leaving dead X column');
    assert.deepEqual(palToggleRes.clearFxRes, { fretKept: true, vibGone: true, entryGone: true, modePick: true, pmGone: true }, 'clearFx must strip all techniques while keeping note pitch');

    // 4. Multi-Track Pure-Guitar Duo + Grand Score + 5-Line Staff + TAB
    await page.click('#fileMenu summary');
    await page.click('#demoDuo');
    await page.waitForTimeout(120);
    // Multi-track load updates Drawer mixer badge cleanly without forcing drawer open
    assert.equal(await page.textContent('#drawerMixerBadge'), '3');
    await page.click('#viewMenu summary');
    await page.click('#staffToggle');
    await page.click('#viewMenu summary');
    await page.click('#grandToggle');
    if (await page.evaluate(() => document.getElementById('bottomDrawer').hidden)) await page.click('#toggleBottomDrawer');
    await page.click('#bottomDrawer [data-drawer-head-tab="mixer"]');
    await page.waitForTimeout(120);
    const duoState = await page.evaluate(() => ({
      tracks: project.tracks.length,
      kinds: project.tracks.map(t => t.kind),
      mixerRows: document.querySelectorAll('#mixerTracks .mixerRow').length,
      view: ScoreCanvas.getView(),
      events: arrangeAll(project, tm, 0).length,
      deskOv: document.documentElement.scrollWidth - window.innerWidth,
    }));
    console.log('DUO MULTITRACK:', duoState);
    assert.equal(duoState.tracks, 3, 'exampleDuo should have 3 pure-guitar tracks (2 guitars + body percussion)');
    assert.equal(duoState.mixerRows, 3);
    assert.equal(duoState.view.showStaff, true);
    assert.equal(duoState.view.grandScore, true);
    assert.ok(duoState.events > 50, 'Multi-track arrangeAll should produce merged events');
    assert.equal(duoState.deskOv, 0, 'Grand score + Staff desktop overflow must be 0');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '04_multitrack_grand_staff.png') });

    // Test Focus Read mode (hides side panels + bottom drawer, full-bleed white score)
    await page.click('#reading');
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => document.body.classList.contains('scoreReading')), true);
    assert.equal(await page.isVisible('#bottomDrawer'), false, 'Focus Read must hide bottom drawer');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '05_focus_reading.png') });
    await page.click('#editView');
    assert.equal(await page.evaluate(() => document.body.classList.contains('scoreReading')), false);

    // Test seamless non-pausing track switch during live multi-track playback
    await page.click('#play');
    await page.waitForFunction(() => running && Number.isFinite(zero), null, { timeout: 8000 });
    const playSerialBefore = await page.evaluate(() => serial);
    await page.click('#mixerTracks .mixerRow:nth-child(2) .trackMeta');
    await page.waitForTimeout(80);
    const afterTrackSwitch = await page.evaluate(() => ({
      activeTrack: project.activeTrack,
      running: !!running,
      serial
    }));
    assert.equal(afterTrackSwitch.activeTrack, 1, 'Clicking Track 2 in mixer must switch activeTrack to 1');
    assert.equal(afterTrackSwitch.running, true, 'Switching track during playback must NOT pause');
    assert.equal(afterTrackSwitch.serial, playSerialBefore, 'Switching track during playback must not restart audio engine');
    await page.click('#stop');
    await page.click('#mixerTracks .mixerRow:nth-child(1) .trackMeta');

    // Test adding a track and toggling Mute/Solo
    await page.click('#mixerAddPerc');
    assert.equal(await page.evaluate(() => project.tracks.length), 4);
    await page.click('#mixerTracks .mixerRow:nth-child(1) .mixerBtnS');
    assert.equal(await page.evaluate(() => project.tracks[0].solo), true);
    await page.click('#mixerTracks .mixerRow:nth-child(1) .mixerBtnS'); // unsolo
    await page.click('#bottomDrawerClose');

    // 5. Practice & Studio Power Tools
    await page.click('#metronomeBtn');
    assert.equal(await page.evaluate(() => PracticeKit.metronome.enabled), true);
    await page.click('#countInBtn');
    assert.equal(await page.evaluate(() => PracticeKit.metronome.countIn), true);

    // Ctrl+K Command Palette (clean bilingual labels, zero parenthetical echoes)
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(80);
    const cmdOpen = await page.evaluate(() => ({
      open: !!document.querySelector('#ckPaletteBackdrop, .ck-palette'),
      firstLabel: document.querySelector('.ck-pal-item .ck-pal-label')?.textContent?.trim() || '',
    }));
    assert.ok(cmdOpen.open, 'Ctrl+K must open global command palette');
    assert.ok(!/\([A-Z][a-z]+/.test(cmdOpen.firstLabel), 'Chinese command palette must not echo English in parentheses: ' + cmdOpen.firstLabel);
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '08_command_palette.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
    assert.equal(await page.evaluate(() => !!document.querySelector('#ckPaletteBackdrop')), false, 'Escape must close command palette');

    // Home Workbench via File -> My Library / Workbench (0 emojis, full-canvas Home view) + regression for [object Object] tab & HTML entities
    await page.click('#fileMenu summary');
    await page.click('#openWelcome');
    await page.waitForTimeout(80);
    const welcomeCheck = await page.evaluate(() => {
      const hv = document.getElementById('homeView');
      return {
        open: !!hv && !hv.hidden && document.body.classList.contains('homing'),
        text: hv?.textContent || '',
        quickCards: hv ? hv.querySelectorAll('.hmQuickCard').length : 0,
      };
    });
    assert.ok(welcomeCheck.open, 'Home workbench must open from File -> My Library');
    assert.ok(welcomeCheck.quickCards >= 4, 'Home workbench must show quick-start cards');
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u2728]/u.test(welcomeCheck.text), 'Home workbench must have 0 emojis');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '09_welcome_home.png') });
    await page.click('#editView');
    await page.waitForTimeout(80);

    // Regression: HTML entity decoding (`Sweet Child O&#039; Mine`) + no `[object Object]` tab alias
    const entityTabCheck = await page.evaluate(() => {
      const dirtyProj = validate({ ...blank(), title: 'Sweet Child O&#039; Mine &amp; Co.' });
      dirtyProj.tracks[0].name = 'Lead &apos;Guitar&apos;';
      const healed = validate(dirtyProj);
      scoreTabs.open(healed, { markDirty: true });
      const activeTabText = document.querySelector('#scoreTabs .scoreTab.current span')?.textContent?.trim() || '';
      const docTitle = document.title;
      // Also verify literal tags survive untouched
      const lit = validate({ ...blank(), title: '草稿 <i>一</i>' }).title;
      // Close the temporary test tab cleanly
      dirty = false;
      scoreTabs.sync();
      document.querySelector('#scoreTabs .scoreTab.current .scoreClose')?.click();
      return { title: healed.title, trackName: healed.tracks[0].name, activeTabText, docTitle, lit };
    });
    assert.equal(entityTabCheck.title, "Sweet Child O' Mine & Co.", 'HTML entities must decode in title');
    assert.equal(entityTabCheck.trackName, "Lead 'Guitar'", 'HTML entities must decode in track name');
    assert.equal(entityTabCheck.activeTabText, "Sweet Child O' Mine & Co.", 'Tab label must NEVER show [object Object]');
    assert.ok(entityTabCheck.docTitle.includes("Sweet Child O' Mine"), 'document.title must track active score');
    assert.equal(entityTabCheck.lit, '草稿 <i>一</i>', 'Literal tags must not be stripped');

    // Verify Help modal opens cleanly with license notices and zero legacy v2.20 references
    await page.click('#help');
    await page.waitForTimeout(50);
    const helpText = await page.evaluate(() => document.getElementById('msg')?.textContent || '');
    assert.ok(helpText.length > 50 && /alphaTab/i.test(helpText), 'Help modal must display documentation & third-party license notices');
    assert.ok(!/\b2\.20\b/.test(helpText), 'Help modal must not contain outdated v2.20 references');
    await page.click('#ok');

    // 5b. Native Mid-Song Capo + Spider Capo + Relative/Absolute Fret Toggle + Fretboard Clamps
    const capoTest = await page.evaluate(() => {
      // Build a real Spider Capo + Mid-Song Capo score (bar 0: Spider [6,0,6,0,6,0] like Jinsan Kim; bar 1: Mid-Song Capo 4; bar 2: Capo Off)
      const p = blank();
      p.title = 'Spider & Mid-Song Capo Test';
      p.capos = [6, 0, 6, 0, 6, 0];
      p.capo = 0;
      p.bars = [bar(), bar(), bar()];
      // Bar 0: string 0 relative fret 4 (physical 10) + string 5 fret 10 (physical 10) + string 0 open (0)
      p.bars[0].cols[0] = { ...column('pick', 84), f: [4, null, null, null, null, 10], fx: { 0: { len: 960 }, 5: { len: 960 } } };
      p.bars[0].cols[960] = { ...column('pick', 80), f: [0, null, 12, null, null, null], fx: { 0: { len: 960 }, 2: { len: 960, pitch: p.tuning[2] + 6 + 12, touch: 12, harmonicType: 1 } } };
      // Bar 1: Mid-song switch to Full Capo 4
      p.bars[1].capo = 4;
      p.bars[1].cols[0] = { ...column('pick', 82), f: [0, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 960 } } };
      // Bar 2: Mid-song switch to Capo Off (0)
      p.bars[2].capo = 0;
      p.bars[2].cols[0] = { ...column('pick', 82), f: [0, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 960 } } };
      const validated = validate(p);
      scoreTabs.open(validated);
      // Verify audio performanceNotes midiOpen across all 3 bars
      const evs = performanceNotes(project, timing(project)).filter(e => e.s < 6);
      const b0s0 = evs.find(e => e.s === 0 && e.beat < 0.1);
      const b1s5 = evs.find(e => e.s === 5 && e.beat >= timing(project).bars[1].time - 0.01 && e.beat < timing(project).bars[2].time);
      const b2s5 = evs.find(e => e.s === 5 && e.beat >= timing(project).bars[2].time - 0.01);
      // Verify sliceProject inherits Bar 1 Capo 4
      const sliced = sliceProject(project, 1, 2);
      // Verify MIDI pitch accuracy across Spider + Mid-Song Capo
      const midiBytes = PracticeKit.encodeMidiBytes(project, timing(project));
      // Verify MusicXML emits Spider Capo direction & sounding pitch
      const xml = exportMusicXML(project);
      // Read Relative fret texts on bar 0
      const relFrets = [...document.querySelectorAll('#scoreViewport .scFretText')].map(el => el.textContent.trim());
      return {
        b0s0Open: b0s0?.midiOpen,
        b1s5Open: b1s5?.midiOpen,
        b2s5Open: b2s5?.midiOpen,
        slicedCapo: sliced.capo,
        midiOk: midiBytes.length > 60,
        xmlHasSpider: /Spider/i.test(xml) && /Capo 4/i.test(xml) && /Capo Off/i.test(xml),
        relFrets,
        capoBadges: document.querySelectorAll('#scoreViewport .scCapoBadge').length,
      };
    });
    console.log('CAPO TEST:', capoTest);
    assert.equal(capoTest.b0s0Open, 64 + 6, 'Bar 0 Spider-clamped string 1 midiOpen must be E4+6=70');
    assert.equal(capoTest.b1s5Open, 40 + 4, 'Bar 1 Mid-song Capo 4 string 6 midiOpen must be E2+4=44');
    assert.equal(capoTest.b2s5Open, 40, 'Bar 2 Mid-song Capo Off string 6 midiOpen must be E2=40');
    assert.equal(capoTest.slicedCapo, 4, 'sliceProject starting at bar 1 must inherit Capo 4');
    assert.equal(capoTest.midiOk, true);
    assert.equal(capoTest.xmlHasSpider, true, 'MusicXML must emit Spider Capo, Capo 4, and Capo Off directions');
    assert.ok(capoTest.capoBadges >= 2, 'ScoreCanvas must engrave mid-song capo badges on bar 2 and bar 3');
    assert.ok(capoTest.relFrets.includes('4') && capoTest.relFrets.includes('10'), 'Relative mode must show 4 and 10');

    // Toggle 1-click Absolute Fret mode + open Fretboard drawer to visually verify Spider Capo brass clamps
    await page.click('#viewMenu summary');
    await page.click('#absFretToggle');
    if (await page.evaluate(() => document.getElementById('bottomDrawer').hidden)) await page.click('#toggleBottomDrawer');
    await page.click('#bottomDrawer [data-drawer-head-tab="fretboard"]');
    await page.waitForTimeout(100);
    const absCheck = await page.evaluate(() => ({
      absMode: ScoreCanvas.getView().absoluteFrets,
      btnText: document.getElementById('absFretToggle')?.textContent?.trim(),
      absFrets: [...document.querySelectorAll('#scoreViewport .scFretText')].map(el => el.textContent.trim()),
    }));
    assert.equal(absCheck.absMode, true, '#absFretToggle must activate absoluteFrets');
    assert.equal(absCheck.btnText, '品位：绝对');
    assert.ok(absCheck.absFrets.filter(t => t === '10').length >= 2, 'Absolute mode must display string 1 fret 4 as 10 aligned with string 6 fret 10');
    assert.ok(absCheck.absFrets.includes('18'), 'Absolute mode must display 12th-fret harmonic on Capo 6 as 18');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '10_spider_capo_score_fretboard.png') });

    // Open Mid-Song Capo modal & screenshot it
    await page.click('#scoreMenu summary');
    await page.click('#openBarCapo');
    await page.waitForTimeout(80);
    assert.ok(await page.evaluate(() => !!document.querySelector('.gtp-modal-backdrop, .gtp-capo-grid, #gtpCapoKeepPitch')), 'Mid-Song Capo modal must open');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '11_mid_capo_modal.png') });
    await page.keyboard.press('Escape');
    await page.click('#viewMenu summary');
    await page.click('#absFretToggle'); // restore Relative mode
    await page.click('#bottomDrawerClose'); // close fretboard drawer
    // Close temporary Spider Capo test tab cleanly
    await page.evaluate(() => { dirty = false; scoreTabs.sync(); document.querySelector('#scoreTabs .scoreTab.current .scoreClose')?.click(); });

    // 5c. Free-Scroll & Playback Re-Follow (replaces legacy #finder menu)
    assert.equal(await page.$('#finder'), null, 'Legacy #finder menu must be removed');
    assert.equal(await page.getAttribute('#followPlayBtn', 'aria-pressed'), 'true', 'Auto-Follow must default to ON');
    await page.click('#viewMenu summary');
    await page.click('#followPlayBtn');
    assert.equal(await page.getAttribute('#followPlayBtn', 'aria-pressed'), 'false', 'Clicking #followPlayBtn toggles Free Scroll');
    await page.click('#viewMenu summary');
    await page.click('#followPlayBtn');
    assert.equal(await page.getAttribute('#followPlayBtn', 'aria-pressed'), 'true', 'Clicking again restores Auto-Follow');
    const followCheck = await page.evaluate(() => {
      // Simulate playback at bar 0 then user scrolling down manually
      const vp = document.getElementById('scoreViewport');
      ScoreCanvas.followPlayback(0, 0, true);
      const before = ScoreCanvas.getFollowState();
      vp.scrollTop = Math.min(260, Math.max(40, vp.scrollHeight - vp.clientHeight));
      vp.dispatchEvent(new WheelEvent('wheel', { deltaY: 160, bubbles: true, cancelable: true }));
      const afterWheel = ScoreCanvas.getFollowState();
      const heldTop = vp.scrollTop;
      // Playhead moves to bar 4 — must NOT yank user scrollTop while detached!
      ScoreCanvas.followPlayback(Math.min(4, project.bars.length - 1), 0, false);
      const stillTop = vp.scrollTop;
      const pillVisible = !document.getElementById('reFollowPill').hidden;
      const btnText = document.getElementById('followPlayBtn').textContent.trim();
      return { before, afterWheel, heldTop, stillTop, pillVisible, btnText };
    });
    console.log('FOLLOW CHECK:', followCheck);
    assert.equal(followCheck.before.active, true);
    assert.equal(followCheck.afterWheel.detached, true, 'Manual wheel during playback must detach into Free Scroll');
    assert.equal(followCheck.stillTop, followCheck.heldTop, 'followPlayback must NOT fight user scroll while detached');
    assert.equal(followCheck.pillVisible, true, 'Floating #reFollowPill must appear when detached during playback');
    assert.equal(followCheck.btnText, '回到播放位');
    await page.click('#reFollowPill');
    const refollowed = await page.evaluate(() => {
      const s = ScoreCanvas.getFollowState();
      const pillHidden = document.getElementById('reFollowPill').hidden;
      ScoreCanvas.clearPlayhead();
      return { s, pillHidden };
    });
    assert.equal(refollowed.s.active, true, 'Clicking #reFollowPill must re-engage Auto-Follow');
    assert.equal(refollowed.s.detached, false);
    assert.equal(refollowed.pillHidden, true, '#reFollowPill must hide once re-centered');

    // 5c2. Notation Style Toggle: Standard GP <-> Japanese Fingerstyle (1-click on toolbar + synced in View menu)
    assert.equal(await page.getAttribute('#notationStyleToggle', 'aria-pressed'), 'false', 'Default notationStyle should be standard');
    await page.click('#notationStyleToggle');
    await page.waitForTimeout(60);
    const fsView = await page.evaluate(() => ({
      style: ScoreCanvas.getView().notationStyle,
      btnText: document.getElementById('notationStyleToggle').textContent.trim(),
      menuPressed: document.getElementById('menuNotationStyle')?.getAttribute('aria-pressed'),
      hasTuningEq: document.getElementById('scoreViewport').textContent.includes('Tuning =')
    }));
    console.log('NOTATION STYLE FS:', fsView);
    assert.equal(fsView.style, 'fingerstyle');
    assert.equal(fsView.btnText, '指弹记号');
    assert.equal(fsView.menuPressed, 'true', 'View menu mirror #menuNotationStyle must stay synced');
    assert.equal(fsView.hasTuningEq, true, 'Fingerstyle header should render Tuning = notation');
    await page.click('#notationStyleToggle');
    assert.equal(await page.evaluate(() => ScoreCanvas.getView().notationStyle), 'standard');

    // 5c3. WPS 2-Page Spread layout cycle (page -> spread -> flow -> page) + Option C Silent Library Save
    // First audit ALL 5 dropdown menus for uniform width, zero stray colored/gold fills, aligned text gutter, and visibility
    await page.mouse.move(1, 1);
    const menuAudit = await page.evaluate(() => {
      document.activeElement?.blur?.();
      const flaws = [];
      for (const id of ['fileMenu', 'editMenu', 'scoreMenu', 'viewMenu', 'toolsMenu']) {
        const det = document.getElementById(id);
        const btns = [...det.querySelectorAll(':scope > div > button')];
        // Disable transitions & cancel any frozen ::details-content hover animations before inspecting bg
        for (const btn of btns) btn.style.transition = 'none';
        det.open = true;
        for (const btn of btns) {
          if (btn.getAnimations) for (const anim of btn.getAnimations()) anim.cancel();
        }
        const panelW = det.querySelector(':scope > div').getBoundingClientRect().width;
        for (const btn of btns) {
          const cs = getComputedStyle(btn);
          const r = btn.getBoundingClientRect();
          if (cs.display === 'none') flaws.push(`${id}#${btn.id}:hidden`);
          if (r.width < panelW - 16) flaws.push(`${id}#${btn.id}:narrow(${Math.round(r.width)}/${Math.round(panelW)})`);
          if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)') flaws.push(`${id}#${btn.id}:bg(${cs.backgroundColor})`);
          if (Math.abs(r.height - 28) > 2) flaws.push(`${id}#${btn.id}:h(${Math.round(r.height)})`);
          btn.style.transition = '';
        }
        det.open = false;
      }
      return flaws;
    });
    assert.deepEqual(menuAudit, [], 'Dropdown menu CSS anomalies: ' + menuAudit.join(', '));

    await page.click('#layoutToggle');
    assert.equal(await page.evaluate(() => ScoreCanvas.getView().layout), 'spread', '2nd layout mode must be 2-page spread');
    assert.ok(await page.locator('#scoreViewport .scoreSpread').count() === 1, 'Spread layout must mount .scoreSpread grid');
    assert.equal(await page.textContent('#layoutToggle'), '双页');
    await page.click('#layoutToggle');
    assert.equal(await page.evaluate(() => ScoreCanvas.getView().layout), 'flow');
    await page.click('#layoutToggle');
    assert.equal(await page.evaluate(() => ScoreCanvas.getView().layout), 'page');

    // Option C: clicking #save persists silently to Library (NO download popup) & clears dirty
    let unexpectedDl = false;
    const onUnexpectedDl = () => { unexpectedDl = true; };
    page.on('download', onUnexpectedDl);
    await page.evaluate(() => { dirty = true; showSaveState(); });
    await page.click('#fileMenu summary');
    await page.click('#save');
    await page.waitForTimeout(180);
    page.off('download', onUnexpectedDl);
    assert.equal(unexpectedDl, false, '#save must save silently into Library without triggering a download popup');
    assert.equal(await page.evaluate(() => dirty), false, '#save must clear dirty flag');
    const libCount = await page.evaluate(async () => (await PracticeKit.recent.list()).length);
    assert.ok(libCount >= 1, 'Saved score must appear in Library');

    // 5d. Automated Multi-Viewport DOM Geometry Gate (0 overlaps, 0 clipping, 0 overflow across Dark+Light, zh+en!)
    const checkGeom = async (gw, gh, label) => {
      await page.setViewportSize({ width: gw, height: gh });
      await page.waitForTimeout(70);
      const res = await page.evaluate(() => {
        const vis = el => {
          if (!el || el.hidden) return false;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          const r = el.getBoundingClientRect();
          return r.width > 1 && r.height > 1;
        };
        const issues = [];
        if (document.documentElement.scrollWidth > window.innerWidth) {
          issues.push('OVX:' + (document.documentElement.scrollWidth - window.innerWidth));
        }
        for (const sel of ['header nav', '.control', '#scoreBar', '#statusBar', '.drawerHeader']) {
          const box = document.querySelector(sel);
          if (!vis(box)) continue;
          const br = box.getBoundingClientRect();
          const kids = [...box.children].filter(el => vis(el) && !el.classList.contains('spacer') && !el.classList.contains('line'));
          for (let i = 0; i < kids.length; i++) {
            const a = kids[i], ra = a.getBoundingClientRect();
            if (ra.right > br.right + 1.5) issues.push('CLIP:' + sel + ':' + (a.id || a.className));
            for (let j = i + 1; j < kids.length; j++) {
              const b = kids[j], rb = b.getBoundingClientRect();
              const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
              const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
              if (ox > 0.5 && oy > 2) issues.push('OVERLAP:' + sel + ':' + (a.id || a.className) + '+' + (b.id || b.className) + '=' + ox.toFixed(1));
            }
          }
        }
        document.querySelectorAll('#gtpPalette .gtp-pal-btn .lbl').forEach(el => {
          if (vis(el) && el.scrollWidth > el.clientWidth + 1.5) issues.push('TRUNC:' + el.textContent.trim());
        });
        const vpRatio = (document.getElementById('scoreViewport')?.getBoundingClientRect().height || 0) / window.innerHeight;
        return { issues, vpRatio };
      });
      assert.deepEqual(res.issues, [], `Geometry flaws at ${gw}x${gh} (${label}): ${res.issues.join(', ')}`);
      if (gw === 1440 || gw === 1360) {
        assert.ok(res.vpRatio >= 0.72, `Canvas height at ${gw}x${gh} (${label}) must be >= 72% (got ${(res.vpRatio * 100).toFixed(1)}%)`);
      }
    };
    for (const [gw, gh] of [[1440, 900], [1360, 840], [1280, 720], [1024, 768]]) {
      await checkGeom(gw, gh, 'dark-zh');
      if (gw === 1024 && SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '12_1024x768_clean.png') });
    }
    // Check Light + English at 1440x900 & 1024x768 as well
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // dark -> light
    await page.click('#viewMenu summary');
    await page.click('#langBtn'); // zh -> en
    await checkGeom(1440, 900, 'light-en');
    await checkGeom(1024, 768, 'light-en');
    // Restore Dark + Chinese at 1360x840
    await page.click('#viewMenu summary');
    await page.click('#langBtn');
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // light -> system
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // system -> dark
    await page.setViewportSize({ width: 1360, height: 840 });

    // Audio Sync Dock (inside Bottom Drawer)
    await page.click('#toolsMenu summary');
    await page.click('#toggleAudioSync');
    await page.waitForTimeout(60);
    assert.equal(await page.isVisible('#audioSyncDock'), true);
    await page.click('#toolsMenu summary');
    await page.click('#toggleAudioSync');
    assert.equal(await page.isVisible('#audioSyncDock'), false);

    // Guitar Tuner Modal
    await page.click('#toolsMenu summary');
    await page.click('#openTuner');
    await page.waitForTimeout(80);
    const tunerOpen = await page.evaluate(() => !!document.querySelector('#stTunerBackdrop, .st-backdrop .st-modal'));
    assert.ok(tunerOpen, 'Tuner modal must open');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
    assert.equal(await page.evaluate(() => !!document.querySelector('#stTunerBackdrop')), false, 'Escape must close tuner');

    // 6. Interop Round-Trip: MusicXML 4.0 via alphaTab + Standard Multi-Track MIDI
    const interop = await page.evaluate(() => {
      const xml = exportMusicXML(project);
      const parsed = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml), new alphaTab.Settings());
      const midiBytes = PracticeKit.encodeMidiBytes(project, tm);
      const hdr = String.fromCharCode(midiBytes[0], midiBytes[1], midiBytes[2], midiBytes[3]);
      return {
        xmlLen: xml.length,
        xmlTracks: parsed.tracks.length,
        xmlTitle: parsed.title,
        midiHdr: hdr,
        midiLen: midiBytes.length,
      };
    });
    console.log('INTEROP:', interop);
    assert.ok(interop.xmlLen > 1000 && interop.xmlTracks === 4, 'MusicXML must round-trip all 4 tracks through alphaTab');
    assert.equal(interop.midiHdr, 'MThd', 'MIDI must start with valid MThd header');
    assert.ok(interop.midiLen > 100);

    // 7. Showcase in Light UI theme + clean single-engine UI gate (Option B)
    assert.equal(await page.$('#firstString'), null, 'Header must not expose internal #firstString engine selector');
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // dark -> light
    await page.click('#showcaseBtn');
    await page.waitForSelector('body.showcasing #showcaseView:not([hidden])');
    assert.equal(await page.$('#scEngine'), null, 'Showcase must not expose internal #scEngine selector');
    assert.equal(await page.locator('#showcaseView .scBtnAB').count(), 0, 'Showcase must not expose 2.28/2.27 A/B compare buttons');
    assert.equal(await page.locator('#scGrid .scCard').count(), 49);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '06_showcase_light.png') });
    await page.click('#scBack');
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // light -> system
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // system -> dark

    // 7.5. Native .gp Export + Downgrade Modal, Bar Diagnostics + Red Highlight + F8 Jump, Mid-Bar Capo Fretboard Sync, and Print Margin/Pagination
    const newFeaturesRes = await page.evaluate(() => {
      // A. Native .gp export + downgrade inspector
      const p = window.__gtpHost.getProject();
      const origBars = JSON.parse(JSON.stringify(p.bars));
      const origCapo = p.capo;
      const origCapos = p.capos ? [...p.capos] : undefined;

      // Test GP export round-trip on multi-track exampleDuo()
      const duo = typeof exampleDuo === 'function' ? exampleDuo() : p;
      const gpRes = window.exportGP(duo);
      const isZip = gpRes.bytes.length > 500 && gpRes.bytes[0] === 0x50 && gpRes.bytes[1] === 0x4b;
      const reloaded = alphaTab.importer.ScoreLoader.loadScoreFromBytes(gpRes.bytes, new alphaTab.Settings());
      const rt = fromGPProject(reloaded, { name: 'RT' });

      // Test downgrade warnings with spider capo + mid-song capo + AM + body hits
      const warnProj = blank();
      warnProj.capos = [0, 0, 2, 2, 2, 0];
      warnProj.bars.push(bar(4, 4));
      warnProj.bars[1].capo = 4;
      warnProj.bars[0].cols[0] = { ...column('down', 90), am: true, f: [0, 0, 2, 2, 0, 0] };
      warnProj.bars[0].hits = [[0, 82, 'pm', 2, 0]];
      const warnReport = window.inspectGpExportWarnings(warnProj);
      const warnCodes = warnReport.items.map(it => it.code);

      // B. Print CSS @page margin: 0 + auto-paginated beforeprint/afterprint
      let pageMarginVal = '';
      for (const sheet of document.styleSheets) {
        try {
          for (const rule of sheet.cssRules) {
            if (rule.type === CSSRule.PAGE_RULE && rule.style.margin) {
              pageMarginVal = rule.style.margin.trim();
            }
          }
        } catch (_) {}
      }
      ScoreCanvas.setView({ layout: 'flow' });
      const beforePrintLayout = ScoreCanvas.getView().layout;
      window.dispatchEvent(new Event('beforeprint'));
      const duringPrintLayout = ScoreCanvas.getView().layout;
      const duringPrintPages = document.querySelectorAll('#scoreViewport .scorePage').length;
      window.dispatchEvent(new Event('afterprint'));
      const afterPrintLayout = ScoreCanvas.getView().layout;
      ScoreCanvas.setView({ layout: 'page' });

      // C. Problem bar red highlight + F8 jump
      const diagProj = blank();
      diagProj.bars = [bar(4, 4), bar(4, 4), bar(4, 4)];
      // Bar 1 complete (4 quarter notes), Bar 2 partial (1 quarter note -> missing 3 beats!), Bar 3 partial (missing 2 beats!)
      for (let q = 0; q < 4; q++) {
        diagProj.bars[0].cols[q * 960] = { ...column('pick', 80), f: [0, null, null, null, null, null] };
        writeBeat(diagProj.bars[0], q * 960, 960);
      }
      diagProj.bars[1].cols[0] = { ...column('pick', 80), f: [0, null, null, null, null, null] };
      writeBeat(diagProj.bars[1], 0, 960);
      for (let q = 0; q < 2; q++) {
        diagProj.bars[2].cols[q * 960] = { ...column('pick', 80), f: [2, null, null, null, null, null] };
        writeBeat(diagProj.bars[2], q * 960, 960);
      }
      window.__gtpHost.openProject(diagProj);
      const issueRectsCount = document.querySelectorAll('#scoreViewport .scBarIssueGroup').length;
      const barCheckBefore = document.getElementById('barCheck')?.textContent || '';
      const nextProbVisible = !document.getElementById('nextProblem')?.hidden;
      window.locateProblem(1);
      const jumpedBar1 = window.__gtpHost.getPos().i;
      window.locateProblem(1);
      const jumpedBar2 = window.__gtpHost.getPos().i;

      // D. Mid-bar capo fretboard sync (Capo 2 @ tick 0 -> Capo 4 @ tick 1440, relative fret 2 lights physical fret 6!)
      const capoProj = blank();
      capoProj.capo = 2;
      capoProj.bars = [bar(4, 4), bar(4, 4)];
      capoProj.bars[0].cols[0] = { ...column('pick', 80), f: [2, null, null, null, null, null] };
      capoProj.bars[0].cols[1440] = { ...column('pick', 80), f: [2, null, null, null, null, null] };
      capoProj.bars[0].capoChanges = [[1440, 4]];
      writeBeat(capoProj.bars[0], 0, 1440);
      writeBeat(capoProj.bars[0], 1440, 2400);
      window.__gtpHost.openProject(capoProj);
      window.GenmuLayout.openDrawer('fretboard', { forceOpen: true });
      window.__gtpHost.selectCell(0, 0, 0);
      if (typeof paintNeck === 'function') paintNeck();
      const tuningAt0 = document.getElementById('tuning')?.textContent || '';
      const litAt0 = [...document.querySelectorAll('#neck button.lit')].map(el => el.id);
      const behindAt0 = document.querySelectorAll('#neck button.behindCapo').length;

      window.__gtpHost.selectCell(0, 1440, 0);
      const tuningAt1440 = document.getElementById('tuning')?.textContent || '';
      const litAt1440 = [...document.querySelectorAll('#neck button.lit')].map(el => el.id);
      const behindAt1440 = document.querySelectorAll('#neck button.behindCapo').length;
      window.GenmuLayout.closeDrawer();

      // Restore clean demo project
      window.__gtpHost.openProject(example());
      return {
        isZip,
        rtTracks: rt.tracks.length,
        rtCapo1: rt.tracks[1]?.capo,
        warnHasDowngrades: warnReport.hasDowngrades,
        warnCodes,
        pageMarginVal,
        beforePrintLayout,
        duringPrintLayout,
        duringPrintPages,
        afterPrintLayout,
        issueRectsCount,
        barCheckBefore,
        nextProbVisible,
        jumpedBar1,
        jumpedBar2,
        tuningAt0,
        litAt0,
        behindAt0,
        tuningAt1440,
        litAt1440,
        behindAt1440,
      };
    });
    console.log('NEW FEATURES CHECK:', JSON.stringify(newFeaturesRes));
    assert.equal(newFeaturesRes.isZip, true, 'exportGP must emit valid PK-ZIP .gp bytes');
    assert.equal(newFeaturesRes.rtTracks, 3, 'Duo GP round-trip must preserve all 3 tracks');
    assert.equal(newFeaturesRes.rtCapo1, 5, 'Duo GP round-trip must preserve track 2 Capo 5');
    assert.equal(newFeaturesRes.warnHasDowngrades, true, 'Downgrade inspector must flag lossy features');
    for (const code of ['SPIDER_OR_MULTI_CAPO', 'MID_SONG_CAPO', 'BODY_PERCUSSION_5X5', 'FINGERSTYLE_COMPOUND_FX']) {
      assert.ok(newFeaturesRes.warnCodes.includes(code), 'Expected downgrade warning code: ' + code);
    }
    assert.equal(newFeaturesRes.pageMarginVal, '0px', '@page margin must be 0 to suppress tauri.localhost print headers');
    assert.equal(newFeaturesRes.beforePrintLayout, 'flow', 'Pre-print layout should be flow');
    assert.equal(newFeaturesRes.duringPrintLayout, 'page', 'beforeprint must switch to paginated A4 page layout');
    assert.ok(newFeaturesRes.duringPrintPages >= 1, 'beforeprint must render at least 1 .scorePage');
    assert.equal(newFeaturesRes.afterPrintLayout, 'flow', 'afterprint must restore flow layout');
    assert.ok(newFeaturesRes.issueRectsCount >= 2, 'Missing bars must render red .scBarIssueGroup highlights');
    assert.equal(newFeaturesRes.nextProbVisible, true, 'Problem bar nav arrows must appear when score has issues');
    assert.equal(newFeaturesRes.jumpedBar1, 1, 'First locateProblem must jump to Bar 2 (idx 1)');
    assert.equal(newFeaturesRes.jumpedBar2, 2, 'Second locateProblem must jump to Bar 3 (idx 2)');
    assert.ok(/Capo 2/.test(newFeaturesRes.tuningAt0), 'Fretboard header at tick 0 must show Capo 2');
    assert.deepEqual(newFeaturesRes.litAt0, ['f0_4'], 'Relative fret 2 under Capo 2 must light physical fret 4 (f0_4)');
    assert.equal(newFeaturesRes.behindAt0, 12, 'Capo 2 must mark 6 strings x 2 frets = 12 buttons as .behindCapo');
    assert.ok(/Capo 4/.test(newFeaturesRes.tuningAt1440), 'Fretboard header at tick 1440 must switch to Capo 4');
    assert.deepEqual(newFeaturesRes.litAt1440, ['f0_6'], 'Relative fret 2 under Capo 4 must light physical fret 6 (f0_6)');
    assert.equal(newFeaturesRes.behindAt1440, 24, 'Capo 4 must mark 6 strings x 4 frets = 24 buttons as .behindCapo');

    // Verify File -> Export Guitar Pro (.gp) opens the downgrade warning modal cleanly
    await page.click('#fileMenu summary');
    await page.click('#exportGp');
    await page.waitForTimeout(120);
    const gpModalOpen = await page.evaluate(() => ({
      open: !!document.getElementById('popup')?.open,
      heading: document.getElementById('heading')?.textContent || '',
      hasWarnItem: !!document.querySelector('#msg .gpWarnItem')
    }));
    assert.equal(gpModalOpen.open, true, '#exportGp must open downgrade warning dialog');
    assert.equal(gpModalOpen.hasWarnItem, true, 'GP export dialog must display warning/compatibility items');
    await page.click('#cancel');
    await page.waitForTimeout(80);

    // 7b. OTA Update Dialog & Mocked Desktop Updater Flow (Installed OTA, Portable Fallback, Skip, XSS Escape, EN i18n)
    const otaCheck = await page.evaluate(async () => {
      let installCalls = 0;
      let progressListener = null;
      const origTauri = window.__TAURI__;
      try {
        // Mock Tauri v2 desktop OTA backend
        window.__TAURI__ = {
          core: {
            async invoke(cmd, args) {
              if (cmd === 'get_updater_info') {
                return {
                  version: '0.2.1',
                  platform: 'windows',
                  arch: 'x86_64',
                  installKind: 'nsis',
                  canAutoUpdate: true,
                  defaultEndpoint: 'https://github.com/g1331/Genmu/releases/latest/download/latest.json',
                  releasePageUrl: 'https://github.com/g1331/Genmu/releases',
                };
              }
              if (cmd === 'check_for_update') {
                return {
                  status: 'available',
                  currentVersion: '0.2.1',
                  version: '9.9.9',
                  date: '2026-12-31T00:00:00Z',
                  notes: 'Release notes <img src=x onerror="window.__otaXss=1"> fixed!',
                  installKind: 'nsis',
                  canAutoUpdate: true,
                  releaseUrl: 'https://github.com/g1331/Genmu/releases/tag/v9.9.9',
                  endpointUsed: args?.customEndpoint || 'https://github.com/g1331/Genmu/releases/latest/download/latest.json',
                };
              }
              if (cmd === 'download_and_install_update') {
                installCalls++;
                if (progressListener) {
                  progressListener({ payload: { stage: 'downloading', downloaded: 12 * 1024 * 1024, total: 24 * 1024 * 1024, percent: 50 } });
                }
                return null;
              }
              return null;
            },
          },
          event: {
            async listen(ev, cb) {
              if (ev === 'genmu://update-progress') progressListener = cb;
              return () => { progressListener = null; };
            },
          },
        };

        window.GenmuUpdater.openDialog({ autoCheck: true });
        await new Promise(r => setTimeout(r, 80));
        const dlg = document.getElementById('genmuUpdateDialog');
        const hasDialog = !!dlg?.open;
        const dlgRect = dlg ? dlg.getBoundingClientRect() : null;
        const badgeRect = dlg?.querySelector('.updBadge')?.getBoundingClientRect() || null;
        const primaryRect = dlg?.querySelector('#updInstallBtn, #updRecheckBtn')?.getBoundingClientRect() || null;
        const noHorizontalOverflow = !!dlg && dlg.scrollWidth <= dlg.clientWidth + 1;
        const centeredHoriz = !!dlgRect && Math.abs((dlgRect.left + dlgRect.width / 2) - window.innerWidth / 2) < 16;
        const centeredVert = !!dlgRect && Math.abs((dlgRect.top + dlgRect.height / 2) - window.innerHeight / 2) < 40;
        const controlsInside = !!dlgRect && !!badgeRect && !!primaryRect
          && badgeRect.right <= dlgRect.right + 1
          && primaryRect.right <= dlgRect.right + 1;
        const verText = dlg?.querySelector('.updVerRow')?.textContent?.trim() || '';
        const hasInstallBtn = !!dlg?.querySelector('#updInstallBtn');
        const pillVisible = !document.getElementById('updateAvailableBtn')?.hidden;
        const pillText = document.getElementById('updateAvailableBtn')?.textContent?.trim() || '';
        const notesEscaped = !window.__otaXss && (dlg?.querySelector('.updNotes')?.textContent || '').includes('<img');

        // Trigger install (with dirty=false so no confirm popup) and verify progress wiring
        const prevDirty = dirty;
        dirty = false;
        dlg?.querySelector('#updInstallBtn')?.click();
        await new Promise(r => setTimeout(r, 60));
        dirty = prevDirty;

        // Skip version hides status pill
        dlg?.querySelector('#updSkipBtn')?.click();
        await new Promise(r => setTimeout(r, 30));
        const pillAfterSkip = !document.getElementById('updateAvailableBtn')?.hidden;
        try { localStorage.removeItem('genmu_skip_update_ver_v1'); } catch (_) {}

        return { hasDialog, noHorizontalOverflow, centeredHoriz, centeredVert, controlsInside, verText, hasInstallBtn, pillVisible, pillText, notesEscaped, installCalls, pillAfterSkip };
      } finally {
        if (origTauri === undefined) delete window.__TAURI__;
        else window.__TAURI__ = origTauri;
        document.getElementById('genmuUpdateDialog')?.close?.();
      }
    });
    console.log('OTA CHECK:', JSON.stringify(otaCheck));
    assert.equal(otaCheck.hasDialog, true, 'OTA Update dialog must open cleanly');
    assert.equal(otaCheck.noHorizontalOverflow, true, 'OTA Update dialog must not overflow horizontally');
    assert.equal(otaCheck.centeredHoriz, true, 'OTA Update dialog must be horizontally centered');
    assert.equal(otaCheck.centeredVert, true, 'OTA Update dialog must be vertically centered');
    assert.equal(otaCheck.controlsInside, true, 'OTA Update dialog badge and primary button must fit cleanly inside dialog bounds');
    assert.ok(otaCheck.verText.includes('0.2.1') && otaCheck.verText.includes('9.9.9'), 'OTA dialog must display version transition');
    assert.equal(otaCheck.hasInstallBtn, true, 'Installed build must display Download & Install primary button');
    assert.equal(otaCheck.pillVisible, true, 'Status bar update pill must appear when newer version is found');
    assert.equal(otaCheck.notesEscaped, true, 'Release notes must be strictly HTML-escaped (0 XSS)');
    assert.equal(otaCheck.installCalls, 1, 'Clicking Download & Install must invoke Rust download_and_install_update');
    assert.equal(otaCheck.pillAfterSkip, false, 'Clicking Skip This Version must hide the status bar pill');

    // 7b2. Dual-Channel Stable / Nightly Switcher UI (ZH/EN copy, persistence, cross-channel return, Nightly badge, overflow @ 1440px & 390px)
    const runChannelUiAudit = async () => page.evaluate(async () => {
      const origTauri = window.__TAURI__;
      const origLang = window.GenmuI18n?.getLang?.() || 'zh';
      const checkCalls = [];
      let mockMode = 'stable_build';
      try {
        try {
          localStorage.removeItem('genmu_updater_channel_v1');
          localStorage.removeItem('genmu_updater_mirror_v1');
          localStorage.removeItem('genmu_skip_update_ver_v1');
        } catch (_) {}

        window.__TAURI__ = {
          core: {
            async invoke(cmd, args) {
              if (cmd === 'get_updater_info') {
                if (mockMode === 'nightly_build') {
                  return {
                    version: '0.2.5-nightly.20270102.1',
                    currentChannel: 'nightly',
                    platform: 'windows',
                    arch: 'x86_64',
                    installKind: 'nsis',
                    canAutoUpdate: true,
                    defaultEndpoint: 'https://github.com/g1331/Genmu/releases/latest/download/latest.json',
                    nightlyEndpoint: 'https://github.com/g1331/Genmu/releases/download/nightly/latest.json',
                    releasePageUrl: 'https://github.com/g1331/Genmu/releases',
                  };
                }
                return {
                  version: '0.2.4',
                  currentChannel: 'stable',
                  platform: 'windows',
                  arch: 'x86_64',
                  installKind: 'nsis',
                  canAutoUpdate: true,
                  defaultEndpoint: 'https://github.com/g1331/Genmu/releases/latest/download/latest.json',
                  nightlyEndpoint: 'https://github.com/g1331/Genmu/releases/download/nightly/latest.json',
                  releasePageUrl: 'https://github.com/g1331/Genmu/releases',
                };
              }
              if (cmd === 'check_for_update') {
                checkCalls.push({ channel: args?.channel || null, customEndpoint: args?.customEndpoint || null });
                const ch = args?.channel || (mockMode === 'nightly_build' ? 'nightly' : 'stable');
                if (mockMode === 'stable_build' && ch === 'stable') {
                  return {
                    status: 'up_to_date',
                    currentVersion: '0.2.4',
                    channel: 'stable',
                    isChannelSwitch: false,
                    version: null,
                    date: null,
                    notes: null,
                    installKind: 'nsis',
                    canAutoUpdate: true,
                    releaseUrl: 'https://github.com/g1331/Genmu/releases',
                    endpointUsed: args?.customEndpoint || 'https://github.com/g1331/Genmu/releases/latest/download/latest.json',
                  };
                }
                if (mockMode === 'stable_build' && ch === 'nightly') {
                  return {
                    status: 'available',
                    currentVersion: '0.2.4',
                    channel: 'nightly',
                    isChannelSwitch: true,
                    version: '0.2.5-nightly.20270102.1',
                    date: '2027-01-02T18:00:00Z',
                    notes: 'Nightly build notes',
                    installKind: 'nsis',
                    canAutoUpdate: true,
                    releaseUrl: 'https://github.com/g1331/Genmu/releases/tag/v0.2.5-nightly.20270102.1',
                    endpointUsed: args?.customEndpoint || 'https://github.com/g1331/Genmu/releases/download/nightly/latest.json',
                  };
                }
                if (mockMode === 'nightly_build' && ch === 'nightly') {
                  return {
                    status: 'up_to_date',
                    currentVersion: '0.2.5-nightly.20270102.1',
                    channel: 'nightly',
                    isChannelSwitch: false,
                    version: null,
                    date: null,
                    notes: null,
                    installKind: 'nsis',
                    canAutoUpdate: true,
                    releaseUrl: 'https://github.com/g1331/Genmu/releases/tag/v0.2.5-nightly.20270102.1',
                    endpointUsed: args?.customEndpoint || 'https://github.com/g1331/Genmu/releases/download/nightly/latest.json',
                  };
                }
                return {
                  status: 'available',
                  currentVersion: '0.2.5-nightly.20270102.1',
                  channel: 'stable',
                  isChannelSwitch: true,
                  version: '0.2.4',
                  date: '2027-01-01T00:00:00Z',
                  notes: 'Stable release',
                  installKind: 'nsis',
                  canAutoUpdate: true,
                  releaseUrl: 'https://github.com/g1331/Genmu/releases/tag/v0.2.4',
                  endpointUsed: args?.customEndpoint || 'https://github.com/g1331/Genmu/releases/latest/download/latest.json',
                };
              }
              return null;
            },
          },
        };

        // Case A: Stable build in ZH -> switch to Nightly -> check EN copy & persistence
        window.GenmuI18n?.setLang?.('zh');
        window.GenmuUpdater.openDialog({ autoCheck: true });
        await new Promise(r => setTimeout(r, 80));
        const dlg1 = document.getElementById('genmuUpdateDialog');
        const zhSegLabels = [...dlg1.querySelectorAll('.updSegBtn')].map(b => b.textContent.trim());
        const stableDefaultActive = dlg1.querySelector('[data-upd-channel="stable"]')?.getAttribute('aria-checked');
        const stableHasNightlyBadge = !!dlg1.querySelector('.updNightlyBadge');
        const stableOv = dlg1.scrollWidth <= dlg1.clientWidth + 1;

        // Click Nightly channel button
        dlg1.querySelector('[data-upd-channel="nightly"]')?.click();
        await new Promise(r => setTimeout(r, 80));
        const savedAfterNightly = localStorage.getItem('genmu_updater_channel_v1');
        const zhSwitchTitle = dlg1.querySelector('.updStatusTitle strong')?.textContent?.trim() || '';
        const zhSwitchBtn = dlg1.querySelector('#updInstallBtn')?.textContent?.trim() || '';
        const nightlySwitchOv = dlg1.scrollWidth <= dlg1.clientWidth + 1;
        dlg1.close();

        // Re-open in English to verify EN labels & persisted channel
        window.GenmuI18n?.setLang?.('en');
        window.GenmuUpdater.openDialog({ autoCheck: true });
        await new Promise(r => setTimeout(r, 80));
        const dlg2 = document.getElementById('genmuUpdateDialog');
        const enSegLabels = [...dlg2.querySelectorAll('.updSegBtn')].map(b => b.textContent.trim());
        const persistedNightlyActive = dlg2.querySelector('[data-upd-channel="nightly"]')?.getAttribute('aria-checked');
        const enSwitchToNightlyTitle = dlg2.querySelector('.updStatusTitle strong')?.textContent?.trim() || '';
        const enSwitchBtn = dlg2.querySelector('#updInstallBtn')?.textContent?.trim() || '';
        dlg2.close();

        // Case B: Running Nightly build with empty localStorage -> defaults to Nightly, shows Nightly badge, switches back to Stable
        mockMode = 'nightly_build';
        localStorage.removeItem('genmu_updater_channel_v1');
        window.GenmuUpdater.openDialog({ autoCheck: true });
        await new Promise(r => setTimeout(r, 80));
        const dlg3 = document.getElementById('genmuUpdateDialog');
        const nightlyDefaultActive = dlg3.querySelector('[data-upd-channel="nightly"]')?.getAttribute('aria-checked');
        const nightlyBadgeText = dlg3.querySelector('.updNightlyBadge')?.textContent?.trim() || '';
        dlg3.querySelector('[data-upd-channel="stable"]')?.click();
        await new Promise(r => setTimeout(r, 80));
        const enSwitchToStableTitle = dlg3.querySelector('.updStatusTitle strong')?.textContent?.trim() || '';
        const enReturnBtn = dlg3.querySelector('#updInstallBtn')?.textContent?.trim() || '';
        const savedAfterStable = localStorage.getItem('genmu_updater_channel_v1');
        const returnOv = dlg3.scrollWidth <= dlg3.clientWidth + 1;
        dlg3.close();

        return {
          zhSegLabels,
          enSegLabels,
          stableDefaultActive,
          stableHasNightlyBadge,
          stableOv,
          savedAfterNightly,
          zhSwitchTitle,
          zhSwitchBtn,
          nightlySwitchOv,
          persistedNightlyActive,
          enSwitchToNightlyTitle,
          enSwitchBtn,
          nightlyDefaultActive,
          nightlyBadgeText,
          enSwitchToStableTitle,
          enReturnBtn,
          savedAfterStable,
          returnOv,
          checkCalls,
        };
      } finally {
        try {
          localStorage.removeItem('genmu_updater_channel_v1');
          localStorage.removeItem('genmu_updater_mirror_v1');
          localStorage.removeItem('genmu_skip_update_ver_v1');
        } catch (_) {}
        window.GenmuI18n?.setLang?.(origLang);
        if (origTauri === undefined) delete window.__TAURI__;
        else window.__TAURI__ = origTauri;
        document.getElementById('genmuUpdateDialog')?.close?.();
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(60);
    const chDesk = await runChannelUiAudit();
    console.log('OTA CHANNEL CHECK (1440px):', JSON.stringify(chDesk));
    assert.deepEqual(chDesk.zhSegLabels, ['正式版', '夜间版'], 'ZH channel toggle labels must be 正式版 / 夜间版');
    assert.deepEqual(chDesk.enSegLabels, ['Stable', 'Nightly'], 'EN channel toggle labels must be Stable / Nightly');
    assert.equal(chDesk.stableDefaultActive, 'true', 'Stable build must default to Stable channel');
    assert.equal(chDesk.stableHasNightlyBadge, false, 'Stable build must not show Nightly badge');
    assert.equal(chDesk.savedAfterNightly, 'nightly', 'Clicking Nightly must persist channel in localStorage');
    assert.ok(chDesk.zhSwitchTitle.includes('切换至夜间版') && chDesk.zhSwitchTitle.includes('0.2.5-nightly.20270102.1'));
    assert.equal(chDesk.zhSwitchBtn, '切换并安装');
    assert.equal(chDesk.persistedNightlyActive, 'true', 'Re-opening dialog must restore persisted Nightly channel');
    assert.ok(chDesk.enSwitchToNightlyTitle.includes('Switch to Nightly') && chDesk.enSwitchToNightlyTitle.includes('0.2.5-nightly.20270102.1'));
    assert.equal(chDesk.enSwitchBtn, 'Switch & Install');
    assert.equal(chDesk.nightlyDefaultActive, 'true', 'Nightly build with empty localStorage must default to Nightly');
    assert.equal(chDesk.nightlyBadgeText, 'Nightly', 'Nightly build must show Nightly badge');
    assert.ok(chDesk.enSwitchToStableTitle.includes('Switch to Stable') && chDesk.enSwitchToStableTitle.includes('0.2.4'));
    assert.equal(chDesk.enReturnBtn, 'Switch & Install');
    assert.equal(chDesk.savedAfterStable, 'stable', 'Returning to Stable must persist stable in localStorage');
    assert.equal(chDesk.stableOv && chDesk.nightlySwitchOv && chDesk.returnOv, true, 'Channel dialog must have 0 horizontal overflow at 1440px');
    assert.deepEqual(chDesk.checkCalls.map(c => c.channel), ['stable', 'nightly', 'nightly', 'nightly', 'stable']);

    // Verify zero horizontal overflow in Light theme + Mobile 390px viewport too
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // dark -> light
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(80);
    const chMob = await runChannelUiAudit();
    assert.equal(chMob.stableOv && chMob.nightlySwitchOv && chMob.returnOv, true, 'Channel dialog must have 0 horizontal overflow at 390px in Light theme');
    // Restore dark theme & desktop viewport
    await page.setViewportSize({ width: 1360, height: 840 });
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // light -> system
    await page.click('#viewMenu summary');
    await page.click('#uiThemeBtn'); // system -> dark

    // 7c. Export Save-As & Directory Picker (Desktop Bridge + Web File System Access API + Cancel)
    const exportPickerCheck = await page.evaluate(async () => {
      const origDesktop = window.GenmuDesktop;
      const origSavePicker = window.showSaveFilePicker;
      try {
        // (a) Desktop Save-As dialog + Cancel
        const desktopCalls = [];
        let cancelNext = false;
        window.GenmuDesktop = {
          isDesktop: true,
          async exportFileDialog(blob, defaultName, opts) {
            desktopCalls.push({ size: blob.size, defaultName, extensions: opts?.extensions || [] });
            if (cancelNext) return { saved: false, cancelled: true, path: '', fileName: '' };
            return { saved: true, cancelled: false, path: 'D:\\Exports\\' + defaultName, fileName: defaultName };
          },
          async pickExportDir() { return 'D:\\Exports\\Stems'; },
          async writeExportFileInDir(dirPath, fileName, blob) {
            desktopCalls.push({ dirPath, fileName, size: blob.size });
            return { saved: true, path: dirPath + '\\' + fileName, fileName };
          },
          async openExportDir() { return true; },
        };
        const rOk = await window.saveExportFile(new Blob(['abc'], { type: 'audio/midi' }), 'song.mid');
        cancelNext = true;
        const rCancel = await window.saveExportFile(new Blob(['abc'], { type: 'audio/midi' }), 'song.mid');

        // Stems dialog displays Export Folder picker in Desktop mode
        const stemsCtrl = window.CommandKit.exportStemsDialog(window.__gtpHost, { defaultMode: 'stems' });
        await new Promise(r => setTimeout(r, 30));
        const hasDirBar = !!document.getElementById('ckStemsDirBar');
        document.getElementById('ckStemsPickDir')?.click();
        await new Promise(r => setTimeout(r, 30));
        const pickedLabel = document.getElementById('ckStemsDirLabel')?.textContent?.trim() || '';
        stemsCtrl?.close?.();

        // (b) Web File System Access API fallback (non-desktop)
        window.GenmuDesktop = undefined;
        let fsaSuggested = '';
        let fsaBytes = 0;
        window.showSaveFilePicker = async (opts) => {
          fsaSuggested = opts?.suggestedName || '';
          return {
            name: fsaSuggested,
            async createWritable() {
              return {
                async write(b) { fsaBytes = b.size; },
                async close() {},
              };
            },
          };
        };
        const rFsa = await window.saveExportFile(new Blob(['hello-gp'], { type: 'application/octet-stream' }), 'demo.gp');
        window.showSaveFilePicker = async () => { throw new DOMException('cancelled', 'AbortError'); };
        const rFsaCancel = await window.saveExportFile(new Blob(['hello-gp']), 'demo.gp');

        return { desktopCalls, rOk, rCancel, hasDirBar, pickedLabel, rFsa, fsaSuggested, fsaBytes, rFsaCancel };
      } finally {
        if (origDesktop === undefined) delete window.GenmuDesktop;
        else window.GenmuDesktop = origDesktop;
        if (origSavePicker === undefined) delete window.showSaveFilePicker;
        else window.showSaveFilePicker = origSavePicker;
      }
    });
    console.log('EXPORT PICKER CHECK:', JSON.stringify(exportPickerCheck));
    assert.equal(exportPickerCheck.rOk.saved, true);
    assert.equal(exportPickerCheck.rOk.path, 'D:\\Exports\\song.mid');
    assert.equal(exportPickerCheck.rCancel.cancelled, true);
    assert.equal(exportPickerCheck.rCancel.saved, false);
    assert.equal(exportPickerCheck.hasDirBar, true, 'Stems dialog must show Export Folder selector');
    assert.equal(exportPickerCheck.pickedLabel, 'D:\\Exports\\Stems', 'Picking folder must update label');
    assert.equal(exportPickerCheck.rFsa.method, 'fsa');
    assert.equal(exportPickerCheck.fsaSuggested, 'demo.gp');
    assert.equal(exportPickerCheck.fsaBytes, 8);
    assert.equal(exportPickerCheck.rFsaCancel.cancelled, true);

    // 8. Mobile Responsive Zero Overflow (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(160);
    const mobOv = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    console.log('MOBILE OVERFLOW:', mobOv);
    assert.equal(mobOv, 0, 'Mobile horizontal overflow must be 0');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '07_mobile_white_paper.png') });

    assert.deepEqual(errors, [], 'Unexpected browser errors: ' + errors.join('; '));
    console.log('tests/studio-v2.cjs PASSED!');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
