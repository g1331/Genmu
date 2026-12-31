#!/usr/bin/env node
'use strict';

// End-to-end Playwright verification for:
//   1. Persistent score identity (same-name projects never overwrite + legacy ID compat)
//   2. Per-tab session identity & isolated File System Access handles
//   3. IndexedDB open & write failure handling (no silent fallback, preserves dirty + draft)
//   4. Async save versioning & target-tab binding (continued edit, tab switch, FSA, Desktop mock)
//   5. Per-tab auto-draft isolation, legacy 'latest' migration & real page reload recovery

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { launchBrowser, resolveStandaloneHtml } = require('./_browser.cjs');

function startLocalBundleServer(htmlPath) {
  const htmlBuf = fs.readFileSync(htmlPath);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(htmlBuf);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/genmu-standalone.html`,
        close: () => new Promise(r => server.close(r)),
      });
    });
  });
}

async function openIsolatedPage(browser, url, initScript = null) {
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1360, height: 820 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('request', r => {
    const u = r.url();
    if (/^https?:/.test(u) && !u.startsWith('http://127.0.0.1:')) errors.push('external-net: ' + u);
  });
  if (initScript) await page.addInitScript(initScript);
  await page.goto(url, { timeout: 60000 });
  await page.waitForSelector('#homeView, #scoreViewport');
  return { ctx, page, errors };
}

async function enterEditor(page) {
  const isHoming = await page.evaluate(() => document.body.classList.contains('homing'));
  if (isHoming) await page.click('#editView');
  await page.waitForSelector('#scoreViewport .scSvg');
}

(async () => {
  const htmlPath = resolveStandaloneHtml();
  const srv = await startLocalBundleServer(htmlPath);
  const browser = await launchBrowser({ args: ['--mute-audio'] });

  try {
    // =========================================================================
    // 1. Same-name projects saved independently + rename + legacy ID compat
    // =========================================================================
    {
      const { ctx, page, errors } = await openIsolatedPage(browser, srv.url);
      try {
        await enterEditor(page);
        const res = await page.evaluate(async () => {
          await PracticeKit.recent.clear();
          await CommandKit.autoDraft.clear();

          // Score 1 (default name) with fret 3
          scoreTabs.open(blank());
          selectCell(0, 0, 0);
          put(3);
          const id1 = project.scoreId;
          const save1 = await window.__v2Save();

          // Score 2 (same default name) with fret 8
          scoreTabs.open(blank());
          selectCell(0, 0, 0);
          put(8);
          const id2 = project.scoreId;
          const save2 = await window.__v2Save();

          const listAfterTwo = await PracticeKit.recent.list();
          const loadedTwo = [];
          for (const row of listAfterTwo) {
            const p = await PracticeKit.recent.load(row.id);
            loadedTwo.push({ id: row.id, scoreId: p?.scoreId, title: row.title, fret: p?.bars?.[0]?.cols?.[0]?.f?.[0] });
          }

          // Rename Score 2 and re-save -> must update in place (still 2 entries, NOT 3)
          change(() => { project.title = '第二首重命名'; });
          const save2Rename = await window.__v2Save();
          const listAfterRename = await PracticeKit.recent.list();

          // Backward compatibility: inject a legacy IndexedDB record without scoreId inside data
          const legacyProj = blank();
          delete legacyProj.scoreId;
          legacyProj.title = '旧版曲谱';
          legacyProj.bars[0].cols[0] = { ...column('pick', 80), f: [2, null, null, null, null, null] };
          await new Promise((resolve, reject) => {
            const req = indexedDB.open('genmu_recent_v1', 1);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('scores', 'readwrite');
              tx.objectStore('scores').put({
                id: 'score_legacy123',
                title: '旧版曲谱',
                barsCount: 1,
                tracksCount: 1,
                updatedAt: Date.now() - 1000,
                data: legacyProj,
              });
              tx.oncomplete = () => { db.close(); resolve(); };
              tx.onerror = () => reject(tx.error);
            };
            req.onerror = () => reject(req.error);
          });

          const loadedLegacy = await PracticeKit.recent.load('score_legacy123');
          scoreTabs.open(loadedLegacy);
          selectCell(0, 0, 0);
          put(11);
          await window.__v2Save();
          const listAfterLegacy = await PracticeKit.recent.list();
          const reloadedLegacy = await PracticeKit.recent.load('score_legacy123');

          // validate() compatibility: legacy JSON without scoreId, new JSON with scoreId, bad scoreId rejected
          const validLegacy = validate(JSON.parse(JSON.stringify(legacyProj)));
          const validWithId = validate(JSON.parse(JSON.stringify(reloadedLegacy)));
          let badIdRejected = false;
          try {
            const bad = JSON.parse(JSON.stringify(legacyProj));
            bad.scoreId = '../escape';
            validate(bad);
          } catch (_) {
            badIdRejected = true;
          }

          return {
            id1, id2, save1, save2, save2Rename,
            countAfterTwo: listAfterTwo.length,
            loadedTwo,
            countAfterRename: listAfterRename.length,
            loadedLegacyId: loadedLegacy?.scoreId,
            countAfterLegacy: listAfterLegacy.length,
            reloadedLegacyFret: reloadedLegacy?.bars?.[0]?.cols?.[0]?.f?.[0],
            validLegacyOk: validLegacy.format === 'genmu2',
            validWithIdOk: validWithId.scoreId === 'score_legacy123',
            badIdRejected,
          };
        });

        assert.notEqual(res.id1, res.id2, 'Two new scores must receive distinct persistent scoreIds');
        assert.equal(res.save1.saved, true);
        assert.equal(res.save2.saved, true);
        assert.equal(res.countAfterTwo, 2, 'Two same-name scores must coexist as 2 distinct library entries');
        const frets = res.loadedTwo.map(x => x.fret).sort((a, b) => a - b);
        assert.deepEqual(frets, [3, 8], 'Both fret 3 and fret 8 scores must survive without overwriting');
        assert.equal(res.save2Rename.saved, true);
        assert.equal(res.countAfterRename, 2, 'Renaming and re-saving a score must update in place (no duplicate)');
        assert.equal(res.loadedLegacyId, 'score_legacy123', 'Loading a legacy IDB entry must preserve its legacy ID');
        assert.equal(res.countAfterLegacy, 3, 'Re-saving legacy entry must update in place (2 + 1 legacy = 3)');
        assert.equal(res.reloadedLegacyFret, 11, 'Updated legacy entry must store new fret 11');
        assert.equal(res.validLegacyOk, true, 'validate() must accept legacy .genmu.json without scoreId');
        assert.equal(res.validWithIdOk, true, 'validate() must preserve valid scoreId');
        assert.equal(res.badIdRejected, true, 'validate() must reject malformed/path-traversal scoreId');
        assert.deepEqual(errors, [], 'Test 1 page errors: ' + errors.join('; '));
        console.log('PASS 1: Same-name score isolation, rename in-place update, legacy ID & validate() compat');
      } finally {
        await ctx.close();
      }
    }

    // =========================================================================
    // 2. Same-name + same-track-count tabs with isolated file handles + FSA error
    // =========================================================================
    {
      const { ctx, page, errors } = await openIsolatedPage(browser, srv.url);
      try {
        await enterEditor(page);
        const res = await page.evaluate(async () => {
          await PracticeKit.recent.clear();
          await CommandKit.autoDraft.clear();

          const writesA = [];
          const writesB = [];
          let failWriteA = false;
          const makeHandle = (name, bucket, shouldFailFn) => ({
            name,
            async queryPermission() { return 'granted'; },
            async createWritable() {
              if (shouldFailFn && shouldFailFn()) {
                throw new DOMException('Simulated disk write failure', 'QuotaExceededError');
              }
              return {
                async write(txt) { bucket.push(txt); },
                async close() {},
              };
            },
          });

          const handleA = makeHandle('A.genmu.json', writesA, () => failWriteA);
          const handleB = makeHandle('B.genmu.json', writesB, null);
          const pickerQueue = [handleA, handleB];
          window.showSaveFilePicker = async () => pickerQueue.shift();

          // Tab A: default name, 1 track, fret 3 -> Save As -> A.genmu.json
          scoreTabs.open(blank());
          selectCell(0, 0, 0);
          put(3);
          const tabKeyA = window.__gtpHost.getTabId();
          const saveAsA = await CommandKit.saveProjectInPlace(project, window.__gtpHost, { saveAs: true, tabKey: tabKeyA });

          // Tab B: same default name, 1 track, fret 8
          scoreTabs.open(blank());
          selectCell(0, 0, 0);
          put(8);
          const tabKeyB = window.__gtpHost.getTabId();
          const handleForBBefore = CommandKit.getTabFileHandle(tabKeyB);
          // Saving Tab B via Ctrl+S / __v2Save must NOT write to A.genmu.json!
          const saveB = await window.__v2Save();
          const writesAAfterSaveB = writesA.length;

          // Save As Tab B -> binds B.genmu.json cleanly
          const saveAsB = await CommandKit.saveProjectInPlace(project, window.__gtpHost, { saveAs: true, tabKey: tabKeyB });

          // Switch back to Tab A, rename AND add a second track -> Tab A must KEEP handle A!
          const tabNodeA = document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKeyA}"] [role=tab]`);
          tabNodeA.click();
          change(() => { project.title = 'Tab A Renamed'; });
          window.__gtpHost.addGuitarTrack();
          const tabKeyAAfterMut = window.__gtpHost.getTabId();
          const saveAAgain = await window.__v2Save();

          // Test FSA write failure on Tab A -> must return saved:false, keep dirty=true, preserve draft
          selectCell(0, 0, 0);
          put(14);
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKeyA });
          failWriteA = true;
          const failedFsaSave = await window.__v2Save();
          const dirtyAfterFsaFail = dirty;
          const draftAfterFsaFail = await CommandKit.autoDraft.load(tabKeyA);
          failWriteA = false;

          // Close Tab A (discarding unsaved changes) -> handle & draft for Tab A must be cleaned up
          dirty = false;
          scoreTabs.sync();
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKeyA}"] .scoreClose`).click();
          const handleAAfterClose = CommandKit.getTabFileHandle(tabKeyA);

          return {
            tabKeyA, tabKeyB, tabKeyAAfterMut,
            sameKey: tabKeyA === tabKeyB,
            saveAsA: { saved: saveAsA.saved, method: saveAsA.method, fileName: saveAsA.fileName },
            handleForBBefore,
            saveB: { saved: saveB.saved, method: saveB.method },
            writesAAfterSaveB,
            writesACountFinal: writesA.length,
            writesBCountFinal: writesB.length,
            lastAFret: JSON.parse(writesA[writesA.length - 1]).tracks[0].bars[0].cols[0].f[0],
            lastATracksCount: JSON.parse(writesA[writesA.length - 1]).tracks.length,
            lastATitle: JSON.parse(writesA[writesA.length - 1]).title,
            lastBFret: JSON.parse(writesB[writesB.length - 1]).tracks[0].bars[0].cols[0].f[0],
            saveAsB: { saved: saveAsB.saved, method: saveAsB.method, fileName: saveAsB.fileName },
            saveAAgain: { saved: saveAAgain.saved, method: saveAAgain.method, fileName: saveAAgain.fileName },
            failedFsaSave: { saved: failedFsaSave.saved, method: failedFsaSave.method, hasError: !!failedFsaSave.error },
            dirtyAfterFsaFail,
            hasDraftAfterFsaFail: !!draftAfterFsaFail,
            handleAAfterClose,
          };
        });

        assert.equal(res.sameKey, false, 'Same-name same-track-count tabs must have distinct session IDs');
        assert.equal(res.tabKeyA, res.tabKeyAAfterMut, 'Tab session ID must stay stable across rename & track addition');
        assert.equal(res.saveAsA.saved, true);
        assert.equal(res.saveAsA.method, 'fsa');
        assert.equal(res.handleForBBefore, null, 'Tab B must NOT inherit Tab A file handle');
        assert.equal(res.writesAAfterSaveB, 1, 'Saving Tab B must NEVER write to A.genmu.json');
        assert.equal(res.saveAsB.fileName, 'B.genmu.json');
        assert.equal(res.writesBCountFinal, 1);
        assert.equal(res.lastBFret, 8);
        assert.equal(res.saveAAgain.method, 'fsa');
        assert.equal(res.writesACountFinal, 2, 'Tab A must still write to its own A.genmu.json after rename + track add');
        assert.equal(res.lastAFret, 3);
        assert.equal(res.lastATracksCount, 2);
        assert.equal(res.lastATitle, 'Tab A Renamed');
        assert.equal(res.failedFsaSave.saved, false, 'Failed FSA write must NOT report saved=true');
        assert.equal(res.failedFsaSave.hasError, true);
        assert.equal(res.dirtyAfterFsaFail, true, 'Failed FSA write must keep dirty=true');
        assert.equal(res.hasDraftAfterFsaFail, true, 'Failed FSA write must preserve recovery draft');
        assert.equal(res.handleAAfterClose, null, 'Closing tab must release its bound file handle');
        assert.deepEqual(errors, [], 'Test 2 page errors: ' + errors.join('; '));
        console.log('PASS 2: Per-tab file-handle isolation, stability across rename/track-add, FSA failure & close cleanup');
      } finally {
        await ctx.close();
      }
    }

    // =========================================================================
    // 3A. IndexedDB open failure: returns error, preserves dirty + draft, survives reload
    // =========================================================================
    {
      const breakIdbOpen = () => {
        Object.defineProperty(window, 'indexedDB', {
          configurable: true,
          value: {
            open() {
              const req = {};
              setTimeout(() => {
                req.error = new DOMException('Simulated IDB open failure', 'UnknownError');
                if (typeof req.onerror === 'function') req.onerror({ target: req });
              }, 0);
              return req;
            },
          },
        });
      };
      const { ctx, page, errors } = await openIsolatedPage(browser, srv.url, breakIdbOpen);
      try {
        await enterEditor(page);
        const beforeReload = await page.evaluate(async () => {
          scoreTabs.open(blank());
          change(() => { project.title = 'IDB Open Fail Score'; });
          selectCell(0, 0, 0);
          put(5);
          const tabKey = window.__gtpHost.getTabId();
          await CommandKit.autoDraft.saveNow(project, { tabKey });

          let recentSaveThrew = false;
          try {
            await PracticeKit.recent.save(project, { forceBrowser: true });
          } catch (e) {
            recentSaveThrew = true;
          }

          const saveRes = await window.__v2Save();
          const toast = document.getElementById('toast')?.textContent || '';
          const dirtyDot = document.getElementById('dirty')?.textContent || '';
          const draftStillThere = await CommandKit.autoDraft.load(tabKey);
          return {
            recentSaveThrew,
            saveRes,
            dirtyAfterSave: dirty,
            dirtyDot,
            toast,
            draftStillThere: !!draftStillThere,
            draftFret: draftStillThere?.project?.bars?.[0]?.cols?.[0]?.f?.[0],
          };
        });

        assert.equal(beforeReload.recentSaveThrew, true, 'PracticeKit.recent.save must reject on IDB open failure');
        assert.equal(beforeReload.saveRes.saved, false, 'saveScoreSmart must return saved=false on IDB open failure');
        assert.ok(beforeReload.saveRes.error, 'saveScoreSmart must report error reason');
        assert.equal(beforeReload.dirtyAfterSave, true, 'dirty must remain true on IDB failure');
        assert.equal(beforeReload.dirtyDot, '·', 'Unsaved indicator dot must remain visible');
        assert.ok(beforeReload.toast.includes('失败'), 'Toast must report failure, not success: ' + beforeReload.toast);
        assert.equal(beforeReload.draftStillThere, true, 'Recovery draft must NOT be deleted on IDB failure');
        assert.equal(beforeReload.draftFret, 5);

        // Real page reload -> recovery banner MUST restore the unsaved project via localStorage fallback
        await page.reload({ timeout: 60000 });
        await page.waitForSelector('#ckRecoveryBanner');
        await page.click('#ckRecoveryBanner [data-rec="restore"]');
        await page.waitForTimeout(80);
        const afterRestore = await page.evaluate(() => ({
          title: project.title,
          fret: project.bars[0].cols[0]?.f[0],
          dirty,
        }));
        assert.equal(afterRestore.title, 'IDB Open Fail Score');
        assert.equal(afterRestore.fret, 5);
        assert.equal(afterRestore.dirty, true);
        assert.deepEqual(errors, [], 'Test 3A page errors: ' + errors.join('; '));
        console.log('PASS 3A: IndexedDB open failure rejects cleanly, preserves dirty & draft, recovers after reload');
      } finally {
        await ctx.close();
      }
    }

    // =========================================================================
    // 3B. IndexedDB write/transaction failure on live DB + transient recovery
    // =========================================================================
    {
      const { ctx, page, errors } = await openIsolatedPage(browser, srv.url);
      try {
        await enterEditor(page);
        const res = await page.evaluate(async () => {
          await PracticeKit.recent.clear();
          await CommandKit.autoDraft.clear();

          // Warm up open DB with one valid save
          scoreTabs.open(blank());
          change(() => { project.title = 'Live DB Write Fail'; });
          selectCell(0, 0, 0);
          put(3);
          const firstSave = await window.__v2Save();

          // Edit to fret 9 and save auto-draft
          put(9);
          const tabKey = window.__gtpHost.getTabId();
          await CommandKit.autoDraft.saveNow(project, { tabKey });

          // Inject write failure on IDBObjectStore.prototype.put for the 'scores' store
          const origPut = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (...args) {
            if (this.name === 'scores') {
              throw new DOMException('Simulated QuotaExceededError on write', 'QuotaExceededError');
            }
            return origPut.apply(this, args);
          };

          const failedSave = await window.__v2Save();
          const dirtyAfterFail = dirty;
          const draftAfterFail = await CommandKit.autoDraft.load(tabKey);
          const toastAfterFail = document.getElementById('toast')?.textContent || '';

          // Restore put and verify transient failure didn't permanently wedge IndexedDB!
          IDBObjectStore.prototype.put = origPut;
          const retrySave = await window.__v2Save();
          const dirtyAfterRetry = dirty;
          const loadedAfterRetry = await PracticeKit.recent.load(project.scoreId);

          return {
            firstSave,
            failedSave,
            dirtyAfterFail,
            hasDraftAfterFail: !!draftAfterFail,
            toastAfterFail,
            retrySave,
            dirtyAfterRetry,
            reloadedFret: loadedAfterRetry?.bars?.[0]?.cols?.[0]?.f?.[0],
          };
        });

        assert.equal(res.firstSave.saved, true);
        assert.equal(res.failedSave.saved, false, 'IDB write failure must return saved=false');
        assert.equal(res.dirtyAfterFail, true, 'IDB write failure must preserve dirty=true');
        assert.equal(res.hasDraftAfterFail, true, 'IDB write failure must preserve recovery draft');
        assert.ok(res.toastAfterFail.includes('失败'), 'Toast must indicate write failure');
        assert.equal(res.retrySave.saved, true, 'Subsequent save after transient IDB failure must succeed');
        assert.equal(res.dirtyAfterRetry, false);
        assert.equal(res.reloadedFret, 9);
        assert.deepEqual(errors, [], 'Test 3B page errors: ' + errors.join('; '));
        console.log('PASS 3B: IndexedDB write failure preserves dirty & draft and recovers once IDB is healthy');
      } finally {
        await ctx.close();
      }
    }

    // =========================================================================
    // 4. Async save races: continued edit, tab switch, slow FSA, and Desktop mock
    // =========================================================================
    {
      const { ctx, page, errors } = await openIsolatedPage(browser, srv.url);
      try {
        await enterEditor(page);
        const res = await page.evaluate(async () => {
          await PracticeKit.recent.clear();
          await CommandKit.autoDraft.clear();

          const origRecentSave = PracticeKit.recent.save;
          let releaseRecentSave;
          PracticeKit.recent.save = async (p, opts) => {
            await new Promise(r => { releaseRecentSave = r; });
            return origRecentSave(p, opts);
          };

          // --- 4A: Continued edit during slow async save (saved fret 1, edited to fret 6) ---
          scoreTabs.open(blank());
          change(() => { project.title = 'Async Edit Race'; });
          selectCell(0, 0, 0);
          put(1);
          const tabKey4A = window.__gtpHost.getTabId();
          const save4APromise = window.__v2Save();
          await new Promise(r => setTimeout(r, 20));

          put(6); // continued editing while fret 1 save is in flight
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey4A });
          releaseRecentSave();
          const save4ARes = await save4APromise;

          const case4A = {
            saveRes: save4ARes,
            fretNow: project.bars[0].cols[0]?.f[0],
            dirtyAfterResolve: dirty,
            savedScoreFret: JSON.parse(savedScore)?.bars?.[0]?.cols?.[0]?.f?.[0],
            persistedFret: (await PracticeKit.recent.load(project.scoreId))?.bars?.[0]?.cols?.[0]?.f?.[0],
            draftKeptFret: (await CommandKit.autoDraft.load(tabKey4A))?.project?.bars?.[0]?.cols?.[0]?.f?.[0],
          };
          // Bonus: undoing from fret 6 back to fret 1 matches savedScore -> dirty becomes false!
          document.getElementById('undo').click();
          case4A.fretAfterUndo = project.bars[0].cols[0]?.f[0];
          case4A.dirtyAfterUndoToSaved = dirty;

          // --- 4B: Switching tabs during slow async save ---
          scoreTabs.open(blank());
          change(() => { project.title = 'Async Tab A'; });
          selectCell(0, 0, 0);
          put(2);
          const tabKeyA = window.__gtpHost.getTabId();
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKeyA });

          scoreTabs.open(blank());
          change(() => { project.title = 'Async Tab B'; });
          selectCell(0, 0, 0);
          put(9);
          const tabKeyB = window.__gtpHost.getTabId();
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKeyB });

          // Switch to Tab A and start slow save
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKeyA}"] [role=tab]`).click();
          const saveAPromise = window.__v2Save();
          await new Promise(r => setTimeout(r, 20));

          // Switch to Tab B while Tab A save is in flight
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKeyB}"] [role=tab]`).click();
          const tabBSavedScoreBefore = savedScore;
          releaseRecentSave();
          const saveARes = await saveAPromise;

          const tabBStateAfterA = {
            activeTitle: project.title,
            activeFret: project.bars[0].cols[0]?.f[0],
            dirtyB: dirty,
            savedScoreUnchanged: savedScore === tabBSavedScoreBefore,
            draftBStillExists: !!(await CommandKit.autoDraft.load(tabKeyB)),
            draftACleared: !(await CommandKit.autoDraft.load(tabKeyA)),
            tabANodeHasUnsavedClass: document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKeyA}"]`).classList.contains('unsaved'),
          };
          // Switch back to Tab A -> verify Tab A itself was cleanly marked saved
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKeyA}"] [role=tab]`).click();
          const tabAStateAfterSwitchBack = {
            title: project.title,
            fret: project.bars[0].cols[0]?.f[0],
            dirtyA: dirty,
            savedScoreFret: JSON.parse(savedScore)?.bars?.[0]?.cols?.[0]?.f?.[0],
          };

          PracticeKit.recent.save = origRecentSave;

          // --- 4C: Continued edit during slow FSA handle write ---
          let releaseFsaWrite;
          const slowFsaHandle = {
            name: 'slow.genmu.json',
            async queryPermission() { return 'granted'; },
            async createWritable() {
              return {
                async write() { await new Promise(r => { releaseFsaWrite = r; }); },
                async close() {},
              };
            },
          };
          scoreTabs.open(blank());
          change(() => { project.title = 'Slow FSA Race'; });
          selectCell(0, 0, 0);
          put(1);
          const tabKeyFsa = window.__gtpHost.getTabId();
          CommandKit.setTabFileHandle(tabKeyFsa, slowFsaHandle);
          const fsaPromise = window.__v2Save();
          await new Promise(r => setTimeout(r, 20));
          put(7);
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKeyFsa });
          releaseFsaWrite();
          const fsaRes = await fsaPromise;
          const case4C = {
            saved: fsaRes.saved,
            clean: fsaRes.clean,
            dirtyAfterFsa: dirty,
            fretNow: project.bars[0].cols[0]?.f[0],
            draftStillExists: !!(await CommandKit.autoDraft.load(tabKeyFsa)),
          };

          // --- 4D: Desktop Tauri mock (non-saved failure + slow async tab switch) ---
          const origDesktop = window.GenmuDesktop;
          let releaseDesktopSave;
          let failDesktop = true;
          window.GenmuDesktop = {
            isDesktop: true,
            async saveInPlace(name, text) {
              if (failDesktop) return { saved: false, error: 'Disk full' };
              await new Promise(r => { releaseDesktopSave = r; });
              return { saved: true, location: 'library', path: 'C:/mock/' + name, fileName: name };
            },
          };
          scoreTabs.open(blank());
          change(() => { project.title = 'Desktop Tab A'; });
          selectCell(0, 0, 0);
          put(4);
          const deskKeyA = window.__gtpHost.getTabId();
          await CommandKit.autoDraft.saveNow(project, { tabKey: deskKeyA });
          const deskFailRes = await window.__v2Save();
          const deskFailDirty = dirty;
          const deskFailDraft = !!(await CommandKit.autoDraft.load(deskKeyA));

          // Now succeed desktop save asynchronously while switching to Desktop Tab B
          failDesktop = false;
          scoreTabs.open(blank());
          change(() => { project.title = 'Desktop Tab B'; });
          selectCell(0, 0, 0);
          put(10);
          const deskKeyB = window.__gtpHost.getTabId();
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${deskKeyA}"] [role=tab]`).click();
          const deskSlowPromise = window.__v2Save();
          await new Promise(r => setTimeout(r, 20));
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${deskKeyB}"] [role=tab]`).click();
          releaseDesktopSave();
          const deskSlowRes = await deskSlowPromise;
          const deskBStillDirty = dirty;
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${deskKeyA}"] [role=tab]`).click();
          const deskANowClean = !dirty;

          if (origDesktop === undefined) delete window.GenmuDesktop;
          else window.GenmuDesktop = origDesktop;

          return {
            case4A,
            saveARes,
            tabBStateAfterA,
            tabAStateAfterSwitchBack,
            case4C,
            case4D: { deskFailRes, deskFailDirty, deskFailDraft, deskSlowRes, deskBStillDirty, deskANowClean },
          };
        });

        // Assertions for 4A
        assert.equal(res.case4A.saveRes.saved, true);
        assert.equal(res.case4A.saveRes.clean, false, 'Continued edit during save must report clean=false');
        assert.equal(res.case4A.fretNow, 6);
        assert.equal(res.case4A.dirtyAfterResolve, true, 'dirty MUST stay true after continued edit during save');
        assert.equal(res.case4A.savedScoreFret, 1, 'savedScore must reflect the persisted fret 1 snapshot');
        assert.equal(res.case4A.persistedFret, 1, 'IDB must have stored the fret 1 snapshot');
        assert.equal(res.case4A.draftKeptFret, 6, 'Recovery draft for fret 6 must NOT be cleared');
        assert.equal(res.case4A.fretAfterUndo, 1);
        assert.equal(res.case4A.dirtyAfterUndoToSaved, false, 'Undoing back to persisted fret 1 must mark clean');

        // Assertions for 4B
        assert.equal(res.saveARes.saved, true);
        assert.equal(res.tabBStateAfterA.activeTitle, 'Async Tab B');
        assert.equal(res.tabBStateAfterA.activeFret, 9);
        assert.equal(res.tabBStateAfterA.dirtyB, true, 'Tab A async save MUST NOT clear Tab B dirty flag');
        assert.equal(res.tabBStateAfterA.savedScoreUnchanged, true, 'Tab A async save MUST NOT overwrite Tab B savedScore');
        assert.equal(res.tabBStateAfterA.draftBStillExists, true, 'Tab A async save MUST NOT clear Tab B draft');
        assert.equal(res.tabBStateAfterA.draftACleared, true, 'Tab A clean save must clear Tab A draft');
        assert.equal(res.tabBStateAfterA.tabANodeHasUnsavedClass, false, 'Backgrounded Tab A UI unsaved dot must clear');
        assert.equal(res.tabAStateAfterSwitchBack.dirtyA, false, 'Switching back to Tab A must show dirty=false');
        assert.equal(res.tabAStateAfterSwitchBack.savedScoreFret, 2);

        // Assertions for 4C
        assert.equal(res.case4C.saved, true);
        assert.equal(res.case4C.clean, false);
        assert.equal(res.case4C.dirtyAfterFsa, true, 'Continued edit during slow FSA write must keep dirty=true');
        assert.equal(res.case4C.fretNow, 7);
        assert.equal(res.case4C.draftStillExists, true);

        // Assertions for 4D (Desktop Tauri mock)
        assert.equal(res.case4D.deskFailRes.saved, false, 'Desktop { saved:false } must NOT fall through to browser IDB');
        assert.equal(res.case4D.deskFailDirty, true, 'Desktop save failure must preserve dirty=true');
        assert.equal(res.case4D.deskFailDraft, true, 'Desktop save failure must preserve draft');
        assert.equal(res.case4D.deskSlowRes.saved, true);
        assert.equal(res.case4D.deskBStillDirty, true, 'Desktop async save of Tab A must NOT clear Tab B dirty');
        assert.equal(res.case4D.deskANowClean, true, 'Desktop async save of Tab A must cleanly mark Tab A saved');

        assert.deepEqual(errors, [], 'Test 4 page errors: ' + errors.join('; '));
        console.log('PASS 4: Async save revision & target-tab binding (edit race, tab switch, slow FSA, Desktop mock)');
      } finally {
        await ctx.close();
      }
    }

    // =========================================================================
    // 5. Per-tab auto-draft isolation + legacy 'latest' migration + real reload
    // =========================================================================
    {
      const { ctx, page, errors } = await openIsolatedPage(browser, srv.url);
      try {
        await enterEditor(page);

        // 5A: Edit Tab A (do NOT call saveNow manually — rely on tab-switch flush!),
        // open Tab B, edit & SAVE Tab B -> Tab A draft must survive and recover on reload!
        const beforeReloadA = await page.evaluate(async () => {
          await PracticeKit.recent.clear();
          await CommandKit.autoDraft.clear();

          scoreTabs.open(blank());
          change(() => { project.title = 'Unsaved Tab A'; });
          selectCell(0, 0, 0);
          put(4);
          const tabKeyA = window.__gtpHost.getTabId();

          // Switch to brand-new Tab B immediately (before 2.5s debounce!)
          scoreTabs.open(blank());
          change(() => { project.title = 'Saved Tab B'; });
          selectCell(0, 0, 0);
          put(7);
          const tabKeyB = window.__gtpHost.getTabId();
          await window.__v2Save();

          // Allow any async flush from tab-switch to finish
          await new Promise(r => setTimeout(r, 80));
          const allDrafts = await CommandKit.autoDraft.loadAll();
          return {
            tabKeyA,
            tabKeyB,
            draftTitles: allDrafts.map(d => d.title),
            draftTabKeys: allDrafts.map(d => d.tabKey),
          };
        });

        assert.deepEqual(beforeReloadA.draftTitles, ['Unsaved Tab A'], 'Saving Tab B must keep ONLY Unsaved Tab A draft');

        // Real page reload -> recovery banner must appear and restore Unsaved Tab A!
        await page.reload({ timeout: 60000 });
        await page.waitForSelector('#ckRecoveryBanner');
        const bannerTextA = await page.textContent('#ckRecoveryBanner');
        assert.ok(bannerTextA.includes('Unsaved Tab A'), 'Recovery banner must list Unsaved Tab A: ' + bannerTextA);
        assert.ok(!bannerTextA.includes('Saved Tab B'), 'Recovery banner must NOT list Saved Tab B: ' + bannerTextA);

        await page.click('#ckRecoveryBanner [data-rec="restore"]');
        await page.waitForTimeout(80);
        const restoredA = await page.evaluate(() => ({
          title: project.title,
          fret: project.bars[0].cols[0]?.f[0],
          dirty,
        }));
        assert.equal(restoredA.title, 'Unsaved Tab A');
        assert.equal(restoredA.fret, 4);
        assert.equal(restoredA.dirty, true);

        // Save restored Tab A -> its draft must now be cleared cleanly
        await page.evaluate(() => window.__v2Save());

        // 5B: Multi-draft recovery + legacy 'latest' key backward compatibility
        await page.evaluate(async () => {
          await CommandKit.autoDraft.clear();
          // Seed a legacy 'latest' draft directly into genmu_draft_v1 from a previous session
          const legacyProj = blank();
          legacyProj.title = 'Legacy Latest Draft';
          legacyProj.bars[0].cols[0] = { ...column('pick', 80), f: [12, null, null, null, null, null] };
          await new Promise((resolve, reject) => {
            const req = indexedDB.open('genmu_draft_v1', 1);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('drafts', 'readwrite');
              tx.objectStore('drafts').put({
                id: 'latest',
                title: 'Legacy Latest Draft',
                barsCount: 1,
                tracksCount: 1,
                savedAt: Date.now() - 5000,
                sessionId: 'sess_legacy_old',
                project: legacyProj,
              });
              tx.oncomplete = () => { db.close(); resolve(); };
              tx.onerror = () => reject(tx.error);
            };
            req.onerror = () => reject(req.error);
          });

          // Plus a new per-tab unsaved draft
          scoreTabs.open(blank());
          change(() => { project.title = 'Multi Unsaved C'; });
          selectCell(0, 0, 0);
          put(15);
          await CommandKit.autoDraft.saveNow(project);
        });

        await page.reload({ timeout: 60000 });
        await page.waitForSelector('#ckRecoveryBanner');
        const multiBannerText = await page.textContent('#ckRecoveryBanner');
        assert.ok(multiBannerText.includes('2'), 'Multi-draft banner must report 2 unsaved drafts: ' + multiBannerText);
        assert.ok(multiBannerText.includes('Legacy Latest Draft'), 'Banner must include legacy latest draft');
        assert.ok(multiBannerText.includes('Multi Unsaved C'), 'Banner must include per-tab draft C');

        await page.click('#ckRecoveryBanner [data-rec="restore"]');
        await page.waitForTimeout(100);
        const restoredMulti = await page.evaluate(() => {
          const states = scoreTabs.getAllTabStates();
          return states.map(s => ({
            title: s.project?.title,
            fret: s.project?.bars?.[0]?.cols?.[0]?.f?.[0] ?? null,
            dirty: s.dirty,
          }));
        });
        assert.ok(
          restoredMulti.some(t => t.title === 'Legacy Latest Draft' && t.fret === 12 && t.dirty === true),
          'Legacy latest draft must be restored dirty with fret 12'
        );
        assert.ok(
          restoredMulti.some(t => t.title === 'Multi Unsaved C' && t.fret === 15 && t.dirty === true),
          'Per-tab draft C must be restored dirty with fret 15'
        );

        // Save all dirty restored tabs, reload again -> NO recovery banner should appear!
        await page.evaluate(async () => {
          const tabs = [...document.querySelectorAll('#scoreTabs [role=tab]')];
          for (const btn of tabs) {
            btn.click();
            if (dirty) await window.__v2Save();
          }
        });
        await page.reload({ timeout: 60000 });
        await page.waitForSelector('#homeView, #scoreViewport');
        await page.waitForTimeout(150);
        assert.equal(await page.$('#ckRecoveryBanner'), null, 'No recovery banner should appear once all drafts are saved');
        assert.deepEqual(errors, [], 'Test 5 page errors: ' + errors.join('; '));
        console.log('PASS 5: Per-tab auto-draft isolation, multi-draft recovery & legacy latest migration across reload');
      } finally {
        await ctx.close();
      }
    }

    console.log('tests/save-recovery.cjs PASSED (all 5 suites)!');
  } finally {
    await browser.close();
    await srv.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
