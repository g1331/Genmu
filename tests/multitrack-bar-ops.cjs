#!/usr/bin/env node
'use strict';

// Real-browser Playwright verification suite for multi-track bar operations:
//   1. Exact user repro: 8-bar 3-track project, lead bars 2-3 Ctrl+X -> Ctrl+V
//      must preserve accompaniment [1..8] and percussion [60..67] intact.
//   2. Master-bar structural insert, duplicate, delete, and splice at middle indices
//      must shift ALL tracks cleanly at the exact index (preserving notes, hits,
//      tempo, time signature, section, repeats, endings, capo, and techniques).
//   3. columns.js spliceColumn() overflow, studio.js clipboardBars(), beat-level
//      auto-overflow paste, time-signature shrink, and percussion-track cut/paste.
//   4. Full Undo / Redo restoration across ALL 3 tracks after every operation.

const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

(async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ offline: true, locale: 'zh-CN', viewport: { width: 1360, height: 840 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('net: ' + r.url()); });

    await page.goto(standaloneUrl(), { timeout: 120000 });
    await page.click('#editView');
    await page.waitForSelector('#scoreViewport .scSvg');

    const setupThreeTrack = () => {
      const p = blank();
      p.title = 'MultiTrack Bar Ops Test';
      p.bpm = p.base = 96;
      p.bars = Array.from({ length: 8 }, (_, idx) => {
        const b = bar(4, 4);
        b.cols[0] = { ...column('pick', 80), f: [10 + idx, null, null, null, null, null], fx: { 0: { len: 3840 } } };
        writeBeat(b, 0, 3840);
        return b;
      });
      // Add cross-bar slide from Bar 1 -> Bar 2 to verify boundary unlinking on cut
      p.bars[0].cols[0].fx[0].slide = 1;
      p.bars[0].cols[0].fx[0].slideLegato = true;
      p.bars[1].cols[0].fx[0].glideIn = true;
      // Add master timeline markers on Bar 6 (index 5)
      p.bars[5].section = 'B';
      p.bars[5].tempo = [[0, 112]];
      p.bars[5].repeatStart = true;
      syncActiveTrack(p);

      const accompBars = Array.from({ length: 8 }, (_, idx) => {
        const b = bar(4, 4);
        b.cols[0] = { ...column('pick', 75), f: [idx + 1, null, null, null, null, null], fx: { 0: { len: 3840 } } };
        writeBeat(b, 0, 3840);
        return b;
      });
      accompBars[2].capo = 4;
      accompBars[2].cols[0].fx[0].vib = true;
      addTrack(p, 'guitar', { name: 'Accompaniment', bars: accompBars, select: false });

      const percBars = Array.from({ length: 8 }, (_, idx) => {
        const b = bar(4, 4);
        b.hits = [[0, 60 + idx, 'pm', 2, 0]];
        return b;
      });
      addTrack(p, 'percussion', { name: 'Percussion', bars: percBars, select: false });

      selectTrack(p, 0);
      replace(p);
      return JSON.stringify(project);
    };

    const readState = () => {
      validate(clone(project));
      return {
        barCount: project.bars.length,
        trackCounts: project.tracks.map(t => t.bars.length),
        activeTrack: project.activeTrack,
        lead: project.tracks[0].bars.map(b => b.cols[0]?.f?.[0] ?? null),
        accomp: project.tracks[1].bars.map(b => b.cols[0]?.f?.[0] ?? null),
        perc: project.tracks[2].bars.map(b => b.hits?.[0]?.[1] ?? null),
        region: region ? { ...region } : null,
        pos: { ...pos },
        undoLen: undo.length,
        redoLen: redo.length,
        json: JSON.stringify(project),
      };
    };

    // =========================================================================
    // 1. Exact User Repro: 8-bar 3-track, lead bars 2-3 Ctrl+X -> Ctrl+V
    // =========================================================================
    const initJson1 = await page.evaluate(setupThreeTrack);
    let st = await page.evaluate(readState);
    assert.deepEqual(st.trackCounts, [8, 8, 8]);
    assert.deepEqual(st.lead, [10, 11, 12, 13, 14, 15, 16, 17]);
    assert.deepEqual(st.accomp, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(st.perc, [60, 61, 62, 63, 64, 65, 66, 67]);

    // Select Lead bars 2 & 3 (0-indexed [1, 3)) and press Ctrl+X
    await page.evaluate(() => { setRegion({ lo: 1, hi: 3 }); selectCell(1, 0, 0); });
    await page.keyboard.press('Control+x');
    const afterCut = await page.evaluate(readState);
    assert.deepEqual(afterCut.trackCounts, [8, 8, 8], 'Ctrl+X on one track must keep 8 master bars');
    assert.deepEqual(afterCut.lead, [10, null, null, 13, 14, 15, 16, 17], 'Lead bars 2-3 must be cleared');
    assert.deepEqual(afterCut.accomp, [1, 2, 3, 4, 5, 6, 7, 8], 'Accompaniment frets must remain [1..8] after Ctrl+X');
    assert.deepEqual(afterCut.perc, [60, 61, 62, 63, 64, 65, 66, 67], 'Percussion velocities must remain [60..67] after Ctrl+X');
    // Boundary slide from Bar 1 -> Bar 2 must be cleanly unlinked when Bar 2 is cut
    assert.equal(await page.evaluate(() => !!project.tracks[0].bars[0].cols[0].fx[0].slide), false, 'Dangling cross-bar slide into cut bar must be unlinked');

    // Immediately press Ctrl+V (pastes back onto bars 2-3)
    await page.keyboard.press('Control+v');
    const afterPasteBack = await page.evaluate(readState);
    assert.deepEqual(afterPasteBack.trackCounts, [8, 8, 8]);
    assert.deepEqual(afterPasteBack.lead, [10, 11, 12, 13, 14, 15, 16, 17], 'Ctrl+V must restore lead bars 2-3');
    assert.deepEqual(afterPasteBack.accomp, [1, 2, 3, 4, 5, 6, 7, 8], 'Accompaniment must STILL be [1..8] after Ctrl+X -> Ctrl+V');
    assert.deepEqual(afterPasteBack.perc, [60, 61, 62, 63, 64, 65, 66, 67], 'Percussion must STILL be [60..67] after Ctrl+X -> Ctrl+V');
    assert.deepEqual(afterPasteBack.region, { lo: 1, hi: 3 });

    // Move to Bar 6 (index 5, which has section 'B', tempo 112, repeatStart) and paste!
    await page.evaluate(() => { setRegion(null); selectCell(5, 0, 0); });
    await page.keyboard.press('Control+v');
    const afterPasteBar6 = await page.evaluate(readState);
    assert.deepEqual(afterPasteBar6.trackCounts, [8, 8, 8]);
    assert.deepEqual(afterPasteBar6.lead, [10, 11, 12, 13, 14, 11, 12, 17], 'Lead bars 6-7 must receive pasted frets 11, 12');
    assert.deepEqual(afterPasteBar6.accomp, [1, 2, 3, 4, 5, 6, 7, 8], 'Accompaniment untouched when pasting onto Bar 6');
    assert.deepEqual(afterPasteBar6.perc, [60, 61, 62, 63, 64, 65, 66, 67], 'Percussion untouched when pasting onto Bar 6');
    const bar6Meta = await page.evaluate(() => ({
      section: project.tracks[0].bars[5].section,
      tempo: project.tracks[0].bars[5].tempo,
      repeatStart: project.tracks[0].bars[5].repeatStart,
      accompCapo: project.tracks[1].bars[2].capo,
      accompVib: project.tracks[1].bars[2].cols[0].fx[0].vib,
    }));
    assert.deepEqual(bar6Meta, { section: 'B', tempo: [[0, 112]], repeatStart: true, accompCapo: 4, accompVib: true }, 'Master markers & other track capo/fx must survive single-track bar paste');

    // Paste past end of song (at Bar 8, index 7 -> grows all 3 tracks to 9 bars)
    await page.evaluate(() => { setRegion(null); selectCell(7, 0, 0); });
    await page.keyboard.press('Control+v');
    const afterPasteOverflow = await page.evaluate(readState);
    assert.deepEqual(afterPasteOverflow.trackCounts, [9, 9, 9], 'Pasting past end must grow all 3 tracks to 9 bars');
    assert.deepEqual(afterPasteOverflow.lead, [10, 11, 12, 13, 14, 11, 12, 11, 12]);
    assert.deepEqual(afterPasteOverflow.accomp, [1, 2, 3, 4, 5, 6, 7, 8, null], 'Accompaniment bars 1..8 preserved, blank bar 9 appended');
    assert.deepEqual(afterPasteOverflow.perc, [60, 61, 62, 63, 64, 65, 66, 67, null], 'Percussion bars 1..8 preserved, blank bar 9 appended');

    // Undo all 4 edits (overflow paste -> bar6 paste -> pasteBack -> cut) & Redo!
    for (let u = 0; u < 4; u++) await page.keyboard.press('Control+z');
    const afterUndoAll1 = await page.evaluate(readState);
    assert.equal(afterUndoAll1.json, initJson1, 'Undo x4 must restore exact pre-cut 3-track project');
    await page.keyboard.press('Control+y'); // redo cut
    const afterRedoCut = await page.evaluate(readState);
    assert.deepEqual(afterRedoCut.lead, [10, null, null, 13, 14, 15, 16, 17]);
    assert.deepEqual(afterRedoCut.accomp, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(afterRedoCut.perc, [60, 61, 62, 63, 64, 65, 66, 67]);
    await page.keyboard.press('Control+y'); // redo paste back
    const afterRedoPaste = await page.evaluate(readState);
    assert.deepEqual(afterRedoPaste.lead, [10, 11, 12, 13, 14, 15, 16, 17]);
    assert.deepEqual(afterRedoPaste.accomp, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(afterRedoPaste.perc, [60, 61, 62, 63, 64, 65, 66, 67]);
    console.log('1. Exact repro (Ctrl+X -> Ctrl+V, paste bar 6, paste overflow, undo/redo) OK');

    // =========================================================================
    // 2. Master-bar structural Insert, Duplicate, Delete & Splice at middle index
    // =========================================================================
    await page.evaluate(() => {
      const p = blank();
      p.title = 'Structural Ops 3-Track';
      p.bpm = p.base = 100;
      p.bars = Array.from({ length: 8 }, (_, idx) => {
        const b = idx === 2 ? bar(3, 4) : bar(4, 4);
        b.cols[0] = { ...column('pick', 80), f: [10 + idx, null, null, null, null, null], fx: { 0: { len: b.len } } };
        writeBeat(b, 0, b.len);
        return b;
      });
      p.bars[2].section = 'Chorus';
      p.bars[2].tempo = [[0, 124]];
      p.bars[2].repeatStart = true;
      p.bars[2].ending = '1';
      p.bars[3].repeatEnd = 2;
      syncActiveTrack(p);

      const accompBars = Array.from({ length: 8 }, (_, idx) => {
        const b = idx === 2 ? bar(3, 4) : bar(4, 4);
        b.cols[0] = { ...column('pick', 75), f: [idx + 1, null, null, null, null, null], fx: { 0: { len: b.len } } };
        writeBeat(b, 0, b.len);
        return b;
      });
      accompBars[2].capo = 5;
      accompBars[2].cols[0].fx[0].vib = true;
      accompBars[2].cols[0].fx[0].harmonicType = 1;
      accompBars[2].cols[0].fx[0].pitch = 76;
      addTrack(p, 'guitar', { name: 'Accompaniment', bars: accompBars, select: false });

      const percBars = Array.from({ length: 8 }, (_, idx) => {
        const b = idx === 2 ? bar(3, 4) : bar(4, 4);
        b.hits = idx === 2
          ? [[0, 62, 'pm', 2, 0], [960, 74, 'slap', 3, 1]]
          : [[0, 60 + idx, 'pm', 2, 0]];
        return b;
      });
      addTrack(p, 'percussion', { name: 'Percussion', bars: percBars, select: false });
      selectTrack(p, 0);
      replace(p);
    });
    const initJson2 = await page.evaluate(() => JSON.stringify(project));

    // 2a. Insert blank master bar before Bar 3 (cursor on Bar 2 -> #add inserts at index 2)
    await page.evaluate(() => { selectCell(1, 0, 0); $('add').click(); });
    const afterIns = await page.evaluate(readState);
    assert.deepEqual(afterIns.trackCounts, [9, 9, 9]);
    assert.deepEqual(afterIns.lead, [10, 11, null, 12, 13, 14, 15, 16, 17]);
    assert.deepEqual(afterIns.accomp, [1, 2, null, 3, 4, 5, 6, 7, 8], 'Insert before Bar 3 must shift accomp [1,2,null,3..8]');
    assert.deepEqual(afterIns.perc, [60, 61, null, 62, 63, 64, 65, 66, 67], 'Insert before Bar 3 must shift perc [60,61,null,62..67]');

    const shiftedBar3 = await page.evaluate(() => ({
      newBar2: { n: project.tracks[1].bars[2].n, d: project.tracks[1].bars[2].d, section: project.tracks[1].bars[2].section ?? null, tempo: project.tracks[1].bars[2].tempo },
      leadBar3: { n: project.tracks[0].bars[3].n, d: project.tracks[0].bars[3].d, section: project.tracks[0].bars[3].section, tempo: project.tracks[0].bars[3].tempo, repeatStart: project.tracks[0].bars[3].repeatStart, ending: project.tracks[0].bars[3].ending },
      accompBar3: { n: project.tracks[1].bars[3].n, d: project.tracks[1].bars[3].d, capo: project.tracks[1].bars[3].capo, vib: project.tracks[1].bars[3].cols[0].fx[0].vib, pitch: project.tracks[1].bars[3].cols[0].fx[0].pitch },
      percBar3Hits: project.tracks[2].bars[3].hits,
      bar4RepeatEnd: project.tracks[1].bars[4].repeatEnd,
    }));
    assert.deepEqual(shiftedBar3.newBar2, { n: 4, d: 4, section: null, tempo: [] }, 'Inserted blank bar inherits Bar 2 meter 4/4 without markers');
    assert.deepEqual(shiftedBar3.leadBar3, { n: 3, d: 4, section: 'Chorus', tempo: [[0, 124]], repeatStart: true, ending: '1' }, 'Old Bar 3 master markers preserved at index 3');
    assert.deepEqual(shiftedBar3.accompBar3, { n: 3, d: 4, capo: 5, vib: true, pitch: 76 }, 'Accomp capo & techniques preserved at index 3');
    assert.deepEqual(shiftedBar3.percBar3Hits, [[0, 62, 'pm', 2, 0], [960, 74, 'slap', 3, 1]], 'Percussion dual hits preserved at index 3');
    assert.equal(shiftedBar3.bar4RepeatEnd, 2, 'Bar 4 repeatEnd shifted cleanly to index 4');

    // 2b. Duplicate Bar 4 (index 3, the 3/4 Chorus bar) via #copy
    await page.evaluate(() => { selectCell(3, 0, 0); $('copy').click(); });
    const afterDup = await page.evaluate(readState);
    assert.deepEqual(afterDup.trackCounts, [10, 10, 10]);
    assert.deepEqual(afterDup.accomp, [1, 2, null, 3, 3, 4, 5, 6, 7, 8], 'Duplicate Bar 4 must duplicate across ALL tracks');
    assert.deepEqual(afterDup.perc, [60, 61, null, 62, 62, 63, 64, 65, 66, 67]);
    assert.equal(await page.evaluate(() => project.tracks[1].bars[4].n), 3, 'Duplicated bar keeps 3/4 meter across all tracks');
    assert.equal(await page.evaluate(() => project.tracks[1].bars[4].capo), 5, 'Duplicated bar keeps accomp capo');

    // 2c. Delete Bar 2 (index 1) via #trash -> must remove index 1 on ALL tracks (NOT tail!)
    await page.evaluate(() => { selectCell(1, 0, 0); $('trash').click(); });
    const afterDel = await page.evaluate(readState);
    assert.deepEqual(afterDel.trackCounts, [9, 9, 9]);
    assert.deepEqual(afterDel.lead, [10, null, 12, 12, 13, 14, 15, 16, 17]);
    assert.deepEqual(afterDel.accomp, [1, null, 3, 3, 4, 5, 6, 7, 8], 'Delete Bar 2 must remove index 1 across ALL tracks');
    assert.deepEqual(afterDel.perc, [60, null, 62, 62, 63, 64, 65, 66, 67]);

    // 2d. Undo all 3 structural ops back to exact initial state, then verify delete Bar 2 cleanly
    for (let u = 0; u < 3; u++) await page.keyboard.press('Control+z');
    assert.equal((await page.evaluate(readState)).json, initJson2, 'Undo x3 must restore exact pre-structural 3-track project');

    await page.evaluate(() => { selectCell(1, 0, 0); $('trash').click(); });
    const afterCleanDel = await page.evaluate(readState);
    assert.deepEqual(afterCleanDel.accomp, [1, 3, 4, 5, 6, 7, 8], 'Deleting Bar 2 turns [1..8] into [1,3,4,5,6,7,8]');
    assert.deepEqual(afterCleanDel.perc, [60, 62, 63, 64, 65, 66, 67], 'Deleting Bar 2 turns [60..67] into [60,62..67]');
    await page.keyboard.press('Control+z');
    assert.equal((await page.evaluate(readState)).json, initJson2, 'Undo after delete restores exact 3-track state');
    await page.keyboard.press('Control+y');
    assert.deepEqual((await page.evaluate(readState)).accomp, [1, 3, 4, 5, 6, 7, 8], 'Redo after delete re-applies exact shift');
    console.log('2. Master-bar insert, duplicate, delete & undo/redo OK');

    // =========================================================================
    // 3a. columns.js spliceColumn(false) bar-full overflow at middle bar
    // =========================================================================
    const initJson3a = await page.evaluate(setupThreeTrack);
    await page.evaluate(() => { selectCell(1, 0, 0); spliceColumn(false); });
    await page.click('#ok');
    const afterSpliceOverflow = await page.evaluate(readState);
    assert.deepEqual(afterSpliceOverflow.trackCounts, [9, 9, 9], 'spliceColumn overflow must grow all 3 tracks to 9 bars');
    assert.deepEqual(afterSpliceOverflow.lead, [10, null, 11, 12, 13, 14, 15, 16, 17], 'Lead Bar 2 overflows fret 11 into new Bar 3');
    assert.deepEqual(afterSpliceOverflow.accomp, [1, 2, null, 3, 4, 5, 6, 7, 8], 'Accomp must insert blank at index 2 (NOT append at tail!)');
    assert.deepEqual(afterSpliceOverflow.perc, [60, 61, null, 62, 63, 64, 65, 66, 67], 'Percussion must insert blank at index 2 (NOT append at tail!)');
    assert.equal(await page.evaluate(() => project.tracks[1].bars[3].capo), 4, 'Accomp Bar 3 capo must shift cleanly to index 3');
    assert.equal(await page.evaluate(() => project.tracks[0].bars[6].section), 'B', 'Bar 6 section must shift cleanly to index 6');

    await page.keyboard.press('Control+z');
    assert.equal((await page.evaluate(readState)).json, initJson3a, 'Undo after spliceColumn overflow restores exact 3-track project');
    await page.keyboard.press('Control+y');
    assert.deepEqual((await page.evaluate(readState)).accomp, [1, 2, null, 3, 4, 5, 6, 7, 8], 'Redo after spliceColumn overflow preserves alignment');
    console.log('3a. columns.js spliceColumn() multi-track overflow + undo/redo OK');

    // =========================================================================
    // 3b. studio.js clipboardBars() (cut, copy, paste middle & paste overflow)
    // =========================================================================
    const initJson3b = await page.evaluate(setupThreeTrack);
    await page.evaluate(() => {
      setRegion({ lo: 1, hi: 3 });
      selectCell(1, 0, 0);
      clipboardBars('x');
    });
    const afterStudioCut = await page.evaluate(readState);
    assert.deepEqual(afterStudioCut.trackCounts, [8, 8, 8]);
    assert.deepEqual(afterStudioCut.lead, [10, null, null, 13, 14, 15, 16, 17]);
    assert.deepEqual(afterStudioCut.accomp, [1, 2, 3, 4, 5, 6, 7, 8], 'studio.js clipboardBars("x") must preserve accomp');
    assert.deepEqual(afterStudioCut.perc, [60, 61, 62, 63, 64, 65, 66, 67], 'studio.js clipboardBars("x") must preserve perc');

    await page.evaluate(() => { selectCell(4, 0, 0); clipboardBars('v'); });
    const afterStudioPasteMid = await page.evaluate(readState);
    assert.deepEqual(afterStudioPasteMid.trackCounts, [8, 8, 8]);
    assert.deepEqual(afterStudioPasteMid.lead, [10, null, null, 13, 11, 12, 16, 17]);
    assert.deepEqual(afterStudioPasteMid.accomp, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(afterStudioPasteMid.perc, [60, 61, 62, 63, 64, 65, 66, 67]);

    // Paste past end via clipboardBars('v')
    await page.evaluate(() => { setRegion(null); selectCell(7, 0, 0); clipboardBars('v'); });
    const afterStudioPasteEnd = await page.evaluate(readState);
    assert.deepEqual(afterStudioPasteEnd.trackCounts, [9, 9, 9]);
    assert.deepEqual(afterStudioPasteEnd.lead, [10, null, null, 13, 11, 12, 16, 11, 12]);
    assert.deepEqual(afterStudioPasteEnd.accomp, [1, 2, 3, 4, 5, 6, 7, 8, null]);
    assert.deepEqual(afterStudioPasteEnd.perc, [60, 61, 62, 63, 64, 65, 66, 67, null]);

    for (let u = 0; u < 3; u++) await page.keyboard.press('Control+z');
    assert.equal((await page.evaluate(readState)).json, initJson3b, 'Undo x3 after studio.js clipboardBars restores exact 3-track project');
    console.log('3b. studio.js clipboardBars() cut/paste/overflow + undo OK');

    // =========================================================================
    // 3c. GTPEditor beat-level auto-overflow paste at end of 3-track score
    // =========================================================================
    const initJson3c = await page.evaluate(setupThreeTrack);
    await page.evaluate(() => {
      // Write 3 eighth notes in Bar 1 at x=0, 480, 960
      const b0 = project.bars[0];
      b0.cols = {
        0: { ...column('pick', 80), f: [5, null, null, null, null, null], fx: { 0: { len: 480 } } },
        480: { ...column('pick', 80), f: [7, null, null, null, null, null], fx: { 0: { len: 480 } } },
        960: { ...column('pick', 80), f: [9, null, null, null, null, null], fx: { 0: { len: 480 } } },
      };
      b0.rhythm = [writtenBeat(0, 480), writtenBeat(480, 480), writtenBeat(960, 480)];
      syncActiveTrack(project);
      selectCell(0, 0, 0);
      GTPEditor.setSelection(window.__gtpHost, { anchor: { i: 0, x: 0 }, focus: { i: 0, x: 960 } });
      GTPEditor.copySelection(window.__gtpHost, false);
      GTPEditor.setSelection(window.__gtpHost, null);
      // Paste at Bar 8 x=3360 so beats at +480 and +960 overflow into Bar 9!
      selectCell(7, 3360, 0);
      GTPEditor.pasteSelection(window.__gtpHost);
    });
    const afterBeatOverflow = await page.evaluate(readState);
    assert.deepEqual(afterBeatOverflow.trackCounts, [9, 9, 9], 'Beat-level paste overflow must grow all 3 tracks cleanly');
    assert.deepEqual(afterBeatOverflow.accomp, [1, 2, 3, 4, 5, 6, 7, 8, null], 'Accomp untouched on beat-level auto-overflow');
    assert.deepEqual(afterBeatOverflow.perc, [60, 61, 62, 63, 64, 65, 66, 67, null], 'Percussion untouched on beat-level auto-overflow');
    const bar9Beats = await page.evaluate(() => ({
      b7x3360: project.tracks[0].bars[7].cols[3360]?.f?.[0] ?? null,
      b8x0: project.tracks[0].bars[8].cols[0]?.f?.[0] ?? null,
      b8x480: project.tracks[0].bars[8].cols[480]?.f?.[0] ?? null,
    }));
    assert.deepEqual(bar9Beats, { b7x3360: 5, b8x0: 7, b8x480: 9 }, 'Overflowing beats must land accurately in Bar 8 & Bar 9');
    await page.keyboard.press('Control+z');
    assert.deepEqual((await page.evaluate(readState)).trackCounts, [8, 8, 8], 'Undo after beat overflow must return all 3 tracks to 8 bars');
    assert.deepEqual((await page.evaluate(readState)).accomp, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual((await page.evaluate(readState)).perc, [60, 61, 62, 63, 64, 65, 66, 67]);
    console.log('3c. Beat-level auto-overflow paste + undo OK');

    // =========================================================================
    // 3d. Time signature shrink (4/4 -> 3/4) syncs & trims all tracks safely
    // =========================================================================
    await page.evaluate(setupThreeTrack);
    await page.evaluate(() => {
      // Put out-of-3/4 events on Track 1 & Track 2 at x=3360 in Bar 2 (index 1)
      project.tracks[1].bars[1].cols[3360] = { ...column('pick', 70), f: [9, null, null, null, null, null] };
      project.tracks[1].bars[1].annotations = { 0: 'keep', 3360: 'trim' };
      project.tracks[1].bars[1].capoChanges = [[0, 2], [3360, 4]];
      project.tracks[2].bars[1].hits.push([3360, 77, 'slap', 3, 1]);
      selectCell(1, 0, 0);
      GTPEditor.openTimeSigDialog(window.__gtpHost);
    });
    await page.click('#gtpTimeSigModal [data-ts="3/4"]');
    await page.click('#ok');
    const tsCheck = await page.evaluate(() => {
      validate(clone(project));
      return {
        lens: project.tracks.map(t => t.bars[1].len),
        accompCols: Object.keys(project.tracks[1].bars[1].cols),
        accompAnn: project.tracks[1].bars[1].annotations,
        accompCapoChanges: project.tracks[1].bars[1].capoChanges,
        percHits: project.tracks[2].bars[1].hits,
      };
    });
    assert.deepEqual(tsCheck.lens, [2880, 2880, 2880], 'All 3 tracks must update Bar 2 to 3/4 (2880 ticks)');
    assert.deepEqual(tsCheck.accompCols, ['0'], 'Accomp tick >= 2880 trimmed while tick 0 preserved');
    assert.deepEqual(tsCheck.accompAnn, { 0: 'keep' }, 'Accomp annotations trimmed cleanly');
    assert.deepEqual(tsCheck.accompCapoChanges, [[0, 2]], 'Accomp capoChanges trimmed cleanly');
    assert.deepEqual(tsCheck.percHits, [[0, 61, 'pm', 2, 0]], 'Percussion hit >= 2880 trimmed while tick 0 preserved');
    console.log('3d. Time signature shrink multi-track sync & trim OK');

    // =========================================================================
    // 3e. Active Percussion Track Cut/Paste leaves Guitar tracks 100% intact
    // =========================================================================
    const initJson3e = await page.evaluate(setupThreeTrack);
    await page.evaluate(() => {
      window.__gtpHost.switchTrack(2);
      setRegion({ lo: 1, hi: 3 });
      selectCell(1, 0, 0);
    });
    await page.keyboard.press('Control+x');
    await page.evaluate(() => { selectCell(5, 0, 0); });
    await page.keyboard.press('Control+v');
    const afterPercMove = await page.evaluate(readState);
    assert.deepEqual(afterPercMove.trackCounts, [8, 8, 8]);
    assert.deepEqual(afterPercMove.lead, [10, 11, 12, 13, 14, 15, 16, 17], 'Lead guitar 100% untouched during percussion bar cut/paste');
    assert.deepEqual(afterPercMove.accomp, [1, 2, 3, 4, 5, 6, 7, 8], 'Accomp guitar 100% untouched during percussion bar cut/paste');
    assert.deepEqual(afterPercMove.perc, [60, null, null, 63, 64, 61, 62, 67], 'Percussion hits moved cleanly from bars 2-3 to bars 6-7');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    const afterPercUndo = await page.evaluate(readState);
    assert.deepEqual(afterPercUndo.lead, [10, 11, 12, 13, 14, 15, 16, 17]);
    assert.deepEqual(afterPercUndo.accomp, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(afterPercUndo.perc, [60, 61, 62, 63, 64, 65, 66, 67]);
    console.log('3e. Percussion track cut/paste + undo OK');

    // =========================================================================
    // 4. Stable bar IDs on paste-before-original (GTPEditor, studio.js, spliceMasterBars)
    //    and bounded barId allocator with >= 2**53 opaque IDs
    // =========================================================================
    await page.evaluate(() => {
      const p = blank();
      p.title = 'BarId Paste Stability';
      p.bpm = p.base = 100;
      p.bars = Array.from({ length: 4 }, (_, idx) => {
        const b = bar(4, 4);
        b.cols[0] = { ...column('pick', 80), f: [10 + idx, null, null, null, null, null], fx: { 0: { len: 3840 } } };
        writeBeat(b, 0, 3840);
        return b;
      });
      syncActiveTrack(p);
      replace(p);
      window.__origB3 = project.bars[2];
      window.__origB4 = project.bars[3];
    });

    // 4a. GTPEditor Ctrl+C on bars 3-4 ([2, 4)) -> Ctrl+V at bar 1 (inserts at index 1 BEFORE originals!)
    await page.evaluate(() => { setRegion({ lo: 2, hi: 4 }); selectCell(2, 0, 0); });
    await page.keyboard.press('Control+c');
    await page.evaluate(() => { setRegion(null); selectCell(0, 0, 0); });
    await page.keyboard.press('Control+v');
    const editorPasteRes = await page.evaluate(() => {
      validate(clone(project));
      return {
        ids: project.bars.map(b => b.id),
        frets: project.bars.map(b => b.cols[0]?.f?.[0] ?? null),
        origB3SameRef: project.bars[4] === window.__origB3,
        origB4SameRef: project.bars[5] === window.__origB4,
        origB3Id: window.__origB3.id,
        origB4Id: window.__origB4.id,
      };
    });
    assert.deepEqual(editorPasteRes.ids, ['b1', 'b5', 'b6', 'b2', 'b3', 'b4'], 'GTPEditor paste before originals must mint fresh b5/b6 and preserve b3/b4');
    assert.deepEqual(editorPasteRes.frets, [10, 12, 13, 11, 12, 13]);
    assert.equal(editorPasteRes.origB3SameRef, true);
    assert.equal(editorPasteRes.origB4SameRef, true);
    assert.equal(editorPasteRes.origB3Id, 'b3');
    assert.equal(editorPasteRes.origB4Id, 'b4');

    // 4b. studio.js clipboardBars('c') / clipboardBars('v') pasting before originals
    await page.evaluate(() => {
      setRegion({ lo: 4, hi: 6 }); // original b3, b4
      selectCell(4, 0, 0);
      clipboardBars('c');
      setRegion(null);
      selectCell(0, 0, 0); // inserts at index 1 before originals
      clipboardBars('v');
    });
    const studioPasteRes = await page.evaluate(() => {
      validate(clone(project));
      return {
        ids: project.bars.map(b => b.id),
        origB3Id: window.__origB3.id,
        origB4Id: window.__origB4.id,
      };
    });
    assert.deepEqual(studioPasteRes.ids, ['b1', 'b7', 'b8', 'b5', 'b6', 'b2', 'b3', 'b4'], 'studio.js clipboardBars paste before originals must preserve surviving IDs');
    assert.equal(studioPasteRes.origB3Id, 'b3');
    assert.equal(studioPasteRes.origB4Id, 'b4');

    // 4c. Multi-track spliceMasterBars + >= 2**53 opaque ID safety in browser bundle
    const mtBarIdRes = await page.evaluate(() => {
      const p = blank();
      p.bars = [bar(4, 4, 'b1'), bar(4, 4, 'b9007199254740992'), bar(4, 4, 'b3')];
      syncActiveTrack(p);
      addTrack(p, 'guitar', { name: 'Companion', select: false });
      const origBig = p.bars[1];
      const origB3 = p.bars[2];
      spliceMasterBars(p, 0, 0, [clone(origBig), clone(origB3)]);
      validate(clone(p));
      return {
        t0Ids: p.tracks[0].bars.map(b => b.id),
        t1Ids: p.tracks[1].bars.map(b => b.id),
        origBigId: origBig.id,
        origB3Id: origB3.id,
      };
    });
    assert.deepEqual(mtBarIdRes.t0Ids, ['b4', 'b5', 'b1', 'b9007199254740992', 'b3']);
    assert.deepEqual(mtBarIdRes.t1Ids, ['b4', 'b5', 'b1', 'b9007199254740992', 'b3']);
    assert.equal(mtBarIdRes.origBigId, 'b9007199254740992');
    assert.equal(mtBarIdRes.origB3Id, 'b3');
    console.log('4. Bar ID stability on editor paste-before-original & >= 2**53 allocator safety OK');

    assert.deepEqual(errors, [], 'Zero browser page/network errors expected: ' + errors.join('; '));
    console.log('tests/multitrack-bar-ops.cjs PASSED!');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
