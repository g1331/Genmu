'use strict';

/**
 * End-to-End Technique Editing Completeness & Capo-Aware Fretboard Regression Suite.
 *
 * Verifies all 11 wired technique chains (Notation + Gesture/State + Playback/Export)
 * plus the Capo-Aware Full-Range Virtual Fretboard (`15/20/24+`, Capo Focus, dual ruler,
 * click-to-toggle, right-click erase, auto-advance) and ZH <-> EN i18n parity.
 */

const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

(async () => {
  console.log('=== Technique Editing Completeness & Capo Fretboard Suite ===');
  const browser = await launchBrowser();
  const pageErrors = [];

  try {
    const ctx = await browser.newContext({
      offline: true,
      locale: 'zh-CN',
      viewport: { width: 1440, height: 900 },
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => pageErrors.push(`desktop: ${e}`));
    await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });

    // Start from a clean blank 4/4 score in Edit view
    await page.click('.hmQuickCard[data-hm-act="blank"]');
    await page.waitForSelector('.scSvg');
    await page.evaluate(() => {
      // Ensure right inspector is open and notation style is GP standard initially
      document.body.classList.remove('hideRightInsp');
      window.__blankSeed = JSON.parse(JSON.stringify(project));
      GTPEditor.syncInspector?.();
    });

    // Helper to reset bar 0 to a single note or chord cleanly via app state
    async function resetBlankScore(setupFn, arg) {
      await page.evaluate(({ fnStr, val }) => {
        const blank = JSON.parse(JSON.stringify(window.__blankSeed));
        while (blank.bars.length < 2) blank.bars.push(JSON.parse(JSON.stringify(blank.bars[0])));
        for (const b of blank.bars) {
          b.cols = {}; b.rhythm = []; b.hits = []; b.sfx = []; b.tempo = [];
          delete b.stops; delete b.annotations; delete b.capo; delete b.capoChanges;
        }
        if (blank.tracks?.[0]) blank.tracks[0].bars = blank.bars;
        const fn = eval('(' + fnStr + ')');
        if (fn) fn(blank, val);
        replace(blank);
        selectCell(0, 0, 0);
        if (typeof paintNeck === 'function') paintNeck();
        GTPEditor.syncInspector?.();
      }, { fnStr: setupFn ? setupFn.toString() : null, val: arg });
      await page.waitForTimeout(40);
    }

    // -----------------------------------------------------------------------
    // [1] #gtpVariantMenu (Alt+Click & 360ms Long-Press) + .gtp-var-badge
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      b.cols[0] = { mode: 'pick', v: 84, f: [5, 5, 5, null, null, null], fx: {} };
      b.cols[960] = { mode: 'pick', v: 84, f: [7, 7, 7, null, null, null], fx: {} };
      b.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });

    const variantRes = await page.evaluate(async () => {
      const checked = [];
      const multiActs = ['dot', 'triplet', 'slideIn', 'slideOut', 'vibrato', 'buzz', 'ah', 'th', 'ras', 'arpeggio', 'golpe', 'scrape', 'accent', 'tremolo', 'zone', 'am'];
      for (const act of multiActs) {
        const btn = document.querySelector(`#gtpPalette [data-gtp-act="${act}"]`);
        if (!btn) throw new Error(`Missing palette button for ${act}`);
        if (!btn.classList.contains('has-variants')) throw new Error(`Button ${act} missing .has-variants`);
      }

      // Alt+Click on `vibrato` opens #gtpVariantMenu -> index 1 is 'wide', Shift+Click -> 'neck' -> 'off'
      const vibBtn = document.querySelector('#gtpPalette [data-gtp-act="vibrato"]');
      vibBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      const menu = document.getElementById('gtpVariantMenu');
      const menuOpen = !!menu && !menu.hidden;
      menu?.querySelector('[data-var-idx="1"]')?.click();
      const vibWideOk = !!project.bars[0].cols[0].fx?.[0]?.wideVib;
      const vibWideBadge = vibBtn.querySelector('.gtp-var-badge')?.textContent || '';
      // Shift+Click cycles wide -> neck -> off
      vibBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const vibShiftNeckOk = !!(project.bars[0].cols[0].neckVib && project.bars[0].cols[0].fx?.[0]?.neckVib && !project.bars[0].cols[0].fx?.[0]?.wideVib);
      const vibNeckBadge = vibBtn.querySelector('.gtp-var-badge')?.textContent || '';
      vibBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const vibShiftOffOk = !project.bars[0].cols[0].neckVib && !project.bars[0].cols[0].fx?.[0]?.vib && !project.bars[0].cols[0].fx?.[0]?.neckVib;
      // Programmatic backward compatibility for wideVib & neckVib
      window.GTPEditor.applyTechnique(null, 'wideVib');
      const progWideOk = !!project.bars[0].cols[0].fx?.[0]?.wideVib;
      window.GTPEditor.applyTechnique(null, 'neckVib');
      const progNeckOk = !!project.bars[0].cols[0].neckVib;
      window.GTPEditor.applyTechnique(null, 'neckVib', { forceOff: true });
      // Open string (f === 0) & natural harmonic (f === 12, NH): #gtpVariantMenu selects neck cleanly & Shift+Click toggles neck
      const origF0 = project.bars[0].cols[0].f[0];
      project.bars[0].cols[0].f[0] = 0;
      project.bars[0].cols[0].fx[0] = {};
      GTPEditor.syncPalette();
      vibBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      const openStdDisabled = !!document.querySelector('#gtpVariantMenu [data-var-idx="0"]')?.disabled;
      const openWideDisabled = !!document.querySelector('#gtpVariantMenu [data-var-idx="1"]')?.disabled;
      document.querySelector('#gtpVariantMenu [data-var-idx="2"]')?.click();
      const openNeckMenuOk = !!(project.bars[0].cols[0].neckVib && project.bars[0].cols[0].fx?.[0]?.neckVib);
      vibBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const openNeckShiftOffOk = !project.bars[0].cols[0].neckVib;
      // Natural harmonic (f = 12, harmonicType = 1, pitch = 76)
      project.bars[0].cols[0].f[0] = 12;
      project.bars[0].cols[0].fx[0] = { harmonicType: 1, touch: 12, pitch: 76 };
      GTPEditor.syncPalette();
      vibBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const nhNeckShiftOnOk = !!(project.bars[0].cols[0].neckVib && project.bars[0].cols[0].fx?.[0]?.neckVib);
      vibBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const nhNeckShiftOffOk = !project.bars[0].cols[0].neckVib;
      // Restore fretted note for subsequent checks
      project.bars[0].cols[0].f[0] = origF0;
      project.bars[0].cols[0].fx[0] = {};
      GTPEditor.syncPalette();
      checked.push({
        act: 'vibrato', menuOpen, wide: vibWideOk, badge: vibWideBadge,
        vibShiftNeckOk, vibNeckBadge, vibShiftOffOk, progWideOk, progNeckOk,
        openStdDisabled, openWideDisabled, openNeckMenuOk, openNeckShiftOffOk, nhNeckShiftOnOk, nhNeckShiftOffOk,
      });

      // 360ms Long-Press (pointerdown -> wait 420ms) on `buzz` -> index 2 is 'grit'
      const buzzBtn = document.querySelector('#gtpPalette [data-gtp-act="buzz"]');
      buzzBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 40, clientY: 40, pointerId: 1 }));
      await new Promise(r => setTimeout(r, 420));
      const buzzMenuOpen = !!document.getElementById('gtpVariantMenu');
      document.querySelector('#gtpVariantMenu [data-var-idx="2"]')?.click();
      checked.push({ act: 'buzz', buzzMenuOpen, buzzMode: project.bars[0].cols[0].fx?.[0]?.buzzMode, badge: buzzBtn.querySelector('.gtp-var-badge')?.textContent || '' });

      // Alt+Click on `accent` -> index 1 is 'heavy' (Marcato ^)
      const accBtn = document.querySelector('#gtpPalette [data-gtp-act="accent"]');
      accBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="1"]')?.click();
      checked.push({ act: 'accent', accentVal: project.bars[0].cols[0].fx?.[0]?.accent || 0, badge: accBtn.querySelector('.gtp-var-badge')?.textContent || '' });

      // Alt+Click on `zone` -> index 0 is 'bridge' (Sul Ponticello)
      const zoneBtn = document.querySelector('#gtpPalette [data-gtp-act="zone"]');
      zoneBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="0"]')?.click();
      checked.push({ act: 'zone', zone: project.bars[0].cols[0].fx?.[0]?.zone, badge: zoneBtn.querySelector('.gtp-var-badge')?.textContent || '' });

      // Alt+Click on `arpeggio` -> index 1 is 'up'
      const arpBtn = document.querySelector('#gtpPalette [data-gtp-act="arpeggio"]');
      arpBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="1"]')?.click();
      checked.push({ act: 'arpeggio', arpeggio: project.bars[0].cols[0].arpeggio, badge: arpBtn.querySelector('.gtp-var-badge')?.textContent || '' });

      // Alt+Click on `ras` -> index 3 is 5 (×5); must NOT pollute b.annotations!
      const rasBtn = document.querySelector('#gtpPalette [data-gtp-act="ras"]');
      rasBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="3"]')?.click();
      checked.push({ act: 'ras', roll: project.bars[0].cols[0].roll, badge: rasBtn.querySelector('.gtp-var-badge')?.textContent || '', rasAnnot: project.bars[0].annotations?.[0] || null });

      // Unified AM button (Issue #80): 3x3 rh-body grid, 1-click AM↓ default, Shift+Click cycle, Right-Click/Alt+Click popover, badges & programmatic aliases
      const rhBodyActs = [...document.querySelectorAll('#gtpPalette [data-gtp-sub="rh-body"]')].map(b => b.dataset.gtpAct);
      const noLegacyAmBtns = !document.querySelector('#gtpPalette [data-gtp-act="amDown"]') &&
        !document.querySelector('#gtpPalette [data-gtp-act="amUp"]') &&
        !document.querySelector('#gtpPalette [data-gtp-act="amMod"]');
      const amBtn = document.querySelector('#gtpPalette [data-gtp-act="am"]');
      // Reset col 0 cleanly
      const amCol = project.bars[0].cols[0];
      amCol.am = false; amCol.mode = 'pick'; delete amCol.roll; delete amCol.arpeggio; delete amCol.glance; delete amCol.nearBridge; delete amCol.muteHigh;
      GTPEditor.syncPalette();
      // 1-click enables AM↓ (mode: 'down') with badge '↓'
      amBtn.click();
      const amClick1 = { am: amCol.am, mode: amCol.mode, on: amBtn.classList.contains('on'), badge: amBtn.querySelector('.gtp-var-badge')?.textContent || '' };
      // 2nd click toggles AM OFF
      amBtn.click();
      const amClick2 = { am: amCol.am, mode: amCol.mode, on: amBtn.classList.contains('on'), badgeHidden: !!amBtn.querySelector('.gtp-var-badge')?.hidden };
      // Shift+Click cycles: off -> down -> pick -> up -> off
      amBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const amShift1 = { am: amCol.am, mode: amCol.mode, badge: amBtn.querySelector('.gtp-var-badge')?.textContent || '' };
      amBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const amShift2 = { am: amCol.am, mode: amCol.mode, badge: amBtn.querySelector('.gtp-var-badge')?.textContent || '' };
      // Verify EN badge for pick ('Pk')
      GenmuI18n.setLang('en');
      GTPEditor.syncPalette();
      const amPickBadgeEn = amBtn.querySelector('.gtp-var-badge')?.textContent || '';
      GenmuI18n.setLang('zh');
      GTPEditor.syncPalette();
      amBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const amShift3 = { am: amCol.am, mode: amCol.mode, badge: amBtn.querySelector('.gtp-var-badge')?.textContent || '' };
      amBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      const amShift4 = { am: amCol.am, mode: amCol.mode, on: amBtn.classList.contains('on') };
      // Right-click opens #gtpVariantMenu -> index 3 ('mod') auto-enables AM↓ and opens #gtpAmModModal
      amBtn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      const amCtxMenuOpen = !!document.getElementById('gtpVariantMenu');
      const amOptCount = document.querySelectorAll('#gtpVariantMenu [data-var-idx]').length;
      document.querySelector('#gtpVariantMenu [data-var-idx="3"]')?.click();
      const amModOpened = !!document.getElementById('gtpAmModModal');
      const amAutoDownBeforeOk = amCol.am === true && amCol.mode === 'down';
      const glCb = document.getElementById('gtpAmGlance'); if (glCb) glCb.checked = true;
      const brCb = document.getElementById('gtpAmBridge'); if (brCb) brCb.checked = true;
      document.getElementById('ok')?.click();
      const amModBadgeZh = amBtn.querySelector('.gtp-var-badge')?.textContent || '';
      // Re-open menu via Alt+Click: 'down' aria-checked=true, 'mod' annotated with '轻/桥', then click Turn Off / Remove
      amBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      const amDownChecked = document.querySelector('#gtpVariantMenu [data-var-idx="0"]')?.getAttribute('aria-checked');
      const amModSubTag = document.querySelector('#gtpVariantMenu [data-var-idx="3"] .gtp-var-sub')?.textContent || '';
      const amModMarkedOn = !!document.querySelector('#gtpVariantMenu [data-var-idx="3"]')?.classList.contains('on');
      document.querySelector('#gtpVariantMenu .off-opt')?.click();
      const amAfterOff = { am: amCol.am, glance: !!amCol.glance, nearBridge: !!amCol.nearBridge, on: amBtn.classList.contains('on') };
      // Programmatic backward compatibility: amDown, amUp, amMod
      window.GTPEditor.applyTechnique(null, 'amDown');
      const progAmDownOk = amCol.am === true && amCol.mode === 'down';
      window.GTPEditor.applyTechnique(null, 'amUp');
      const progAmUpOk = amCol.am === true && amCol.mode === 'up';
      window.GTPEditor.applyTechnique(null, 'amMod');
      const progAmModOk = !!document.getElementById('gtpAmModModal');
      document.getElementById('popup')?.close();
      window.GTPEditor.applyTechnique(null, 'am', { forceOff: true });
      checked.push({
        act: 'am', rhBodyCount: rhBodyActs.length, noLegacyAmBtns,
        amClick1, amClick2, amShift1, amShift2, amPickBadgeEn, amShift3, amShift4,
        amCtxMenuOpen, amOptCount, amModOpened, amAutoDownBeforeOk, amModBadgeZh,
        amDownChecked, amModSubTag, amModMarkedOn, amAfterOff,
        progAmDownOk, progAmUpOk, progAmModOk,
      });

      // TouchPad Alt+Click on `dot` -> index 1 is double-dot (`..`) & `triplet` -> index 1 is quintuplet (`5`)
      document.getElementById('toggleTouchPad')?.click();
      const tpDot = document.querySelector('#gtpTouchPad [data-tp-act="dot"]');
      tpDot?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="1"]')?.click();
      const dotsAfterTp = project.bars[0].rhythm.find(r => r.x === 0)?.dots;
      const tpTrip = document.querySelector('#gtpTouchPad [data-tp-act="triplet"]');
      tpTrip?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="1"]')?.click();
      const tupletAfterTp = project.bars[0].rhythm.find(r => r.x === 0)?.tuplet;
      document.getElementById('toggleTouchPad')?.click();
      checked.push({ act: 'touchPad', dotsAfterTp, tupletAfterTp });

      return checked;
    });
    assert.equal(variantRes[0].menuOpen, true);
    assert.equal(variantRes[0].wide, true);
    assert.equal(variantRes[0].badge, '宽');
    assert.equal(variantRes[0].vibShiftNeckOk, true, 'Shift+Click on vibrato must cycle wide -> neck');
    assert.equal(variantRes[0].vibNeckBadge, '颈');
    assert.equal(variantRes[0].vibShiftOffOk, true, 'Shift+Click on vibrato must cycle neck -> off');
    assert.equal(variantRes[0].progWideOk, true, 'Programmatic applyTechnique(wideVib) must remain supported');
    assert.equal(variantRes[0].progNeckOk, true, 'Programmatic applyTechnique(neckVib) must remain supported');
    assert.equal(variantRes[0].openStdDisabled, true, 'Open string vibrato menu must disable std vibrato');
    assert.equal(variantRes[0].openWideDisabled, true, 'Open string vibrato menu must disable wide vibrato');
    assert.equal(variantRes[0].openNeckMenuOk, true, 'Open string vibrato menu must enable neck vibrato');
    assert.equal(variantRes[0].openNeckShiftOffOk, true, 'Shift+Click on open string must toggle neck vibrato off');
    assert.equal(variantRes[0].nhNeckShiftOnOk, true, 'Shift+Click on natural harmonic must enable neck vibrato');
    assert.equal(variantRes[0].nhNeckShiftOffOk, true, 'Shift+Click on natural harmonic must toggle neck vibrato off');
    assert.equal(variantRes[1].buzzMenuOpen, true);
    assert.equal(variantRes[1].buzzMode, 'grit');
    assert(variantRes[2].accentVal >= 20, `Expected heavy accent >= 20, got ${variantRes[2].accentVal}`);
    assert.equal(variantRes[2].badge, '^');
    assert.equal(variantRes[3].zone, 'bridge');
    assert.equal(variantRes[4].arpeggio, 'up');
    assert.equal(variantRes[5].roll, 5);
    assert.equal(variantRes[5].badge, '×5');
    assert.equal(variantRes[5].rasAnnot, null, 'Palette ras must NOT pollute b.annotations with 小轮扫5 (A6)');
    const amRes = variantRes.find(x => x.act === 'am');
    const tpRes = variantRes.find(x => x.act === 'touchPad');
    assert.equal(amRes.rhBodyCount, 9, `rh-body must have 9 items (3x3 grid), got ${amRes.rhBodyCount}`);
    assert.equal(amRes.noLegacyAmBtns, true, 'Standalone amDown/amUp/amMod buttons must be removed from palette');
    assert.deepEqual(amRes.amClick1, { am: true, mode: 'down', on: true, badge: '↓' }, '1-click AM must enable AM↓ with ↓ badge');
    assert.deepEqual(amRes.amClick2, { am: false, mode: 'pick', on: false, badgeHidden: true }, '2nd click AM must toggle off cleanly');
    assert.deepEqual(amRes.amShift1, { am: true, mode: 'down', badge: '↓' });
    assert.deepEqual(amRes.amShift2, { am: true, mode: 'pick', badge: '·' });
    assert.equal(amRes.amPickBadgeEn, 'Pk', 'EN badge for AM pick must be Pk');
    assert.deepEqual(amRes.amShift3, { am: true, mode: 'up', badge: '↑' });
    assert.deepEqual(amRes.amShift4, { am: false, mode: 'pick', on: false });
    assert.equal(amRes.amCtxMenuOpen, true, 'Right-click on AM button must open #gtpVariantMenu');
    assert.equal(amRes.amOptCount, 4, 'AM variant menu must expose 4 options (down, pick, up, mod)');
    assert.equal(amRes.amModOpened, true, 'Selecting AM⚙ in popover must open #gtpAmModModal');
    assert.equal(amRes.amAutoDownBeforeOk, true, 'Selecting AM⚙ when AM is off must auto-enable AM↓');
    assert.equal(amRes.amModBadgeZh, '↓+', 'Active AM modifiers must append + indicator to direction badge');
    assert.equal(amRes.amDownChecked, 'true', 'Active AM direction option must have aria-checked=true');
    assert.equal(amRes.amModSubTag, '轻/桥', 'Active AM modifiers must be summarized on AM⚙ menu item');
    assert.equal(amRes.amModMarkedOn, true, 'AM⚙ menu item must be marked .on when modifiers are active');
    assert.deepEqual(amRes.amAfterOff, { am: false, glance: false, nearBridge: false, on: false });
    assert.equal(amRes.progAmDownOk, true, 'Programmatic applyTechnique(amDown) must remain supported');
    assert.equal(amRes.progAmUpOk, true, 'Programmatic applyTechnique(amUp) must remain supported');
    assert.equal(amRes.progAmModOk, true, 'Programmatic applyTechnique(amMod) must remain supported');
    assert.equal(tpRes.dotsAfterTp, 2);
    assert.equal(tpRes.tupletAfterTp, 5);
    console.log('  PASS  [1] #gtpVariantMenu Alt+Click, Right-Click & 360ms long-press + live .gtp-var-badge + unified AM + #gtpTouchPad dot/triplet');

    // -----------------------------------------------------------------------
    // [2] Left-Hand Fingering (`fx.finger` 0..4: T, 1..4) across UI, SVG, MusicXML, GP & fretting.js
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      b.cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 2], fx: {} };
      b.cols[960] = { mode: 'pick', v: 84, f: [3, null, null, null, null, null], fx: {} };
      b.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });

    const fingerRes = await page.evaluate(() => {
      if (typeof ScoreCanvas !== 'undefined') ScoreCanvas.setView({ showStaff: true });
      selectCell(0, 0, 5);
      document.querySelector('#lhFinger [data-finger="0"]').click();
      selectCell(0, 960, 0);
      document.querySelector('#lhFinger [data-finger="2"]').click();

      const fThumb = project.bars[0].cols[0].fx?.[5]?.finger;
      const fTwo = project.bars[0].cols[960].fx?.[0]?.finger;
      const valProj = validate(project);
      const validOk = valProj?.bars?.[0]?.cols?.[0]?.fx?.[5]?.finger === 0 && valProj?.bars?.[0]?.cols?.[960]?.fx?.[0]?.finger === 2;

      const staffTexts = [...document.querySelectorAll('.scStaffFinger')].map(el => el.textContent.trim());
      const tabTexts = [...document.querySelectorAll('.scTabFinger text')].map(el => el.textContent.trim());

      const xml = exportMusicXML(project);
      const hasXmlT = xml.includes('<fingering>T</fingering>');
      const hasXml2 = xml.includes('<fingering>2</fingering>');

      // GP7 round-trip verification for fx.finger (0 and 2)
      const gpScore = alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGPBytes(project), new alphaTab.Settings());
      const rtProj = fromGPProject(gpScore, { name: 'rt' });
      const rtFingerT = rtProj.bars[0].cols[0]?.fx?.[5]?.finger;
      const rtFinger2 = rtProj.bars[0].cols[960]?.fx?.[0]?.finger;

      // Verify fretting.js resolveFingers sees finger=0 as a real LH finger
      const evs = arrangeAll(project, timing(project), 0);
      const ev0 = evs.find(e => e.s === 5 && e.f === 2);

      // Verify clearFx removes finger
      selectCell(0, 960, 0);
      document.querySelector('#gtpPalette [data-gtp-act="clearFx"]').click();
      const clearedFinger = project.bars[0].cols[960].fx?.[0]?.finger;

      return { fThumb, fTwo, validOk, staffTexts, tabTexts, hasXmlT, hasXml2, rtFingerT, rtFinger2, perfFinger: ev0?.fx?.finger, clearedFinger };
    });
    assert.equal(fingerRes.fThumb, 0);
    assert.equal(fingerRes.fTwo, 2);
    assert.equal(fingerRes.validOk, true);
    assert(fingerRes.staffTexts.includes('T') && fingerRes.staffTexts.includes('2'), `Expected T and 2 in staff fingers, got ${JSON.stringify(fingerRes.staffTexts)}`);
    assert(fingerRes.tabTexts.includes('T') && fingerRes.tabTexts.includes('2'), `Expected T and 2 in TAB fingers, got ${JSON.stringify(fingerRes.tabTexts)}`);
    assert.equal(fingerRes.hasXmlT, true, 'MusicXML missing <fingering>T</fingering>');
    assert.equal(fingerRes.hasXml2, true, 'MusicXML missing <fingering>2</fingering>');
    assert.equal(fingerRes.rtFingerT, 0, 'GP7 round-trip lost thumb finger=0');
    assert.equal(fingerRes.rtFinger2, 2, 'GP7 round-trip lost finger=2');
    assert.equal(fingerRes.perfFinger, 0);
    assert.equal(fingerRes.clearedFinger, undefined);
    console.log('  PASS  [2] Left-hand fingering (fx.finger T/1..4): UI, validate, Staff+TAB SVG, MusicXML, GP7 RT, fretting & clearFx');

    // -----------------------------------------------------------------------
    // [2b] Right-Hand Fingering (`fx.rhFinger` 0..4: p/i/m/a/c) + non-overlapping LH+RH SVG badges
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      b.cols[0] = { mode: 'pick', v: 84, f: [null, 3, null, null, null, 2], fx: {} };
      b.cols[960] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: {} };
      b.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });

    const rhFingerRes = await page.evaluate(() => {
      if (typeof ScoreCanvas !== 'undefined') ScoreCanvas.setView({ showStaff: true });
      // Set BOTH LH finger (T) and RH finger (p) on string 6 fret 2, plus LH (2) + RH (a) on string 2 fret 3, and RH (c) on string 1 fret 5
      selectCell(0, 0, 5);
      document.querySelector('#lhFinger [data-finger="0"]').click();
      document.querySelector('#rhFinger [data-rh-finger="0"]').click();
      selectCell(0, 0, 1);
      document.querySelector('#lhFinger [data-finger="2"]').click();
      document.querySelector('#rhFinger [data-rh-finger="3"]').click();
      selectCell(0, 960, 0);
      document.querySelector('#rhFinger [data-rh-finger="4"]').click();

      const rhP = project.bars[0].cols[0].fx?.[5]?.rhFinger;
      const rhA = project.bars[0].cols[0].fx?.[1]?.rhFinger;
      const rhC = project.bars[0].cols[960].fx?.[0]?.rhFinger;
      const activeBtnPressed = document.querySelector('#rhFinger [data-rh-finger="4"]')?.getAttribute('aria-pressed');

      const staffRhTexts = [...document.querySelectorAll('.scStaffRhFinger')].map(el => el.textContent.trim());
      const tabRhTexts = [...document.querySelectorAll('.scTabRhFinger text')].map(el => el.textContent.trim());

      // Check geometric SVG bounding-box non-overlap between every LH and RH badge
      const overlap = (a, b) => !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      const tabLhBoxes = [...document.querySelectorAll('.scTabFinger')].map(el => el.getBBox());
      const tabRhBoxes = [...document.querySelectorAll('.scTabRhFinger')].map(el => el.getBBox());
      const staffLhBoxes = [...document.querySelectorAll('.scStaffFinger')].map(el => el.getBBox());
      const staffRhBoxes = [...document.querySelectorAll('.scStaffRhFinger')].map(el => el.getBBox());
      let tabCollisions = 0;
      for (const lb of tabLhBoxes) for (const rb of tabRhBoxes) if (overlap(lb, rb)) tabCollisions++;
      let staffCollisions = 0;
      for (const lb of staffLhBoxes) for (const rb of staffRhBoxes) if (overlap(lb, rb)) staffCollisions++;

      const xml = exportMusicXML(project);
      const hasPluckP = xml.includes('<pluck>p</pluck>');
      const hasPluckA = xml.includes('<pluck>a</pluck>');
      const hasPluckC = xml.includes('<pluck>c</pluck>');

      const gpScore = alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGPBytes(project), new alphaTab.Settings());
      const rtProj = fromGPProject(gpScore, { name: 'rt-rh' });
      const rtP = rtProj.bars[0].cols[0]?.fx?.[5]?.rhFinger;
      const rtA = rtProj.bars[0].cols[0]?.fx?.[1]?.rhFinger;
      const rtC = rtProj.bars[0].cols[960]?.fx?.[0]?.rhFinger;

      // Clear via clearFx
      selectCell(0, 960, 0);
      document.querySelector('#gtpPalette [data-gtp-act="clearFx"]').click();
      const clearedRh = project.bars[0].cols[960].fx?.[0]?.rhFinger;

      return {
        rhP, rhA, rhC, activeBtnPressed,
        staffRhTexts, tabRhTexts, tabCollisions, staffCollisions,
        hasPluckP, hasPluckA, hasPluckC, rtP, rtA, rtC, clearedRh,
      };
    });
    assert.equal(rhFingerRes.rhP, 0);
    assert.equal(rhFingerRes.rhA, 3);
    assert.equal(rhFingerRes.rhC, 4);
    assert.equal(rhFingerRes.activeBtnPressed, 'true');
    assert(rhFingerRes.staffRhTexts.includes('p') && rhFingerRes.staffRhTexts.includes('a') && rhFingerRes.staffRhTexts.includes('c'), `Expected p/a/c in staff RH fingers, got ${JSON.stringify(rhFingerRes.staffRhTexts)}`);
    assert(rhFingerRes.tabRhTexts.includes('p') && rhFingerRes.tabRhTexts.includes('a') && rhFingerRes.tabRhTexts.includes('c'), `Expected p/a/c in TAB RH fingers, got ${JSON.stringify(rhFingerRes.tabRhTexts)}`);
    assert.equal(rhFingerRes.tabCollisions, 0, `TAB LH/RH badges overlapped (${rhFingerRes.tabCollisions} collisions)`);
    assert.equal(rhFingerRes.staffCollisions, 0, `Staff LH/RH badges overlapped (${rhFingerRes.staffCollisions} collisions)`);
    assert.equal(rhFingerRes.hasPluckP && rhFingerRes.hasPluckA && rhFingerRes.hasPluckC, true, 'MusicXML missing <pluck> tags');
    assert.equal(rhFingerRes.rtP, 0);
    assert.equal(rhFingerRes.rtA, 3);
    assert.equal(rhFingerRes.rtC, 4);
    assert.equal(rhFingerRes.clearedRh, undefined);
    console.log('  PASS  [2b] Right-hand fingering (fx.rhFinger p/i/m/a/c): UI, Staff+TAB non-overlapping SVG, MusicXML, GP7 RT & clearFx');

    // -----------------------------------------------------------------------
    // [3] Beat Text Annotations (`b.annotations`), zero #roll pollution, copy/paste & autoShift
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      b.cols[0] = { mode: 'pick', v: 84, f: [0, 1, 0, 2, 3, null], fx: {} };
      b.cols[960] = { mode: 'pick', v: 84, f: [3, 0, 0, 0, 2, 3], fx: {} };
      b.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });

    const annotRes = await page.evaluate(() => {
      selectCell(0, 0, 0);
      // Set roll=4 in #gesturePane and confirm NO '小轮扫4' pollution in b.annotations!
      const rollSel = document.getElementById('roll');
      rollSel.value = '4';
      rollSel.dispatchEvent(new Event('change'));
      const polluted = project.bars[0].annotations?.[0] || null;

      // Open beat text dialog via #beatTextBtn, set 'dolce'
      document.getElementById('beatTextBtn').click();
      const inp = document.getElementById('gtpBeatTextInput');
      inp.value = 'dolce';
      document.getElementById('ok').click();

      const saved0 = project.bars[0].annotations?.[0];
      const svgAnnot = [...document.querySelectorAll('.scBeatAnnot')].map(el => el.textContent.trim());
      const btnText = document.getElementById('beatTextBtn').textContent.trim();
      const clearVisible = !document.getElementById('beatTextClear').hidden;

      // Copy beat 0 -> paste at bar 1 tick 0
      selectCell(0, 0, 0);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
      selectCell(1, 0, 0);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true }));
      const pasted = project.bars[1].annotations?.[0];

      // Clear beat 0 annotation via #beatTextClear
      selectCell(0, 0, 0);
      document.getElementById('beatTextClear').click();
      const afterClear = project.bars[0].annotations?.[0];

      // Test autoShift moves annotation when beat 0 lengthens from 960 -> 1920
      selectCell(0, 960, 0);
      document.getElementById('beatTextBtn').click();
      document.getElementById('gtpBeatTextInput').value = 'rit.';
      document.getElementById('ok').click();
      selectCell(0, 0, 0);
      const lenSel = document.getElementById('length');
      lenSel.value = '1920';
      lenSel.dispatchEvent(new Event('change'));
      const shiftedAnnotAt1920 = project.bars[0].annotations?.[1920];
      const oldAnnotAt960 = project.bars[0].annotations?.[960];

      return { polluted, saved0, svgAnnot, btnText, clearVisible, pasted, afterClear, shiftedAnnotAt1920, oldAnnotAt960 };
    });
    assert.equal(annotRes.polluted, null, '#roll must NOT pollute b.annotations with 小轮扫N');
    assert.equal(annotRes.saved0, 'dolce');
    assert(annotRes.svgAnnot.includes('dolce'), `Missing .scBeatAnnot 'dolce', got ${JSON.stringify(annotRes.svgAnnot)}`);
    assert.equal(annotRes.btnText, 'dolce');
    assert.equal(annotRes.clearVisible, true);
    assert.equal(annotRes.pasted, 'dolce');
    assert.equal(annotRes.afterClear, undefined);
    assert.equal(annotRes.shiftedAnnotAt1920, 'rit.');
    assert.equal(annotRes.oldAnnotAt960, undefined);
    console.log('  PASS  [3] Beat text annotations: dialog, clear, zero #roll pollution, SVG, copy/paste & autoShift');

    // -----------------------------------------------------------------------
    // [4] Custom Strum Speed (`#strumSpeed`: spread/brushTicks) preserved across down/up/arpeggio + audio timing
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      b.cols[0] = { mode: 'down', v: 84, f: [0, 1, 0, 2, 3, 0], fx: {} };
      b.rhythm = [{ x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false }];
    });

    const strumRes = await page.evaluate(() => {
      selectCell(0, 0, 0);
      const ss = document.getElementById('strumSpeed');
      ss.value = '0.035';
      ss.dispatchEvent(new Event('change'));
      const evFast = performanceNotes(project, timing(project), 0).filter(e => e.s >= 0 && e.s < 6);
      const spanFast = Math.max(...evFast.map(e => e.at)) - Math.min(...evFast.map(e => e.at));

      ss.value = '0.17';
      ss.dispatchEvent(new Event('change'));
      const evSlow = performanceNotes(project, timing(project), 0).filter(e => e.s >= 0 && e.s < 6);
      const spanSlow = Math.max(...evSlow.map(e => e.at)) - Math.min(...evSlow.map(e => e.at));

      // Switch down -> up via palette; spread must persist!
      document.querySelector('#gtpPalette [data-gtp-act="up"]').click();
      const spreadAfterUp = project.bars[0].cols[0].spread;
      const modeAfterUp = project.bars[0].cols[0].mode;

      // Toggle arpeggio; spread must persist!
      document.querySelector('#gtpPalette [data-gtp-act="arpeggio"]').click();
      const spreadAfterArp = project.bars[0].cols[0].spread;

      return { spanFast, spanSlow, spreadAfterUp, modeAfterUp, spreadAfterArp };
    });
    assert(strumRes.spanSlow > strumRes.spanFast + 0.06, `Expected slow strum (${strumRes.spanSlow}s) >> fast strum (${strumRes.spanFast}s)`);
    assert.equal(strumRes.modeAfterUp, 'up');
    assert.equal(strumRes.spreadAfterUp, 0.17);
    assert.equal(strumRes.spreadAfterArp, 0.17);
    console.log(`  PASS  [4] Custom strum speed (#strumSpeed): fast=${(strumRes.spanFast * 1000).toFixed(1)}ms vs slow=${(strumRes.spanSlow * 1000).toFixed(1)}ms, preserved across up/arpeggio`);

    // -----------------------------------------------------------------------
    // [5] Mid-Bar `b.capoChanges` & Mid-Bar `b.tempo`
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      b.cols[0] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: {} };
      b.cols[1920] = { mode: 'pick', v: 84, f: [12, null, null, null, null, null], fx: { 0: { pitch: 76, touch: 12, harmonicType: 1 } } };
      b.rhythm = [
        { x: 0, len: 1920, den: 2, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 1920, len: 1920, den: 2, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });

    const midBarRes = await page.evaluate(() => {
      const tm0 = timing(project);
      const baseDur = tm0.at(tm0.bars[0].tick + project.bars[0].len) - tm0.at(tm0.bars[0].tick);
      selectCell(0, 1920, 0);

      // Mid-bar Capo 4 via openBarCapoDialog
      document.querySelector('#gtpPalette [data-gtp-act="bar:capo"]').click();
      document.querySelector('#gtpBarCapoScope [data-capo-scope="beat"]').click();
      document.querySelector('#gtpBarCapoTabs [data-bar-mode="uniform"]').click();
      const range = document.getElementById('gtpBarUniRange');
      range.value = '4';
      range.dispatchEvent(new Event('input'));
      document.getElementById('ok').click();

      const capoChanges = project.bars[0].capoChanges;
      const harmPitchAfterCapo = project.bars[0].cols[1920].fx?.[0]?.pitch;
      const hasCapoBadge = document.querySelectorAll('.scCapoBadge').length > 0;

      // Mid-bar Tempo 132 BPM at tick 1920 via openSectionDialog
      selectCell(0, 1920, 0);
      document.querySelector('#gtpPalette [data-gtp-act="bar:section"]').click();
      const btOn = document.getElementById('gtpBeatTempoOn');
      btOn.checked = true;
      btOn.dispatchEvent(new Event('change'));
      const btVal = document.getElementById('gtpBeatTempoVal');
      btVal.value = '132';
      document.getElementById('ok').click();

      const tempos = project.bars[0].tempo;
      const midTempoTexts = [...document.querySelectorAll('.scMidTempoMark')].map(el => el.textContent.trim());
      const tm1 = timing(project);
      const newDur = tm1.at(tm1.bars[0].tick + project.bars[0].len) - tm1.at(tm1.bars[0].tick);

      return { capoChanges, harmPitchAfterCapo, hasCapoBadge, tempos, midTempoTexts, baseDur, newDur };
    });
    assert.deepEqual(midBarRes.capoChanges, [[1920, 4]]);
    assert.equal(midBarRes.harmPitchAfterCapo, 80, 'Harmonic at tick 1920 must reconcile to Capo 4 pitch (64+4+12=80)');
    assert.equal(midBarRes.hasCapoBadge, true);
    assert(midBarRes.tempos.some(([t, v]) => t === 1920 && v === 132));
    assert(midBarRes.midTempoTexts.includes('♩=132'), `Expected .scMidTempoMark ♩=132, got ${JSON.stringify(midBarRes.midTempoTexts)}`);
    assert(midBarRes.newDur < midBarRes.baseDur - 0.25, `Mid-bar 132 BPM should shorten bar duration (${midBarRes.newDur}s vs ${midBarRes.baseDur}s)`);
    console.log('  PASS  [5] Mid-bar capoChanges (with harmonic reconciliation) & mid-bar tempo (♩=132 SVG + timing)');

    // -----------------------------------------------------------------------
    // [6] Grace Note Placement (`beforeBeat` vs `onBeat`) + SVG slash + audio timing + MusicXML
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      b.cols[0] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: {} };
      b.cols[960] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: {} };
      b.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });

    const graceRes = await page.evaluate(() => {
      selectCell(0, 960, 0);
      const tmG = timing(project);
      const beatAt = tmG.at(tmG.bars[0].tick + 960);

      // Apply beforeBeat grace (default)
      document.querySelector('#gtpPalette [data-gtp-act="grace"]').click();
      document.getElementById('gtpGraceFret').value = '3';
      document.getElementById('ok').click();

      const slashBefore = document.querySelectorAll('.scGraceSlash').length;
      const xmlBefore = exportMusicXML(project);
      const evsBefore = performanceNotes(project, timing(project), 0).filter(e => e.s === 0 && e.at > beatAt - 0.3);
      const gBefore = evsBefore.find(e => e.f === 3);
      const mBefore = evsBefore.find(e => e.f === 5);

      // Switch to onBeat grace
      document.querySelector('#gtpPalette [data-gtp-act="grace"]').click();
      document.querySelector('input[name="gtpGracePlace"][value="onBeat"]').click();
      document.getElementById('ok').click();

      const slashOn = document.querySelectorAll('.scGraceSlash').length;
      const xmlOn = exportMusicXML(project);
      const gpGrace = fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGPBytes(project), new alphaTab.Settings()), { name: 'rt' });
      const rtGracePlace = gpGrace.bars[0].cols[960]?.fx?.[0]?.grace?.placement;
      const evsOn = performanceNotes(project, timing(project), 0).filter(e => e.s === 0 && e.at > beatAt - 0.3);
      const gOn = evsOn.find(e => e.f === 3);
      const mOn = evsOn.find(e => e.f === 5);

      return {
        beatAt,
        slashBefore,
        slashOn,
        xmlBeforeSlashed: xmlBefore.includes('<grace slash="yes"/>'),
        xmlOnUnslashed: xmlOn.includes('<grace/>') && !xmlOn.includes('<grace slash="yes"/>'),
        rtGracePlace,
        gBeforeAt: gBefore?.at,
        mBeforeAt: mBefore?.at,
        gOnAt: gOn?.at,
        mOnAt: mOn?.at,
      };
    });
    assert.equal(graceRes.slashBefore, 1, 'beforeBeat grace must draw diagonal slash');
    assert.equal(graceRes.slashOn, 0, 'onBeat grace must NOT draw diagonal slash');
    assert.equal(graceRes.xmlBeforeSlashed, true);
    assert.equal(graceRes.xmlOnUnslashed, true);
    assert.equal(graceRes.rtGracePlace, 'onBeat', 'GP7 round-trip lost onBeat grace placement');
    assert(graceRes.gBeforeAt < graceRes.beatAt - 0.01 && Math.abs(graceRes.mBeforeAt - graceRes.beatAt) < 0.02,
      `beforeBeat should anticipate beat (${graceRes.gBeforeAt} < ${graceRes.beatAt} ≈ ${graceRes.mBeforeAt})`);
    assert(Math.abs(graceRes.gOnAt - graceRes.beatAt) < 0.02 && graceRes.mOnAt > graceRes.beatAt + 0.02,
      `onBeat should land grace on beat (${graceRes.gOnAt} ≈ ${graceRes.beatAt} < ${graceRes.mOnAt})`);
    console.log('  PASS  [6] Grace placement (beforeBeat vs onBeat): SVG slash, audio anticipation vs delay & MusicXML');

    // -----------------------------------------------------------------------
    // [7] `c.graceSlide` & `fx.motion = 'pickup'` in `#gesturePane`
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      b.cols[0] = { mode: 'pick', v: 84, f: [3, null, null, null, null, null], fx: { 0: { slide: 2, slideLegato: true } } };
      b.cols[960] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: { 0: { glideIn: true } } };
      b.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });

    const slideMotionRes = await page.evaluate(() => {
      selectCell(0, 0, 0);
      const motionSel = document.getElementById('motion');
      motionSel.value = 'pickup';
      motionSel.dispatchEvent(new Event('change'));
      const gsBtn = document.getElementById('graceSlideBtn');
      gsBtn.click();
      return {
        motion: project.bars[0].cols[0].fx?.[0]?.motion,
        graceSlide: project.bars[0].cols[0].graceSlide,
        btnActive: gsBtn.classList.contains('on'),
      };
    });
    assert.equal(slideMotionRes.motion, 'pickup');
    assert.equal(slideMotionRes.graceSlide, true);
    assert.equal(slideMotionRes.btnActive, true);
    console.log('  PASS  [7] Slide #motion=pickup & #graceSlideBtn wired in #gesturePane');

    // -----------------------------------------------------------------------
    // [8] `muteStop` (`b.stops`) explicit cut on hit/empty, keep-ring rest, & pitched guidance
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b = p.bars[0];
      p.resonate = true;
      b.cols[0] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: {} };
      b.hits = [[960, 90, 'pm']];
      b.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 1920, len: 960, den: 4, dots: 0, tuplet: 0, rest: true, tie: false },
      ];
      b.stops = [1920];
    });

    const stopRes = await page.evaluate(() => {
      // 8a. Clicking muteStop on pitched beat 0 shows guidance toast and does NOT add 0 to b.stops
      selectCell(0, 0, 0);
      document.querySelector('#gtpPalette [data-gtp-act="muteStop"]').click();
      const toastOnPitch = document.getElementById('toast')?.textContent || '';
      const hasStopAt0 = (project.bars[0].stops || []).includes(0);

      // 8b. Clicking muteStop on hit beat 960 adds 960 to b.stops, draws .scStopTag, and cuts prior ring in performanceNotes()
      selectCell(0, 960, 0);
      document.querySelector('#gtpPalette [data-gtp-act="muteStop"]').click();
      const hasStopAt960 = (project.bars[0].stops || []).includes(960);
      const stopTags = [...document.querySelectorAll('.scStopTag')].map(el => el.textContent.trim());
      const tmS = timing(project);
      const perfCut = performanceNotes(project, tmS, 0);
      const note0Cut = perfCut.find(e => e.s === 0);
      const t960 = tmS.at(tmS.bars[0].tick + 960);

      // Remove stop at 960, then toggle OFF stop at rest beat 1920 -> keep-ring rest!
      document.querySelector('#gtpPalette [data-gtp-act="muteStop"]').click();
      selectCell(0, 1920, 0);
      document.querySelector('#gtpPalette [data-gtp-act="muteStop"]').click();
      const hasStopAt1920 = (project.bars[0].stops || []).includes(1920);
      const stopsIsArray = Array.isArray(project.bars[0].stops);
      const ringTags = [...document.querySelectorAll('.scKeepRingTag')].map(el => el.textContent.trim());
      const perfKeep = performanceNotes(project, tmS, 0);
      const note0Keep = perfKeep.find(e => e.s === 0);
      const t1920 = tmS.at(tmS.bars[0].tick + 1920);

      return {
        toastOnPitch, hasStopAt0, hasStopAt960, stopTags,
        cutEnd: note0Cut ? note0Cut.end : 0, t960,
        hasStopAt1920, stopsIsArray, ringTags,
        keepEnd: note0Keep ? note0Keep.end : 0, t1920,
      };
    });
    assert.equal(stopRes.hasStopAt0, false);
    assert(stopRes.toastOnPitch.length > 0, 'Expected helpful guidance toast on pitched beat');
    assert.equal(stopRes.hasStopAt960, true);
    assert(stopRes.stopTags.length >= 1, 'Expected .scStopTag on explicit silent cut');
    assert(stopRes.cutEnd <= stopRes.t960 + 0.08, `Expected note0 cut near ${stopRes.t960}s, got end=${stopRes.cutEnd}s`);
    assert.equal(stopRes.stopsIsArray, true);
    assert.equal(stopRes.hasStopAt1920, false);
    assert(stopRes.ringTags.length >= 1, 'Expected .scKeepRingTag on keep-ring rest');
    assert(stopRes.keepEnd > stopRes.t1920 + 0.3, `Expected keep-ring rest to let note0 ring past ${stopRes.t1920}s, got end=${stopRes.keepEnd}s`);
    console.log('  PASS  [8] muteStop (b.stops): silent cut on hit beat, keep-ring rest, SVG tags, audio cut & pitched guidance');

    // -----------------------------------------------------------------------
    // [9] Double-Dot & 5/6-Tuplet exact integer bar math + #notePane/#gesturePane parity
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      const b0 = p.bars[0];
      // 5 quarter-quintuplets (768 * 5 = 3840)
      for (let k = 0; k < 5; k++) {
        const x = k * 768;
        b0.cols[x] = { mode: 'pick', v: 80, f: [k, null, null, null, null, null], fx: {} };
        writeBeat(b0, x, 768, false, false, { tuplet: 5 });
      }
      const b1 = p.bars[1];
      // Double-dotted quarter (1680) + 16th (240) + 6 sixteenth-sextuplets (160 * 6 = 960) + quarter (960) = 3840
      b1.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: {} };
      writeBeat(b1, 0, 1680);
      b1.cols[1680] = { mode: 'pick', v: 80, f: [2, null, null, null, null, null], fx: {} };
      writeBeat(b1, 1680, 240);
      for (let k = 0; k < 6; k++) {
        const x = 1920 + k * 160;
        b1.cols[x] = { mode: 'pick', v: 80, f: [k % 4, null, null, null, null, null], fx: {} };
        writeBeat(b1, x, 160, false, false, { tuplet: 6 });
      }
      b1.cols[2880] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: {} };
      writeBeat(b1, 2880, 960);
    });

    const rhythmRes = await page.evaluate(() => {
      const r0 = inspectRhythm(project.bars[0]);
      const r1 = inspectRhythm(project.bars[1]);
      const lenOptGroups = [...document.querySelectorAll('#length optgroup')].length;
      selectCell(0, 0, 0);
      // Test #amUp & #amModBtn in #gesturePane
      document.getElementById('amUp').click();
      const amUpState = { am: project.bars[0].cols[0].am, mode: project.bars[0].cols[0].mode };
      document.getElementById('amModBtn').click();
      document.getElementById('gtpAmGlance').checked = true;
      document.getElementById('gtpAmBridge').checked = true;
      document.getElementById('ok').click();
      const amMods = { glance: project.bars[0].cols[0].glance, nearBridge: project.bars[0].cols[0].nearBridge };
      const gpRhy = fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGPBytes(project), new alphaTab.Settings()), { name: 'rt' });
      return {
        b0Err: r0.message, b0Tuplets: project.bars[0].rhythm.map(r => r.tuplet),
        b1Err: r1.message, b1Dots0: project.bars[1].rhythm[0].dots, b1SextTuplet: project.bars[1].rhythm[2].tuplet,
        xmlOk: exportMusicXML(project).includes('<actual-notes>5</actual-notes>'),
        gpQuintOk: gpRhy.bars[0].rhythm.every(r => r.tuplet === 5),
        gpDoubleDotOk: gpRhy.bars[1].rhythm[0]?.dots === 2,
        lenOptGroups, amUpState, amMods,
      };
    });
    assert.equal(rhythmRes.b0Err, '', `5-tuplet bar meter error: ${rhythmRes.b0Err}`);
    assert.deepEqual(rhythmRes.b0Tuplets, [5, 5, 5, 5, 5]);
    assert.equal(rhythmRes.b1Err, '', `Double-dot + 6-tuplet bar meter error: ${rhythmRes.b1Err}`);
    assert.equal(rhythmRes.b1Dots0, 2);
    assert.equal(rhythmRes.b1SextTuplet, 6);
    assert.equal(rhythmRes.xmlOk, true);
    assert.equal(rhythmRes.gpQuintOk, true, 'GP7 round-trip lost 5-tuplet');
    assert.equal(rhythmRes.gpDoubleDotOk, true, 'GP7 round-trip lost double-dot');
    assert(rhythmRes.lenOptGroups >= 3, 'Expected 3 grouped <optgroup> in #length');
    assert.equal(rhythmRes.amUpState.am, true);
    assert.equal(rhythmRes.amUpState.mode, 'up');
    assert.equal(rhythmRes.amMods.glance, true);
    assert.equal(rhythmRes.amMods.nearBridge, true);
    console.log('  PASS  [9] Double-dot + 5/6-tuplets exact bar math, #length optgroups, #amUp & #amModBtn');

    // -----------------------------------------------------------------------
    // [10] Capo-Aware Full-Range Virtual Fretboard (Capo 5, 15/20/24+, Capo Focus, dual ruler, write, auto-step)
    // -----------------------------------------------------------------------
    await resetBlankScore(p => {
      p.capo = 5;
      p.tracks[0].capo = 5;
    });

    const neckRes = await page.evaluate(() => {
      // Open fretboard drawer
      document.querySelector('[data-drawer-head-tab="fretboard"]')?.click();
      paintNeck();

      const capoFocusBtn = document.getElementById('neckCapoFocus');
      const fretsBtn = document.getElementById('frets');
      const maxBtnDefault = Math.max(...[...document.querySelectorAll('#neck button[id^="f0_"]')].map(b => Number(b.id.split('_')[1])));
      const behindCount = document.querySelectorAll('#neck button.behindCapo').length;
      const dualCount = document.querySelectorAll('#neck .fnumDual').length;
      const octLabels = [...document.querySelectorAll('#neck .fnumDual.oct .rel')].map(el => el.textContent.trim());

      // Measure playable cell width with Capo Focus ON vs OFF
      const cellFocusOn = document.getElementById('f0_10').getBoundingClientRect().width;
      capoFocusBtn.click(); // turn OFF
      const cellFocusOff = document.getElementById('f0_10').getBoundingClientRect().width;
      capoFocusBtn.click(); // turn back ON

      // Cycle frets: 20 -> 24 (under Capo 5 should auto-extend to 25 physical frets so rel 20 is reachable!)
      fretsBtn.click();
      const maxBtn24 = Math.max(...[...document.querySelectorAll('#neck button[id^="f0_"]')].map(b => Number(b.id.split('_')[1])));

      // Enable #write + #neckAutoStep, click physical fret 19 (rel 14 under Capo 5) on string 0
      document.getElementById('write').click();
      const autoStepVisible = !document.getElementById('neckAutoStep').hidden;
      selectCell(0, 0, 0);
      document.getElementById('f0_19').click();
      const writtenRelFret = project.bars[0].cols[0]?.f?.[0];

      // Click lit fret 19 again -> removes note!
      document.getElementById('f0_19').click();
      const afterToggleOff = project.bars[0].cols[0]?.f?.[0] ?? null;

      // Turn ON #neckAutoStep, click physical fret 17 (rel 12) -> cursor advances automatically!
      document.getElementById('neckAutoStep').click();
      const xBeforeStep = pos.x;
      document.getElementById('f0_17').click();
      const writtenStepNote = project.bars[0].cols[0]?.f?.[0];
      const xAfterStep = pos.x;

      // Verify #neckPrevBeat and #neckNextBeat navigation
      document.getElementById('neckPrevBeat').click();
      const xAfterPrev = pos.x;
      document.getElementById('neckNextBeat').click();
      const xAfterNext = pos.x;

      // Right-click physical fret 17 at tick 0 -> erases string 0 note
      selectCell(0, 0, 0);
      document.getElementById('f0_17').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      const afterRightClick = project.bars[0].cols[0]?.f?.[0] ?? null;

      return {
        capoFocusVisible: !capoFocusBtn.hidden,
        maxBtnDefault,
        behindCount,
        dualCount,
        octLabels,
        cellFocusOn,
        cellFocusOff,
        maxBtn24,
        autoStepVisible,
        writtenRelFret,
        afterToggleOff,
        writtenStepNote,
        xBeforeStep,
        xAfterStep,
        xAfterPrev,
        xAfterNext,
        afterRightClick,
      };
    });
    assert.equal(neckRes.capoFocusVisible, true);
    assert(neckRes.maxBtnDefault >= 20, `Expected >=20 physical frets under Capo 5 default, got ${neckRes.maxBtnDefault}`);
    assert.equal(neckRes.behindCount, 30, 'Capo 5 must preserve all 6*5=30 .behindCapo DOM buttons');
    assert(neckRes.dualCount >= 15, `Expected dual relative+physical fret labels, got ${neckRes.dualCount}`);
    assert(neckRes.octLabels.includes('12'), `Expected gold .oct marker at relative fret 12, got ${JSON.stringify(neckRes.octLabels)}`);
    assert(neckRes.cellFocusOn > neckRes.cellFocusOff + 4, `Capo Focus should widen playable cells (${neckRes.cellFocusOn.toFixed(1)}px vs ${neckRes.cellFocusOff.toFixed(1)}px)`);
    assert(neckRes.maxBtn24 >= 25, `Capo 5 at 24+ mode should auto-extend to >=25 physical frets, got ${neckRes.maxBtn24}`);
    assert.equal(neckRes.autoStepVisible, true);
    assert.equal(neckRes.writtenRelFret, 14, 'Clicking physical fret 19 under Capo 5 must write relative fret 14');
    assert.equal(neckRes.afterToggleOff, null, 'Clicking lit fret in write mode must remove note');
    assert.equal(neckRes.writtenStepNote, 12);
    assert(neckRes.xAfterStep > neckRes.xBeforeStep, `Auto-step must advance cursor (${neckRes.xBeforeStep} -> ${neckRes.xAfterStep})`);
    assert.equal(neckRes.xAfterPrev, neckRes.xBeforeStep, '#neckPrevBeat must step back to previous beat');
    assert.equal(neckRes.xAfterNext, neckRes.xAfterStep, '#neckNextBeat must step forward to next beat');
    assert.equal(neckRes.afterRightClick, null, 'Right-click on fretboard cell must erase note');
    console.log(`  PASS  [10] Capo-Aware Fretboard: max=${neckRes.maxBtnDefault}/${neckRes.maxBtn24} frets, Capo Focus cell ${neckRes.cellFocusOff.toFixed(1)}px -> ${neckRes.cellFocusOn.toFixed(1)}px, click/toggle/erase/auto-step`);

    // -----------------------------------------------------------------------
    // [11] Bilingual ZH <-> EN i18n Parity (including #length <optgroup> labels)
    // -----------------------------------------------------------------------
    const i18nRes = await page.evaluate(() => {
      selectCell(0, 0, 0);
      // Set wide vibrato to test English localized badge (`W` instead of `宽`)
      if (!project.bars[0].cols[0]) project.bars[0].cols[0] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: {} };
      project.bars[0].cols[0].fx = { 0: { vib: true, wideVib: true } };
      replace(project);
      selectCell(0, 0, 0);
      if (!document.getElementById('write').classList.contains('on')) document.getElementById('write').click();
      document.getElementById('neckAutoStep').click(); // toggle Auto-Step ON
      GenmuI18n.setLang('en');
      const en = {
        capoFocus: document.getElementById('neckCapoFocus')?.textContent.trim(),
        autoStep: document.getElementById('neckAutoStep')?.textContent.trim(),
        lhFingerLbl: document.getElementById('lhFingerLbl')?.textContent.trim(),
        muteStop: document.getElementById('muteStopBtn')?.textContent.trim(),
        vibBadge: document.querySelector('#gtpPalette [data-gtp-act="vibrato"] .gtp-var-badge')?.textContent.trim(),
        writeTitle: document.getElementById('write')?.title || '',
        optGroups: [...document.querySelectorAll('#length optgroup')].map(og => og.getAttribute('label')),
      };
      GenmuI18n.setLang('zh');
      const zh = {
        capoFocus: document.getElementById('neckCapoFocus')?.textContent.trim(),
        autoStep: document.getElementById('neckAutoStep')?.textContent.trim(),
        lhFingerLbl: document.getElementById('lhFingerLbl')?.textContent.trim(),
        muteStop: document.getElementById('muteStopBtn')?.textContent.trim(),
        vibBadge: document.querySelector('#gtpPalette [data-gtp-act="vibrato"] .gtp-var-badge')?.textContent.trim(),
        optGroups: [...document.querySelectorAll('#length optgroup')].map(og => og.getAttribute('label')),
      };
      return { en, zh };
    });
    assert.equal(i18nRes.en.capoFocus, 'Capo Focus');
    assert.equal(i18nRes.en.autoStep, 'Auto-Step');
    assert.equal(i18nRes.en.lhFingerLbl, 'LH Finger');
    assert.equal(i18nRes.en.muteStop, 'Silent Stop');
    assert.equal(i18nRes.en.vibBadge, 'W', 'English mode must show localized badge W instead of 宽 (B10)');
    assert(!/[\u4e00-\u9fff]/.test(i18nRes.en.writeTitle), `English #write title still has CJK: ${i18nRes.en.writeTitle}`);
    assert(i18nRes.en.optGroups.some(l => /Dotted/i.test(l)), `Expected English optgroup labels, got ${JSON.stringify(i18nRes.en.optGroups)}`);
    assert.equal(i18nRes.zh.capoFocus, '夹起视图');
    assert.equal(i18nRes.zh.autoStep, '自动进拍');
    assert.equal(i18nRes.zh.lhFingerLbl, '左手指法');
    assert.equal(i18nRes.zh.muteStop, '静音止弦');
    assert.equal(i18nRes.zh.vibBadge, '宽');
    console.log('  PASS  [11] Bilingual ZH <-> EN parity including localized badges, titles & #length optgroups');

    // -----------------------------------------------------------------------
    // [12] Codex Dual-Lens Hardening Regressions (A1–A17, B1, B2, B4, B5)
    // -----------------------------------------------------------------------
    // 12a. A1 + A2: Mid-bar capo Keep-Pitch segment isolation & 4/4->2/4 meter shrink capoChanges trim
    await resetBlankScore(p => {
      p.bars[0].capoChanges = [[1920, 5]];
      p.bars[1].cols[0] = { mode: 'pick', v: 84, f: [6, null, null, null, null, null], fx: {} };
      p.bars[1].cols[1920] = { mode: 'pick', v: 84, f: [6, null, null, null, null, null], fx: {} };
      p.bars[1].capoChanges = [[1920, 7], [2880, 9]];
      p.bars[1].rhythm = [
        { x: 0, len: 1920, den: 2, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 1920, len: 1920, den: 2, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });
    const codexA1A2 = await page.evaluate(() => {
      // Unchanged "Inherit Previous" on Bar 1 with Keep Pitch checked MUST NOT transpose fret 6 -> 11!
      selectCell(1, 0, 0);
      document.querySelector('#gtpPalette [data-gtp-act="bar:capo"]').click();
      document.getElementById('gtpCapoKeepPitch').checked = true;
      document.getElementById('ok').click();
      const f0AfterInherit = project.bars[1].cols[0].f[0];
      const f1920AfterInherit = project.bars[1].cols[1920].f[0];

      // Shrink Bar 1 meter from 4/4 (3840) to 2/4 (1920) -> capoChanges at 1920 & 2880 trimmed, validate() passes!
      selectCell(1, 0, 0);
      document.querySelector('#gtpPalette [data-gtp-act="bar:timeSig"]').click();
      document.getElementById('gtpTsN').value = '2';
      document.getElementById('gtpTsD').value = '4';
      document.getElementById('ok').click();
      const validated = validate(project);
      return {
        f0AfterInherit,
        f1920AfterInherit,
        trimmedCapoChanges: project.bars[1].capoChanges || null,
        validOk: !!validated && validated.bars[1].len === 1920,
      };
    });
    assert.equal(codexA1A2.f0AfterInherit, 6, 'A1: Inherit Previous with Keep Pitch must NOT shift untouched bar-start note');
    assert.equal(codexA1A2.f1920AfterInherit, 6, 'A1: Inherit Previous with Keep Pitch must NOT shift note after mid-bar capo');
    assert.equal(codexA1A2.trimmedCapoChanges, null, 'A2: 4/4 -> 2/4 meter shrink must trim out-of-range capoChanges');
    assert.equal(codexA1A2.validOk, true, 'A2: validate(project) must pass after shrinking bar with mid-bar capoChanges');

    // 12b. A3 + A5 + A15: Keep-ring rest + 6:4 sextuplets + mixed grace placement across GP7 & MusicXML RT + hit-stop resize
    await resetBlankScore(p => {
      p.resonate = true;
      p.bpm = p.base = 120;
      p.human = 0;
      const b0 = p.bars[0];
      b0.cols[0] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: {} };
      b0.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: true, tie: false },
      ];
      b0.stops = []; // Explicit keep-ring rest at tick 960!
      const b1 = p.bars[1];
      for (let k = 0; k < 6; k++) {
        const x = k * 160;
        b1.cols[x] = { mode: 'pick', v: 80, f: [k % 4, null, null, null, null, null], fx: {} };
        writeBeat(b1, x, 160, false, false, { tuplet: 6 });
      }
      // Mixed grace placement on beat at tick 960: S1 onBeat, S2 beforeBeat
      b1.cols[960] = {
        mode: 'pick', v: 84, f: [5, 5, null, null, null, null],
        fx: {
          0: { grace: { fret: 3, kind: 'hp', durTicks: 120, placement: 'onBeat' } },
          1: { grace: { fret: 3, kind: 'hp', durTicks: 120 } },
        },
      };
      writeBeat(b1, 960, 960);
    });
    const codexA3A5A15 = await page.evaluate(() => {
      // Bar content copy preserves stops: []
      const dstBar = JSON.parse(JSON.stringify(project.bars[1]));
      replaceTrackBarContent(dstBar, project.bars[0]);
      const copiedStopsIsEmptyArr = Array.isArray(dstBar.stops) && dstBar.stops.length === 0;

      // GP7 RT preserves keep-ring rest + sustain + sextuplets + mixed grace placement
      const gpRt = fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGPBytes(project), new alphaTab.Settings()), { name: 'gp-rt' });
      const gpTm = timing(gpRt);
      const gpNote0 = performanceNotes(gpRt, gpTm, 0).find(e => e.s === 0);
      const gpT960 = gpTm.at(gpTm.bars[0].tick + 960);

      // MusicXML RT preserves keep-ring rest + sustain + sextuplets (6,6,6,6,6,6) + mixed grace placement
      const xmlBytes = new TextEncoder().encode(exportMusicXML(project));
      const xmlRt = fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(xmlBytes, new alphaTab.Settings()), { name: 'xml-rt' });
      const xmlTm = timing(xmlRt);
      const xmlNote0 = performanceNotes(xmlRt, xmlTm, 0).find(e => e.s === 0);
      const xmlT960 = xmlTm.at(xmlTm.bars[0].tick + 960);

      // Inspector #length shows '160:6' on sextuplet beat
      selectCell(1, 0, 0);
      const lenValSext = document.getElementById('length').value;

      // A8: Exact beforeBeat main-note timing at 120 BPM human=0 (tick 960 in bar 1 = bar1Start + 0.500s)
      const tmBase = timing(project);
      const b1Beat2 = tmBase.at(tmBase.bars[1].tick + 960);
      const evsB1 = performanceNotes(project, tmBase, 0).filter(e => e.at > b1Beat2 - 0.2 && e.at < b1Beat2 + 0.25);
      const mainBeforeS1 = evsB1.find(e => e.s === 1 && e.f === 5);
      const graceBeforeS1 = evsB1.find(e => e.s === 1 && e.f === 3);

      // A3: Hit-only stop survives duration resize
      const hBar = project.bars[0];
      hBar.hits = [[1920, 90, 'pm']];
      writeBeat(hBar, 1920, 480);
      hBar.stops = [1920];
      writeBeat(hBar, 1920, 960);
      const hitStopKept = hBar.stops.includes(1920);

      return {
        copiedStopsIsEmptyArr,
        gpKeepRest: Array.isArray(gpRt.bars[0].stops) && !gpRt.bars[0].stops.includes(960) && !!gpRt.bars[0].rhythm.find(r => r.x === 960)?.rest,
        gpSustainedPastRest: (gpNote0?.end || 0) > gpT960 + 0.4,
        gpSextTuplets: gpRt.bars[1].rhythm.slice(0, 6).map(r => r.tuplet),
        gpMixedGrace: [
          gpRt.bars[1].cols[960]?.fx?.[0]?.grace ? (gpRt.bars[1].cols[960].fx[0].grace.placement || 'beforeBeat') : 'MISSING',
          gpRt.bars[1].cols[960]?.fx?.[1]?.grace ? (gpRt.bars[1].cols[960].fx[1].grace.placement || 'beforeBeat') : 'MISSING',
        ],
        xmlKeepRest: Array.isArray(xmlRt.bars[0].stops) && !xmlRt.bars[0].stops.includes(960) && !!xmlRt.bars[0].rhythm.find(r => r.x === 960)?.rest,
        xmlSustainedPastRest: (xmlNote0?.end || 0) > xmlT960 + 0.4,
        xmlSextTuplets: xmlRt.bars[1].rhythm.slice(0, 6).map(r => r.tuplet),
        xmlMixedGrace: [
          xmlRt.bars[1].cols[960]?.fx?.[0]?.grace ? (xmlRt.bars[1].cols[960].fx[0].grace.placement || 'beforeBeat') : 'MISSING',
          xmlRt.bars[1].cols[960]?.fx?.[1]?.grace ? (xmlRt.bars[1].cols[960].fx[1].grace.placement || 'beforeBeat') : 'MISSING',
        ],
        lenValSext,
        beforeMainErrMs: Math.abs(((mainBeforeS1?.at || 0) - b1Beat2) * 1000),
        graceBeforeEarlier: (graceBeforeS1?.at || 0) < b1Beat2 - 0.02,
        hitStopKept,
      };
    });
    assert.equal(codexA3A5A15.copiedStopsIsEmptyArr, true, 'A3: replaceTrackBarContent must preserve stops: []');
    assert.equal(codexA3A5A15.gpKeepRest, true, 'A3: GP7 RT must preserve keep-ring rest');
    assert.equal(codexA3A5A15.gpSustainedPastRest, true, 'A3: GP7 RT keep-ring rest must sustain audio');
    assert.deepEqual(codexA3A5A15.gpSextTuplets, [6, 6, 6, 6, 6, 6], 'A5: GP7 RT must preserve 6:4 sextuplets');
    assert.deepEqual(codexA3A5A15.gpMixedGrace, ['onBeat', 'beforeBeat'], 'A15: GP7 RT must preserve mixed chord grace placements');
    assert.equal(codexA3A5A15.xmlKeepRest, true, 'A3: MusicXML RT must preserve keep-ring rest');
    assert.equal(codexA3A5A15.xmlSustainedPastRest, true, 'A3: MusicXML RT keep-ring rest must sustain audio');
    assert.deepEqual(codexA3A5A15.xmlSextTuplets, [6, 6, 6, 6, 6, 6], 'A5: MusicXML RT must preserve 6:4 sextuplets');
    assert.deepEqual(codexA3A5A15.xmlMixedGrace, ['onBeat', 'beforeBeat'], 'A15: MusicXML RT must preserve mixed chord grace placements');
    assert.equal(codexA3A5A15.lenValSext, '160:6', 'B4: #length must distinguish sextuplet 160:6 from triplet 160');
    assert(codexA3A5A15.beforeMainErrMs <= 0.5, `A8: beforeBeat main note must land on beat within 0.5ms, got ${codexA3A5A15.beforeMainErrMs.toFixed(3)}ms`);
    assert.equal(codexA3A5A15.graceBeforeEarlier, true);
    assert.equal(codexA3A5A15.hitStopKept, true, 'A3: hit-only Silent Stop must survive duration resize');

    // 12b2. Codex Round-2 P1-1..P1-6 & P2-1..P2-3 regressions
    await resetBlankScore(p => {
      p.resonate = true;
      p.bpm = p.base = 120;
      p.human = 0;
      // Bar 0: note at 0, keep-ring rest at 960, ordinary stopping rest at 1920 (stops: [1920]) + mid-bar Capo 14 at 2880
      const b0 = p.bars[0];
      b0.cols[0] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: { 0: { grace: { fret: 3, kind: 'hp', durTicks: 120 } } } };
      b0.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: true, tie: false },
        { x: 1920, len: 960, den: 4, dots: 0, tuplet: 0, rest: true, tie: false },
      ];
      b0.stops = [1920];
      b0.capoChanges = [[2880, 14]];
      // Bar 1: note at 0, keep-ring rest + golpe at 960 (stops: [])
      const b1 = p.bars[1];
      b1.cols[0] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: {} };
      b1.rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: true, tie: false },
      ];
      b1.sfx = [[960, 'golpe', 84, 0, 0]];
      b1.stops = [];
    });
    const codexR2 = await page.evaluate(() => {
      // P1-3: Adjacent keep-ring rest (960) + stopping rest (1920) preserves stop at 1920 in GP7 & MusicXML RT!
      const gpAdj = fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGPBytes(project), new alphaTab.Settings()), { name: 'gp-adj' });
      const xmlAdj = fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(exportMusicXML(project)), new alphaTab.Settings()), { name: 'xml-adj' });
      const gpStopAt1920 = !!(gpAdj.bars[0].stops?.includes(1920) && !gpAdj.bars[0].stops?.includes(960));
      const xmlStopAt1920 = !!(xmlAdj.bars[0].stops?.includes(1920) && !xmlAdj.bars[0].stops?.includes(960));
      // P1-4: Golpe on keep-ring rest (Bar 1 tick 960) does NOT create a stop in MusicXML RT!
      const xmlGolpeKeep = Array.isArray(xmlAdj.bars[1].stops) && !xmlAdj.bars[1].stops.includes(960);

      // P1-1: Opening mid-bar Capo 14 and clicking Apply without edits preserves 14 (not clamped to 12)!
      selectCell(0, 2880, 0);
      document.querySelector('#gtpPalette [data-gtp-act="bar:capo"]').click();
      document.getElementById('ok').click();
      const capo14Preserved = project.bars[0].capoChanges?.find(([tx]) => tx === 2880)?.[1];

      // P1-1 (Spider): Mid-bar spider capo [14,0,0,0,0,0] editing ONLY string 2 -> 2 preserves 14 on string 1!
      project.bars[0].capoChanges = [[960, [14, 0, 0, 0, 0, 0]]];
      syncActiveTrack(project);
      selectCell(0, 960, 0);
      document.querySelector('#gtpPalette [data-gtp-act="bar:capo"]').click();
      const s2Inp = document.querySelector('#gtpBarSpiderRoot [data-fret-s="1"]');
      s2Inp.value = '2';
      s2Inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('ok').click();
      const spiderCapo14Preserved = project.bars[0].capoChanges?.find(([tx]) => tx === 960)?.[1];

      // P2-1: Hidden beat-scope Keep Pitch must NOT shift frets even if checkbox was left checked!
      project.bars[0].cols[960] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: { 0: { grace: { fret: 3, kind: 'hp', durTicks: 120 } } } };
      project.bars[0].capoChanges = [];
      syncActiveTrack(project);
      selectCell(0, 960, 0);
      document.querySelector('#gtpPalette [data-gtp-act="bar:capo"]').click();
      document.getElementById('gtpCapoKeepPitch').checked = true;
      document.querySelector('#gtpBarCapoTabs [data-bar-mode="uniform"]').click();
      const uniBeatR = document.getElementById('gtpBarUniRange');
      uniBeatR.value = '2';
      uniBeatR.dispatchEvent(new Event('input'));
      document.getElementById('ok').click();
      const beatScopeKeepIgnored = {
        main: project.bars[0].cols[960].f[0],
        grace: project.bars[0].cols[960].fx?.[0]?.grace?.fret,
        capo: project.bars[0].capoChanges?.find(([tx]) => tx === 960)?.[1],
      };
      delete project.bars[0].cols[960];
      project.bars[0].capoChanges = [[2880, 14]];
      syncActiveTrack(project);

      // P1-2: Keep Pitch changing Bar 0 capo 0 -> 2 shifts BOTH main fret (5->3) AND grace fret (3->1)!
      selectCell(0, 0, 0);
      document.querySelector('#gtpPalette [data-gtp-act="bar:capo"]').click();
      document.querySelector('#gtpBarCapoTabs [data-bar-mode="uniform"]').click();
      const uniR = document.getElementById('gtpBarUniRange');
      uniR.value = '2';
      uniR.dispatchEvent(new Event('input'));
      document.getElementById('gtpCapoKeepPitch').checked = true;
      document.getElementById('ok').click();
      const keptMainFret = project.bars[0].cols[0].f[0];
      const keptGraceFret = project.bars[0].cols[0].fx?.[0]?.grace?.fret;

      // P1-2 (Overflow < 0): Raising capo 2 -> 4 with grace fret 1 must abort cleanly without changing capo or frets!
      document.querySelector('#gtpPalette [data-gtp-act="bar:capo"]').click();
      const uniLowR = document.getElementById('gtpBarUniRange');
      uniLowR.value = '4';
      uniLowR.dispatchEvent(new Event('input'));
      document.getElementById('gtpCapoKeepPitch').checked = true;
      document.getElementById('ok').click();
      const graceUnderflowAborted = {
        capo: project.bars[0].capo,
        main: project.bars[0].cols[0].f[0],
        grace: project.bars[0].cols[0].fx?.[0]?.grace?.fret,
      };

      // P1-2 (Overflow > 36): Lowering capo 2 -> 0 with grace fret 36 must abort cleanly without changing capo or frets!
      project.bars[0].cols[0].fx[0].grace.fret = 36;
      syncActiveTrack(project);
      document.querySelector('#gtpPalette [data-gtp-act="bar:capo"]').click();
      const uniHighR = document.getElementById('gtpBarUniRange');
      uniHighR.value = '0';
      uniHighR.dispatchEvent(new Event('input'));
      document.getElementById('gtpCapoKeepPitch').checked = true;
      document.getElementById('ok').click();
      const graceOverflowAborted = {
        capo: project.bars[0].capo,
        main: project.bars[0].cols[0].f[0],
        grace: project.bars[0].cols[0].fx?.[0]?.grace?.fret,
      };

      // P1-5 & P1-6: Armed 16th sextuplet (6:4) on empty slot + PM hit writes tuplet=6, and BOTH MusicXML percussion AND GP7 inline companion percussion preserve 6:4!
      const pInline = JSON.parse(JSON.stringify(window.__blankSeed));
      pInline.bars.length = 1;
      const ib = pInline.bars[0];
      ib.cols = { 0: { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: {} } };
      ib.rhythm = [];
      ib.hits = [];
      for (let k = 0; k < 6; k++) {
        ib.hits.push([k * 160, 78, 'pm']);
        writeBeat(ib, k * 160, 160, false, false, { tuplet: 6 });
      }
      pInline.withBody = true;
      pInline.tracks[0].bars = pInline.bars;
      const gpInlineScore = alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGPBytes(pInline), new alphaTab.Settings());
      const gpInlinePercTrack = gpInlineScore.tracks.find(t => t.staves?.[0]?.isPercussion);
      const gpInlinePercSextBeats = (gpInlinePercTrack?.staves?.[0]?.bars?.[0]?.voices?.[0]?.beats || [])
        .filter(bt => bt.tupletNumerator === 6 && bt.tupletDenominator === 4).length;

      const pPerc = JSON.parse(JSON.stringify(window.__blankSeed));
      pPerc.bars.length = 1;
      const pb = pPerc.bars[0];
      pb.cols = {}; pb.rhythm = []; pb.hits = []; pb.sfx = []; pb.tempo = [];
      pPerc.tracks[0].kind = 'percussion';
      pPerc.tracks[0].bars = pPerc.bars;
      pPerc.withBody = true;
      replace(pPerc);
      selectCell(0, 0, 0);
      document.querySelector('#gtpPalette [data-gtp-act="dur:240"]').click();
      document.querySelector('#gtpPalette [data-gtp-act="triplet"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="2"]')?.click(); // arm 6:4 (160 ticks)
      document.querySelector('#gtpPalette [data-gtp-act="pm"]').click();
      const armedPmTuplet = project.bars[0].rhythm.find(r => r.x === 0)?.tuplet;
      for (let k = 1; k < 6; k++) {
        project.bars[0].hits.push([k * 160, 78, 'pm']);
        writeBeat(project.bars[0], k * 160, 160, false, false, { tuplet: 6 });
      }
      const xmlPercStr = exportMusicXML(project);
      const xmlPercSextCount = (xmlPercStr.match(/<actual-notes>6<\/actual-notes>/g) || []).length;

      return {
        gpStopAt1920, xmlStopAt1920, xmlGolpeKeep, capo14Preserved, spiderCapo14Preserved,
        beatScopeKeepIgnored, keptMainFret, keptGraceFret, graceUnderflowAborted, graceOverflowAborted,
        gpInlinePercSextBeats, armedPmTuplet, xmlPercSextCount,
      };
    });
    assert.equal(codexR2.gpStopAt1920, true, 'P1-3: GP7 RT must preserve stopping rest at 1920 after keep-ring rest at 960');
    assert.equal(codexR2.xmlStopAt1920, true, 'P1-3: MusicXML RT must preserve stopping rest at 1920 after keep-ring rest at 960');
    assert.equal(codexR2.xmlGolpeKeep, true, 'P1-4: MusicXML RT must preserve keep-ring rest when golpe is present');
    assert.equal(codexR2.capo14Preserved, 14, 'P1-1: Unedited Capo 14 must not be clamped to 12');
    assert.deepEqual(codexR2.spiderCapo14Preserved, [14, 2, 0, 0, 0, 0], 'P1-1: Spider capo editing string 2 must preserve untouched fret 14 on string 1');
    assert.deepEqual(codexR2.beatScopeKeepIgnored, { main: 5, grace: 3, capo: 2 }, 'P2-1: Hidden beat-scope Keep Pitch must not shift frets');
    assert.equal(codexR2.keptMainFret, 3, 'P1-2: Keep Pitch must shift main fret 5 -> 3');
    assert.equal(codexR2.keptGraceFret, 1, 'P1-2: Keep Pitch must also shift grace fret 3 -> 1');
    assert.deepEqual(codexR2.graceUnderflowAborted, { capo: 2, main: 3, grace: 1 }, 'P1-2: Keep Pitch must reject grace-fret < 0 overflow without mutating');
    assert.deepEqual(codexR2.graceOverflowAborted, { capo: 2, main: 3, grace: 36 }, 'P1-2: Keep Pitch must reject grace-fret > 36 overflow without mutating');
    assert.equal(codexR2.gpInlinePercSextBeats, 6, `P1-6: GP7 inline companion percussion must emit 6 sextuplets, got ${codexR2.gpInlinePercSextBeats}`);
    assert.equal(codexR2.armedPmTuplet, 6, 'P1-5: Armed 6:4 sextuplet must write tuplet: 6 on empty-beat PM hit');
    assert.equal(codexR2.xmlPercSextCount, 6, `P1-6: MusicXML percussion export must emit 6 sextuplets, got ${codexR2.xmlPercSextCount}`);

    // 12c. A9 (blank bar + annotation keeps 8 clickable slots) + A13 (#ah on A.H. +7 toggles off) + A14 (graceSlide+pickup) + A17 (fret 0 outDown) + A7/B2 (Auto-Step past quarter note)
    await resetBlankScore(p => {
      p.bars[0].annotations = { 960: 'dolce' };
      p.bars[1].cols[0] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: { 0: { pitch: 88, harmonicType: 2, touch: 12 } } };
      p.bars[1].cols[960] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: {} };
      p.bars[1].rhythm = [
        { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
    });
    const codexA9A13A17 = await page.evaluate(() => {
      // A9: Bar 0 has ONLY annotation at 960 -> must still render 8 clickable beat slots at step=480!
      const bar0Slots = document.querySelectorAll('.scBeatTarget[data-sc-beat^="0:0:"]').length;

      // A4: Arm 16th sextuplet (6:4) on an empty beat, then insert note -> must record tuplet: 6!
      selectCell(0, 0, 0);
      document.querySelector('#gtpPalette [data-gtp-act="dur:240"]').click();
      const tripBtn = document.querySelector('#gtpPalette [data-gtp-act="triplet"]');
      tripBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="2"]')?.click(); // 6:4
      put(5);
      const emptyBeatSextTuplet = project.bars[0].rhythm.find(r => r.x === 0)?.tuplet;

      // A6: 200-char annotation survives openBeatTextDialog untouched!
      const long200 = 'A'.repeat(200);
      document.getElementById('beatTextBtn').click();
      document.getElementById('gtpBeatTextInput').value = long200;
      document.getElementById('ok').click();
      const saved200Len = (project.bars[0].annotations?.[0] || '').length;

      // A13: Clicking #ah on A.H. +7 note (pitch=88, touch=12) must cleanly turn A.H. OFF!
      selectCell(1, 0, 0);
      document.getElementById('ah').click();
      const ahPitchAfterOff = project.bars[1].cols[0].fx?.[0]?.pitch ?? null;

      // A14: graceSlide + motion='pickup' produces lighter gain and tightened travelMs vs plain pickup
      project.bars[1].cols[0].fx = { 0: { slide: 2, slideLegato: true, motion: 'pickup' } };
      project.bars[1].cols[960].f[0] = 7;
      project.bars[1].cols[960].fx = { 0: { glideIn: true } };
      const tm14 = timing(project);
      const b1StartSec = tm14.at(tm14.bars[1].tick);
      const evPlainPickup = performanceNotes(project, tm14, 0).find(e => e.s === 0 && e.f === 5 && e.at >= b1StartSec - 0.05);
      project.bars[1].cols[0].graceSlide = true;
      const evGracePickup = performanceNotes(project, tm14, 0).find(e => e.s === 0 && e.f === 5 && e.at >= b1StartSec - 0.05);
      delete project.bars[1].cols[0].graceSlide;
      project.bars[1].cols[960].f[0] = 0;
      project.bars[1].cols[960].fx = {};

      // A17: On open string (fret 0), slideOut variant menu disables outDown!
      selectCell(1, 960, 0);
      const soBtn = document.querySelector('#gtpPalette [data-gtp-act="slideOut"]');
      soBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      const outDownDisabled = !!document.querySelector('#gtpVariantMenu [data-var-idx="0"]')?.disabled;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      // P2-2: At fret 36, Shift-click slideOut must NOT cycle into outUp (clears from outDown instead, and variant menu disables outUp)
      project.bars[1].cols[960].f[0] = 36;
      syncActiveTrack(project);
      selectCell(1, 960, 0);
      soBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      const outUpDisabledAt36 = !!document.querySelector('#gtpVariantMenu [data-var-idx="1"]')?.disabled;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      soBtn.click(); // sets outDown
      const slideOutAt36First = project.bars[1].cols[960].fx?.[0]?.slide;
      soBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true })); // must clear, NOT outUp!
      const slideOutAt36AfterShift = project.bars[1].cols[960].fx?.[0]?.exit ?? false;
      project.bars[1].cols[960].f[0] = 0;
      project.bars[1].cols[960].fx = {};
      syncActiveTrack(project);

      // A7/B2: Auto-Step on a 960-tick quarter note steps directly to tick 960 (not 480) without cancelling previewSerial!
      selectCell(1, 0, 0);
      if (!document.getElementById('write').classList.contains('on')) document.getElementById('write').click();
      if (!document.getElementById('neckAutoStep').classList.contains('on')) document.getElementById('neckAutoStep').click();
      document.getElementById('f0_5').click(); // toggle off fret 5
      const serialBeforeWrite = previewSerial;
      document.getElementById('f0_7').click(); // write fret 7 -> audition increments serial by 1, Auto-Step must NOT increment it again!
      const serialDeltaAutoStep = previewSerial - serialBeforeWrite;
      const xAfterQuarterAutoStep = pos.x;

      // B1/B5: Capo 9 in 24+ mode extends to physical fret 33 (rel 24) and keeps top fret cell >= 22px wide (both focused & unfocused!)
      project.capo = 9;
      if (project.tracks?.[0]) project.tracks[0].capo = 9;
      setFrets(24);
      const maxCapo9Phys = Math.max(...[...document.querySelectorAll('#neck button[id^="f0_"]')].map(b => Number(b.id.split('_')[1])));
      const topCellW = document.getElementById('f0_' + maxCapo9Phys)?.getBoundingClientRect().width || 0;
      document.getElementById('neckCapoFocus')?.click(); // unfocused full neck
      const topCellUnfocusedW = document.getElementById('f0_' + maxCapo9Phys)?.getBoundingClientRect().width || 0;
      document.getElementById('neckCapoFocus')?.click(); // restore focus

      return {
        bar0Slots, emptyBeatSextTuplet, saved200Len, ahPitchAfterOff,
        gracePickupGainDiff: (evPlainPickup?.gain || 0) - (evGracePickup?.gain || 0),
        outDownDisabled, outUpDisabledAt36, slideOutAt36First, slideOutAt36AfterShift,
        serialDeltaAutoStep, xAfterQuarterAutoStep,
        maxCapo9Phys, topCellW, topCellUnfocusedW,
      };
    });
    assert(codexA9A13A17.bar0Slots >= 8, `A9: Blank bar with standalone annotation must retain >=8 clickable slots, got ${codexA9A13A17.bar0Slots}`);
    assert.equal(codexA9A13A17.emptyBeatSextTuplet, 6, 'A4: Armed sextuplet (6:4) on empty beat must write tuplet: 6');
    assert.equal(codexA9A13A17.saved200Len, 200, 'A6: Beat text dialog must preserve full 200-char annotations');
    assert.equal(codexA9A13A17.ahPitchAfterOff, null, 'A13: Inspector #ah click on A.H. +7 must remove harmonic instead of changing to +12');
    assert(codexA9A13A17.gracePickupGainDiff > 0.0001, `A14: graceSlide+pickup must audibly lower gain vs plain pickup (diff=${codexA9A13A17.gracePickupGainDiff})`);
    assert.equal(codexA9A13A17.outDownDisabled, true, 'A17: slideOut outDown must be disabled on open string fret 0');
    assert.equal(codexA9A13A17.outUpDisabledAt36, true, 'P2-2: slideOut outUp must be disabled at fret 36');
    assert(codexA9A13A17.slideOutAt36First < 0, `P2-2: first slideOut click at fret 36 should set outDown (<0), got ${codexA9A13A17.slideOutAt36First}`);
    assert.equal(codexA9A13A17.slideOutAt36AfterShift, false, 'P2-2: Shift-click slideOut at fret 36 must clear instead of setting illegal outUp');
    assert.equal(codexA9A13A17.serialDeltaAutoStep, 2, `A7: Auto-Step must NOT cancel audition via halt() (expected checkpoint+audition=2, got ${codexA9A13A17.serialDeltaAutoStep})`);
    assert.equal(codexA9A13A17.xAfterQuarterAutoStep, 960, `B2: Auto-Step on 960-tick quarter note must advance to tick 960, got ${codexA9A13A17.xAfterQuarterAutoStep}`);
    assert(codexA9A13A17.maxCapo9Phys >= 33, `B1: Capo 9 in 24+ mode must reach physical fret >=33 (rel 24), got ${codexA9A13A17.maxCapo9Phys}`);
    assert(codexA9A13A17.topCellW >= 22, `B5: Focused top fret cell width under Capo 9 must be >=22px, got ${codexA9A13A17.topCellW.toFixed(1)}px`);
    assert(codexA9A13A17.topCellUnfocusedW >= 22, `B5: Unfocused top fret cell width under Capo 9 must be >=22px, got ${codexA9A13A17.topCellUnfocusedW.toFixed(1)}px`);
    console.log(`  PASS  [12] All Codex Dual-Lens regressions (Capo 9 max=${codexA9A13A17.maxCapo9Phys}f, topCell=${codexA9A13A17.topCellW.toFixed(1)}px / unfocused=${codexA9A13A17.topCellUnfocusedW.toFixed(1)}px)`);

    assert.equal(pageErrors.length, 0, `Uncaught page errors:\n${pageErrors.join('\n')}`);
    console.log('ALL TECHNIQUE EDITING COMPLETENESS & CAPO FRETBOARD TESTS PASSED.');
    await ctx.close();
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
