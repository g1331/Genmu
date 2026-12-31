'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');
const { version } = require('../instrument.json');

async function checkFrames(page) {
  const frames = await page.evaluate(async () => {
    const p = blank();
    p.base = p.bpm = 60;
    p.bars = [bar(), bar()];
    for (const b of p.bars) {
      for (const x of [0, 960, 1920, 2880]) {
        b.cols[x] = { ...column('pick', 80), f: [0, null, null, null, null, null] };
        writeBeat(b, x, 960);
      }
    }
    syncActiveTrack(p);
    const result = [];
    for (const [lang, changes, frets] of [
      ['en', [[1440, 4]], [0, 0, 0, 0]],
      ['zh', [[1440, [3, 0, 0, 0, 0, 0]]], [0, 0, 0, 0]],
      ['en', [[960, 2], [1920, 0]], [0, 0, 0, 0]],
      ['zh', [], [15, 16, 18, 24]],
    ]) {
      GenmuI18n.setLang(lang);
      p.bars[0].capoChanges = changes;
      frets.forEach((f, i) => { p.bars[0].cols[i * 960].f[0] = f; });
      let now = 0;
      const dialog = StudioTools.openCreatorStudio({
        getProject: () => p, getTiming: () => timing(p),
        isPlaying: () => true, getPlaybackTime: () => now, halt() {},
      });
      document.querySelector('#stCrSizeSeg [data-sz=full]').click();
      const ctx = document.querySelector('#stCreatorBackdrop canvas').getContext('2d');
      const text = ctx.fillText.bind(ctx);
      let labels = [];
      ctx.fillText = (...args) => { labels.push(args); text(...args); };
      const samples = [];
      for (now of [0.5, 1.25, 2.5, 3.5, 4.2]) {
        labels = [];
        await new Promise(requestAnimationFrame);
        const header = labels.filter(([, , y]) => y === 46).map(([s]) => s).join(' ');
        const marker = labels.find(([s, , y]) => y > 400 && y < 500 && /^\d+$/.test(s));
        const fret = marker && labels.find(([n, , y]) => y > 600 && n === marker[0]);
        samples.push({ header, footer: labels.at(-1)[0], marker, fret });
      }
      result.push(samples);
      dialog.close();
    }
    return result;
  });
  const [full, partial, removed, neck] = frames;
  assert.match(full[0].header, /E4.*E4/);
  assert.doesNotMatch(full[1].header, /Capo/);
  assert.match(full[2].header, /Capo 4.*G♯4/);
  assert.match(partial[2].header, /G4/);
  assert.match(partial[4].header, /G4/);
  assert.match(removed[1].header, /Capo 2.*F♯4/);
  assert.doesNotMatch(removed[2].header, /Capo|F♯4/);
  assert.equal(full[0].footer, 'Genmu ' + version);
  assert.equal(partial[0].footer, '弦木 Genmu ' + version);
  for (const [i, f] of [15, 16, 18, 24].entries()) {
    const { marker, fret } = neck[i];
    assert.equal(marker[0], String(f));
    assert.equal(marker[1], fret[1]);
    if (i) assert.ok(marker[1] > neck[i - 1].marker[1]);
  }
}

async function checkRecording(page) {
  const downloads = [];
  page.on('download', d => downloads.push(d));
  await page.evaluate(async () => {
    const p = blank();
    p.bpm = p.base = 60;
    p.bars = [bar(), bar()];
    for (const x of [0, 960, 1920, 2880]) {
      p.bars[0].cols[x] = { ...column('pick', 80), f: [0, null, null, null, null, null] };
      writeBeat(p.bars[0], x, 960);
    }
    window.__gtpHost.openProject(p);
    window.__gtpHost.selectCell(0, 0, 0);
    const tone = new AudioBuffer({ numberOfChannels: 2, sampleRate: 48000, length: 48000 * 8 });
    for (let ch = 0; ch < 2; ch++) {
      const a = tone.getChannelData(ch);
      for (let i = 0; i < a.length; i++) a[i] = 0.35 * Math.sin(2 * Math.PI * 1450 * i / 48000);
    }
    await StudioTools.audioSync.loadFile(new File([wav(tone)], 'tone.wav', { type: 'audio/wav' }));
    StudioTools.audioSync.setMode('ref');
    document.getElementById('openCreator').click();
  });
  await page.click('#stCrRec');
  await page.waitForFunction(() => !document.getElementById('stCrRecTime').hidden, null, {timeout: 4000});
  await page.waitForTimeout(1200);
  for (const dismiss of [
    () => page.keyboard.press('Escape'),
    () => page.click('#stCreatorClose'),
    () => page.click('#stCreatorBackdrop', { position: { x: 3, y: 3 } }),
  ]) {
    page.once('dialog', d => d.dismiss());
    await dismiss();
    assert.ok(await page.isVisible('#stCrRecTime'));
  }
  const file = page.waitForEvent('download', {timeout: 8000});
  await page.click('#stCrRec');
  const bytes = fs.readFileSync(await (await file).path());
  const stats = await page.evaluate(async data => {
    const decoded = await context().decodeAudioData(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer);
    const a = decoded.getChannelData(0);
    function amplitude(hz) {
      const w = 2 * Math.PI * hz / decoded.sampleRate;
      let re = 0, im = 0;
      for (let i = 0; i < a.length; i++) {
        re += a[i] * Math.cos(w * i);
        im += a[i] * Math.sin(w * i);
      }
      return 2 * Math.hypot(re, im) / a.length;
    }
    return { duration: decoded.duration, peak: a.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
      reference: amplitude(1450), monitor: preview.monitor.gain.value };
  }, bytes.toString('base64'));
  console.log('Ref Only', stats);
  assert.ok(stats.duration > 1 && stats.peak > 0.01);
  assert.ok(stats.reference < 0.01 && stats.monitor < 0.001);
  await page.click('#stCrRec');
  page.once('dialog', d => d.accept());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#stCreatorBackdrop').count(), 0);
  await page.evaluate(() => StudioTools.audioSync.unload());
  assert.equal(downloads.length, 1);
}

(async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1360, height: 840 } });
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(standaloneUrl());
    await checkFrames(page);
    await checkRecording(page);
    assert.deepEqual(errors, []);
    console.log('Video Strip checks passed');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
