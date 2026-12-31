#!/usr/bin/env node
'use strict';

// End-to-end Playwright verification for:
//   1. Persistent score identity (same-name projects never overwrite + legacy ID compat)
//   2. Per-tab session identity & isolated File System Access handles
//   3. IndexedDB open & write failure handling (no silent fallback, preserves dirty + draft)
//   4. Async save versioning & target-tab binding (continued edit, tab switch, FSA, Desktop mock)
//   5. Per-tab auto-draft isolation, legacy 'latest' migration & real page reload recovery
//   6. Concurrent save serialization (FSA, IndexedDB, Desktop, shared handle, error chaining)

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

    // =========================================================================
    // 6. Concurrent save serialization (FSA, IDB, Desktop, shared handle, errors)
    // =========================================================================
    {
      const { ctx, page, errors } = await openIsolatedPage(browser, srv.url);
      try {
        await enterEditor(page);
        const res = await page.evaluate(async () => {
          await PracticeKit.recent.clear();
          await CommandKit.autoDraft.clear();

          // --- 6A: Same-tab concurrent FSA race (A blocked, edit to B, B queued & gated) ---
          const events6A = [];
          let file6A = null;
          let call6A = 0;
          let release6A_A = null;
          let release6A_B = null;
          let reached6A_B = null;
          const wait6A_B = new Promise(r => { reached6A_B = r; });

          const handle6A = {
            name: 'race-6a.genmu.json',
            async queryPermission() { return 'granted'; },
            async createWritable() {
              const id = ++call6A;
              let staged = null;
              events6A.push(`createWritable#${id}`);
              return {
                async write(txt) {
                  const title = JSON.parse(txt).title;
                  events6A.push(`write-start#${id}(${title})`);
                  staged = txt;
                  if (id === 1) {
                    await new Promise(r => { release6A_A = r; });
                  } else if (id === 2) {
                    reached6A_B();
                    await new Promise(r => { release6A_B = r; });
                  }
                  events6A.push(`write-end#${id}(${title})`);
                },
                async close() {
                  const title = JSON.parse(staged).title;
                  file6A = staged;
                  events6A.push(`close#${id}(${title})`);
                },
                async abort() {
                  events6A.push(`abort#${id}`);
                },
              };
            },
          };

          scoreTabs.open(blank());
          change(() => { project.title = 'A'; });
          const tabKey6A = window.__gtpHost.getTabId();
          const scoreId6A = project.scoreId;
          CommandKit.setTabFileHandle(tabKey6A, handle6A);

          const p6A_A = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));

          change(() => { project.title = 'B'; });
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey6A });
          const p6A_B = window.__v2Save();
          await new Promise(r => setTimeout(r, 30));

          const midWhileABlocked = {
            fileTitle: file6A ? JSON.parse(file6A).title : null,
            dirty,
            draftTitle: (await CommandKit.autoDraft.load(tabKey6A))?.title ?? null,
          };

          release6A_A();
          const res6A_A = await p6A_A;
          await wait6A_B;

          const midAfterABeforeB = {
            fileTitle: file6A ? JSON.parse(file6A).title : null,
            dirty,
            draftTitle: (await CommandKit.autoDraft.load(tabKey6A))?.title ?? null,
          };

          release6A_B();
          const res6A_B = await p6A_B;
          const case6A = {
            events: events6A,
            midWhileABlocked,
            midAfterABeforeB,
            resA: { saved: res6A_A.saved, clean: res6A_A.clean, method: res6A_A.method },
            resB: { saved: res6A_B.saved, clean: res6A_B.clean, method: res6A_B.method },
            finalFileTitle: file6A ? JSON.parse(file6A).title : null,
            finalRecentTitle: (await PracticeKit.recent.load(scoreId6A))?.title ?? null,
            finalDirty: dirty,
            finalDraft: await CommandKit.autoDraft.load(tabKey6A),
          };

          // --- 6B: Same-tab concurrent FSA race: A succeeds, B fails, then retry C succeeds ---
          let file6B = null;
          let call6B = 0;
          let release6B_A = null;
          let abort6BCount = 0;
          const handle6B = {
            name: 'race-6b.genmu.json',
            async queryPermission() { return 'granted'; },
            async createWritable() {
              const id = ++call6B;
              let staged = null;
              return {
                async write(txt) {
                  staged = txt;
                  if (id === 1) {
                    await new Promise(r => { release6B_A = r; });
                  } else if (id === 2) {
                    throw new DOMException('Simulated disk full on save B', 'QuotaExceededError');
                  }
                },
                async close() { file6B = staged; },
                async abort() { abort6BCount += 1; },
              };
            },
          };

          scoreTabs.open(blank());
          change(() => { project.title = 'A'; });
          const tabKey6B = window.__gtpHost.getTabId();
          const scoreId6B = project.scoreId;
          CommandKit.setTabFileHandle(tabKey6B, handle6B);

          const p6B_A = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          change(() => { project.title = 'B'; });
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey6B });
          const p6B_B = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));

          release6B_A();
          const [res6B_A, res6B_B] = await Promise.all([p6B_A, p6B_B]);
          const after6BFail = {
            resA: { saved: res6B_A.saved, clean: res6B_A.clean },
            resB: { saved: res6B_B.saved, hasError: !!res6B_B.error },
            fileTitle: file6B ? JSON.parse(file6B).title : null,
            recentTitle: (await PracticeKit.recent.load(scoreId6B))?.title ?? null,
            dirty,
            draftTitle: (await CommandKit.autoDraft.load(tabKey6B))?.title ?? null,
            abort6BCount,
          };
          // Retry save after B failure must not be stalled
          const res6B_Retry = await window.__v2Save();
          const after6BRetry = {
            saved: res6B_Retry.saved,
            clean: res6B_Retry.clean,
            fileTitle: file6B ? JSON.parse(file6B).title : null,
            dirty,
            draft: await CommandKit.autoDraft.load(tabKey6B),
          };

          // --- 6C: Same-tab concurrent FSA race: A fails, B queued behind A must still succeed ---
          let file6C = null;
          let call6C = 0;
          let release6C_A = null;
          const handle6C = {
            name: 'race-6c.genmu.json',
            async queryPermission() { return 'granted'; },
            async createWritable() {
              const id = ++call6C;
              let staged = null;
              return {
                async write(txt) {
                  staged = txt;
                  if (id === 1) {
                    await new Promise(r => { release6C_A = r; });
                    throw new DOMException('Transient error on save A', 'UnknownError');
                  }
                },
                async close() { file6C = staged; },
              };
            },
          };
          scoreTabs.open(blank());
          change(() => { project.title = 'A'; });
          const tabKey6C = window.__gtpHost.getTabId();
          CommandKit.setTabFileHandle(tabKey6C, handle6C);
          const p6C_A = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          change(() => { project.title = 'B'; });
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey6C });
          const p6C_B = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          release6C_A();
          const [res6C_A, res6C_B] = await Promise.all([p6C_A, p6C_B]);
          const case6C = {
            resA: { saved: res6C_A.saved, hasError: !!res6C_A.error },
            resB: { saved: res6C_B.saved, clean: res6C_B.clean },
            fileTitle: file6C ? JSON.parse(file6C).title : null,
            dirty,
            draft: await CommandKit.autoDraft.load(tabKey6C),
          };

          // --- 6D: Concurrent library/IndexedDB save race (saveScoreSmart without FSA handle) ---
          const origRecentSave = PracticeKit.recent.save;
          const idbOrder = [];
          let idbCall = 0;
          let releaseIdbA = null;
          let releaseIdbB = null;
          let reachedIdbB = null;
          const waitIdbB = new Promise(r => { reachedIdbB = r; });
          PracticeKit.recent.save = async (p, opts) => {
            const n = ++idbCall;
            idbOrder.push(`start#${n}(${p.title})`);
            if (n === 1) {
              await new Promise(r => { releaseIdbA = r; });
            } else if (n === 2) {
              reachedIdbB();
              await new Promise(r => { releaseIdbB = r; });
            }
            const out = await origRecentSave(p, opts);
            idbOrder.push(`end#${n}(${p.title})`);
            return out;
          };

          scoreTabs.open(blank());
          change(() => { project.title = 'IDB-A'; });
          const tabKey6D = window.__gtpHost.getTabId();
          const scoreId6D = project.scoreId;
          const p6D_A = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          change(() => { project.title = 'IDB-B'; });
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey6D });
          const p6D_B = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));

          releaseIdbA();
          const res6D_A = await p6D_A;
          await waitIdbB;
          const idbMidAfterA = {
            dirty,
            draftTitle: (await CommandKit.autoDraft.load(tabKey6D))?.title ?? null,
            storedTitle: (await PracticeKit.recent.load(scoreId6D))?.title ?? null,
          };

          releaseIdbB();
          const res6D_B = await p6D_B;
          PracticeKit.recent.save = origRecentSave;

          // Also exercise PracticeKit.recent.save direct per-scoreId serialization (bypassing saveScoreSmart)
          const directProj = blank();
          directProj.title = 'Direct-A';
          const directId = PracticeKit.recent.ensureScoreId(directProj);
          const d1 = PracticeKit.recent.save(directProj, { forceBrowser: true });
          directProj.title = 'Direct-B';
          const d2 = PracticeKit.recent.save(directProj, { forceBrowser: true });
          await Promise.all([d1, d2]);
          const directLoaded = await PracticeKit.recent.load(directId);

          const case6D = {
            idbOrder,
            idbMidAfterA,
            resA: { saved: res6D_A.saved, clean: res6D_A.clean, method: res6D_A.method },
            resB: { saved: res6D_B.saved, clean: res6D_B.clean, method: res6D_B.method },
            finalStoredTitle: (await PracticeKit.recent.load(scoreId6D))?.title ?? null,
            finalDirty: dirty,
            finalDraft: await CommandKit.autoDraft.load(tabKey6D),
            directFinalTitle: directLoaded?.title ?? null,
          };

          // --- 6E: Concurrent Desktop mock save race (A slow + B queued, then A ok + B fail) ---
          const origDesktop = window.GenmuDesktop;
          const deskOrder = [];
          let deskFile = null;
          let deskCall = 0;
          let releaseDesk1 = null;
          let releaseDesk3 = null;
          window.GenmuDesktop = {
            isDesktop: true,
            getProjectPath: () => 'C:/mock/desk-race.genmu.json',
            async saveInPlace(name, text) {
              const id = ++deskCall;
              const title = JSON.parse(text).title;
              deskOrder.push(`start#${id}(${title})`);
              if (id === 1) await new Promise(r => { releaseDesk1 = r; });
              if (id === 3) await new Promise(r => { releaseDesk3 = r; });
              if (id === 4) {
                deskOrder.push(`fail#${id}(${title})`);
                return { saved: false, error: 'Simulated desktop write error' };
              }
              deskFile = text;
              deskOrder.push(`end#${id}(${title})`);
              return { saved: true, location: 'inplace', path: 'C:/mock/desk-race.genmu.json', fileName: name };
            },
          };

          scoreTabs.open(blank());
          change(() => { project.title = 'Desk-A'; });
          const tabKey6E = window.__gtpHost.getTabId();
          const p6E_A = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          change(() => { project.title = 'Desk-B'; });
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey6E });
          const p6E_B = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          releaseDesk1();
          const [res6E_A, res6E_B] = await Promise.all([p6E_A, p6E_B]);
          const deskAfterAB = {
            resA: { saved: res6E_A.saved, clean: res6E_A.clean },
            resB: { saved: res6E_B.saved, clean: res6E_B.clean },
            fileTitle: deskFile ? JSON.parse(deskFile).title : null,
            dirty,
            draft: await CommandKit.autoDraft.load(tabKey6E),
          };

          // Now Desktop save C succeeds while Desktop save D fails
          change(() => { project.title = 'Desk-C'; });
          const p6E_C = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          change(() => { project.title = 'Desk-D'; });
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey6E });
          const p6E_D = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          releaseDesk3();
          const [res6E_C, res6E_D] = await Promise.all([p6E_C, p6E_D]);
          const deskAfterCD = {
            resC: { saved: res6E_C.saved, clean: res6E_C.clean },
            resD: { saved: res6E_D.saved, hasError: !!res6E_D.error },
            fileTitle: deskFile ? JSON.parse(deskFile).title : null,
            dirty,
            draftTitle: (await CommandKit.autoDraft.load(tabKey6E))?.title ?? null,
          };

          if (origDesktop === undefined) delete window.GenmuDesktop;
          else window.GenmuDesktop = origDesktop;

          // --- 6F: Cross-tab shared FileSystemFileHandle WeakMap serialization ---
          const sharedEvents = [];
          let sharedFile = null;
          let sharedCalls = 0;
          let releaseShared1 = null;
          const sharedHandle = {
            name: 'shared.genmu.json',
            async queryPermission() { return 'granted'; },
            async createWritable() {
              const id = ++sharedCalls;
              let staged = null;
              sharedEvents.push(`open#${id}`);
              return {
                async write(txt) {
                  const title = JSON.parse(txt).title;
                  sharedEvents.push(`write#${id}(${title})`);
                  staged = txt;
                  if (id === 1) await new Promise(r => { releaseShared1 = r; });
                },
                async close() {
                  sharedFile = staged;
                  sharedEvents.push(`close#${id}(${JSON.parse(staged).title})`);
                },
              };
            },
          };
          scoreTabs.open(blank());
          change(() => { project.title = 'Tab1-X'; });
          const tabKey6F_1 = window.__gtpHost.getTabId();
          CommandKit.setTabFileHandle(tabKey6F_1, sharedHandle);

          scoreTabs.open(blank());
          change(() => { project.title = 'Tab2-Y'; });
          const tabKey6F_2 = window.__gtpHost.getTabId();
          CommandKit.setTabFileHandle(tabKey6F_2, sharedHandle);

          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKey6F_1}"] [role=tab]`).click();
          const p6F_1 = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKey6F_2}"] [role=tab]`).click();
          const p6F_2 = window.__v2Save();
          await new Promise(r => setTimeout(r, 25));
          releaseShared1();
          await Promise.all([p6F_1, p6F_2]);

          // --- 6G: Real Chromium OPFS FileSystemFileHandle cross-tab serialization ---
          // Distinct FileSystemFileHandle objects (`h !== j`, `await h.isSameEntry(j) === true`)
          // pointing to the same underlying file must serialize via `isSameEntry`, while distinct
          // directories sharing the same filename (`dir1/demo.json` vs `dir2/demo.json`) must not
          // falsely block one another.
          const opfsRoot = await navigator.storage.getDirectory();
          const hSame1 = await opfsRoot.getFileHandle('demo.json', { create: true });
          const hSame2 = await opfsRoot.getFileHandle('demo.json', { create: true });
          const opfsSameEntry = await hSame1.isSameEntry(hSame2);
          const opfsStrictEq = hSame1 === hSame2;

          const opfsEvents = [];
          let opfsDelayA = false;
          let opfsFailB = false;
          let opfsWriteAEntered = null;
          let opfsReleaseA = null;
          const resetGateA = () => new Promise(r => { opfsWriteAEntered = r; });

          const origCreateSame1 = hSame1.createWritable.bind(hSame1);
          const origCreateSame2 = hSame2.createWritable.bind(hSame2);
          hSame1.createWritable = async function (...args) {
            const w = await origCreateSame1(...args);
            const origW = w.write.bind(w);
            const origC = w.close.bind(w);
            w.write = async function (data) {
              opfsEvents.push('writeA-start');
              if (opfsDelayA) {
                opfsDelayA = false;
                if (opfsWriteAEntered) opfsWriteAEntered();
                await new Promise(r => { opfsReleaseA = r; });
              }
              const r = await origW(data);
              opfsEvents.push('writeA-end');
              return r;
            };
            w.close = async function () {
              const r = await origC();
              opfsEvents.push('closeA');
              return r;
            };
            return w;
          };
          hSame2.createWritable = async function (...args) {
            const w = await origCreateSame2(...args);
            const origW = w.write.bind(w);
            const origC = w.close.bind(w);
            const origAbort = typeof w.abort === 'function' ? w.abort.bind(w) : null;
            w.write = async function (data) {
              opfsEvents.push('writeB-start');
              if (opfsFailB) {
                opfsFailB = false;
                opfsEvents.push('writeB-fail');
                throw new Error('Simulated OPFS write failure on B');
              }
              const r = await origW(data);
              opfsEvents.push('writeB-end');
              return r;
            };
            w.close = async function () {
              const r = await origC();
              opfsEvents.push('closeB');
              return r;
            };
            if (origAbort) {
              w.abort = async function () {
                opfsEvents.push('abortB');
                return origAbort();
              };
            }
            return w;
          };

          const origPicker6G = window.showSaveFilePicker;
          const pickerQueue6G = [hSame1, hSame2];
          window.showSaveFilePicker = async () => pickerQueue6G.shift();

          scoreTabs.open(blank());
          change(() => { project.title = 'OPFS-InitA'; });
          const tabKey6G_A = window.__gtpHost.getTabId();
          await CommandKit.saveProjectInPlace(project, window.__gtpHost, { saveAs: true, tabKey: tabKey6G_A });

          scoreTabs.open(blank());
          change(() => { project.title = 'OPFS-InitB'; });
          const tabKey6G_B = window.__gtpHost.getTabId();
          await CommandKit.saveProjectInPlace(project, window.__gtpHost, { saveAs: true, tabKey: tabKey6G_B });

          // 6G-1: Tab A slow native write -> switch to Tab B -> edit B -> save B -> release A
          opfsEvents.length = 0;
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKey6G_A}"] [role=tab]`).click();
          change(() => { project.title = 'OPFS-A'; });
          opfsDelayA = true;
          let waitA1 = resetGateA();
          const p6G_A1 = window.__v2Save();
          await waitA1;

          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKey6G_B}"] [role=tab]`).click();
          change(() => { project.title = 'OPFS-B'; });
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey6G_B });
          let b1Settled = false;
          const p6G_B1 = window.__v2Save();
          p6G_B1.finally(() => { b1Settled = true; });
          await new Promise(r => setTimeout(r, 80));

          const mid6G1 = {
            eventsSoFar: [...opfsEvents],
            bSettledBeforeRelease: b1Settled,
            dirtyOnB: dirty,
            draftOnB: (await CommandKit.autoDraft.load(tabKey6G_B))?.title ?? null,
          };

          opfsReleaseA();
          const [res6G_A1, res6G_B1] = await Promise.all([p6G_A1, p6G_B1]);
          const file6G1ViaH = JSON.parse(await (await hSame1.getFile()).text()).title;
          const file6G1ViaJ = JSON.parse(await (await hSame2.getFile()).text()).title;
          const case6G1 = {
            sameEntry: opfsSameEntry,
            strictEq: opfsStrictEq,
            events: [...opfsEvents],
            mid6G1,
            resA: { saved: res6G_A1.saved, clean: res6G_A1.clean },
            resB: { saved: res6G_B1.saved, clean: res6G_B1.clean },
            fileViaH: file6G1ViaH,
            fileViaJ: file6G1ViaJ,
            curTitle: project.title,
            finalDirty: dirty,
            finalDraftB: await CommandKit.autoDraft.load(tabKey6G_B),
          };

          // 6G-2: Distinct real OPFS handles where A succeeds and B fails -> B must stay dirty & draft preserved, retry lands B
          opfsEvents.length = 0;
          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKey6G_A}"] [role=tab]`).click();
          change(() => { project.title = 'OPFS-A2'; });
          opfsDelayA = true;
          let waitA2 = resetGateA();
          const p6G_A2 = window.__v2Save();
          await waitA2;

          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKey6G_B}"] [role=tab]`).click();
          change(() => { project.title = 'OPFS-B2'; });
          await CommandKit.autoDraft.saveNow(project, { tabKey: tabKey6G_B });
          opfsFailB = true;
          const p6G_B2 = window.__v2Save();
          await new Promise(r => setTimeout(r, 40));
          opfsReleaseA();
          const [res6G_A2, res6G_B2] = await Promise.all([p6G_A2, p6G_B2]);
          const after6G2Fail = {
            events: [...opfsEvents],
            resA: { saved: res6G_A2.saved, clean: res6G_A2.clean },
            resB: { saved: res6G_B2.saved, hasError: !!res6G_B2.error },
            fileTitle: JSON.parse(await (await hSame2.getFile()).text()).title,
            dirtyOnB: dirty,
            draftOnB: (await CommandKit.autoDraft.load(tabKey6G_B))?.title ?? null,
          };
          const res6G_B2Retry = await window.__v2Save();
          const after6G2Retry = {
            saved: res6G_B2Retry.saved,
            clean: res6G_B2Retry.clean,
            fileTitle: JSON.parse(await (await hSame2.getFile()).text()).title,
            dirtyOnB: dirty,
            draftOnB: await CommandKit.autoDraft.load(tabKey6G_B),
          };

          // 6G-3: Same filename 'demo.json' in two distinct OPFS subdirectories (isSameEntry === false) must NOT block each other
          const dir1 = await opfsRoot.getDirectoryHandle('dir1', { create: true });
          const dir2 = await opfsRoot.getDirectoryHandle('dir2', { create: true });
          const hDir1 = await dir1.getFileHandle('demo.json', { create: true });
          const hDir2 = await dir2.getFileHandle('demo.json', { create: true });
          const diffDirSameName = hDir1.name === hDir2.name;
          const diffDirSameEntry = await hDir1.isSameEntry(hDir2);

          let dir1Entered = null;
          let dir1Release = null;
          const waitDir1 = new Promise(r => { dir1Entered = r; });
          let dir1Armed = false;
          const origCreateDir1 = hDir1.createWritable.bind(hDir1);
          hDir1.createWritable = async function (...args) {
            const w = await origCreateDir1(...args);
            const origW = w.write.bind(w);
            w.write = async function (data) {
              if (dir1Armed) {
                dir1Armed = false;
                dir1Entered();
                await new Promise(r => { dir1Release = r; });
              }
              return origW(data);
            };
            return w;
          };

          pickerQueue6G.push(hDir1, hDir2);
          scoreTabs.open(blank());
          change(() => { project.title = 'Dir1-Init'; });
          const tabKey6G_D1 = window.__gtpHost.getTabId();
          await CommandKit.saveProjectInPlace(project, window.__gtpHost, { saveAs: true, tabKey: tabKey6G_D1 });

          scoreTabs.open(blank());
          change(() => { project.title = 'Dir2-Init'; });
          const tabKey6G_D2 = window.__gtpHost.getTabId();
          await CommandKit.saveProjectInPlace(project, window.__gtpHost, { saveAs: true, tabKey: tabKey6G_D2 });

          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKey6G_D1}"] [role=tab]`).click();
          change(() => { project.title = 'Dir1-A'; });
          dir1Armed = true;
          const pDir1 = window.__v2Save();
          await waitDir1;

          document.querySelector(`#scoreTabs .scoreTab[data-tab-id="${tabKey6G_D2}"] [role=tab]`).click();
          change(() => { project.title = 'Dir2-B'; });
          let dir2FinishedWhileDir1Blocked = false;
          const pDir2 = window.__v2Save().then(r => { dir2FinishedWhileDir1Blocked = true; return r; });
          const resDir2 = await Promise.race([
            pDir2,
            new Promise(r => setTimeout(() => r({ timedOut: true }), 2000)),
          ]);
          const finishedConcurrently = dir2FinishedWhileDir1Blocked && !resDir2?.timedOut;
          dir1Release();
          const [resDir1] = await Promise.all([pDir1, pDir2]);
          const case6G3 = {
            sameName: diffDirSameName,
            sameEntry: diffDirSameEntry,
            finishedConcurrently,
            resDir1: { saved: resDir1.saved, clean: resDir1.clean },
            resDir2: { saved: resDir2.saved, clean: resDir2.clean },
            dir1FileTitle: JSON.parse(await (await hDir1.getFile()).text()).title,
            dir2FileTitle: JSON.parse(await (await hDir2.getFile()).text()).title,
          };

          if (origPicker6G === undefined) delete window.showSaveFilePicker;
          else window.showSaveFilePicker = origPicker6G;

          return {
            case6A,
            case6B: { after6BFail, after6BRetry },
            case6C,
            case6D,
            case6E: { deskOrder, deskAfterAB, deskAfterCD },
            case6F: { sharedEvents, sharedFinalTitle: sharedFile ? JSON.parse(sharedFile).title : null },
            case6G: { case6G1, case6G2: { after6G2Fail, after6G2Retry }, case6G3 },
          };
        });

        // Assertions for 6A
        assert.deepEqual(res.case6A.events, [
          'createWritable#1',
          'write-start#1(A)',
          'write-end#1(A)',
          'close#1(A)',
          'createWritable#2',
          'write-start#2(B)',
          'write-end#2(B)',
          'close#2(B)',
        ], '6A FSA writes must be strictly serialized A then B');
        assert.equal(res.case6A.midWhileABlocked.fileTitle, null, '6A: B must NOT bypass blocked A');
        assert.equal(res.case6A.midWhileABlocked.dirty, true);
        assert.equal(res.case6A.midWhileABlocked.draftTitle, 'B');
        assert.equal(res.case6A.resA.saved, true);
        assert.equal(res.case6A.resA.clean, false, '6A: superseded save A must report clean=false');
        assert.equal(res.case6A.midAfterABeforeB.fileTitle, 'A');
        assert.equal(res.case6A.midAfterABeforeB.dirty, true, '6A: dirty must remain true after A lands until B lands');
        assert.equal(res.case6A.midAfterABeforeB.draftTitle, 'B', '6A: draft B must NOT be cleared when A lands');
        assert.equal(res.case6A.resB.saved, true);
        assert.equal(res.case6A.resB.clean, true);
        assert.equal(res.case6A.finalFileTitle, 'B', '6A: final persisted file must be B');
        assert.equal(res.case6A.finalRecentTitle, 'B', '6A: final IndexedDB recent store must be B');
        assert.equal(res.case6A.finalDirty, false, '6A: dirty must become false once B lands');
        assert.equal(res.case6A.finalDraft, null, '6A: draft must be cleared once B lands');

        // Assertions for 6B
        assert.equal(res.case6B.after6BFail.resA.saved, true);
        assert.equal(res.case6B.after6BFail.resA.clean, false);
        assert.equal(res.case6B.after6BFail.resB.saved, false, '6B: failing save B must return saved=false');
        assert.equal(res.case6B.after6BFail.resB.hasError, true);
        assert.equal(res.case6B.after6BFail.fileTitle, 'A', '6B: final persisted file must remain A');
        assert.equal(res.case6B.after6BFail.recentTitle, 'A');
        assert.equal(res.case6B.after6BFail.dirty, true, '6B: dirty must remain true when B fails');
        assert.equal(res.case6B.after6BFail.draftTitle, 'B', '6B: recovery draft must still hold B');
        assert.equal(res.case6B.after6BFail.abort6BCount, 1, '6B: failed writable should be aborted');
        assert.equal(res.case6B.after6BRetry.saved, true, '6B: retry after failed save B must not stall');
        assert.equal(res.case6B.after6BRetry.clean, true);
        assert.equal(res.case6B.after6BRetry.fileTitle, 'B');
        assert.equal(res.case6B.after6BRetry.dirty, false);
        assert.equal(res.case6B.after6BRetry.draft, null);

        // Assertions for 6C
        assert.equal(res.case6C.resA.saved, false);
        assert.equal(res.case6C.resA.hasError, true);
        assert.equal(res.case6C.resB.saved, true, '6C: error in save A must never block save B');
        assert.equal(res.case6C.resB.clean, true);
        assert.equal(res.case6C.fileTitle, 'B');
        assert.equal(res.case6C.dirty, false);
        assert.equal(res.case6C.draft, null);

        // Assertions for 6D
        assert.deepEqual(res.case6D.idbOrder, [
          'start#1(IDB-A)',
          'end#1(IDB-A)',
          'start#2(IDB-B)',
          'end#2(IDB-B)',
        ], '6D: IndexedDB saves on same tab must serialize strictly A then B');
        assert.equal(res.case6D.idbMidAfterA.dirty, true, '6D: dirty must stay true after IDB-A until IDB-B lands');
        assert.equal(res.case6D.idbMidAfterA.draftTitle, 'IDB-B');
        assert.equal(res.case6D.idbMidAfterA.storedTitle, 'IDB-A');
        assert.equal(res.case6D.resA.saved, true);
        assert.equal(res.case6D.resA.clean, false);
        assert.equal(res.case6D.resB.saved, true);
        assert.equal(res.case6D.resB.clean, true);
        assert.equal(res.case6D.finalStoredTitle, 'IDB-B', '6D: final IndexedDB record must be IDB-B');
        assert.equal(res.case6D.finalDirty, false);
        assert.equal(res.case6D.finalDraft, null);
        assert.equal(res.case6D.directFinalTitle, 'Direct-B', '6D: direct PracticeKit.recent.save must serialize per scoreId');

        // Assertions for 6E
        assert.deepEqual(res.case6E.deskOrder, [
          'start#1(Desk-A)',
          'end#1(Desk-A)',
          'start#2(Desk-B)',
          'end#2(Desk-B)',
          'start#3(Desk-C)',
          'end#3(Desk-C)',
          'start#4(Desk-D)',
          'fail#4(Desk-D)',
        ]);
        assert.equal(res.case6E.deskAfterAB.resA.clean, false);
        assert.equal(res.case6E.deskAfterAB.resB.clean, true);
        assert.equal(res.case6E.deskAfterAB.fileTitle, 'Desk-B');
        assert.equal(res.case6E.deskAfterAB.dirty, false);
        assert.equal(res.case6E.deskAfterAB.draft, null);
        assert.equal(res.case6E.deskAfterCD.resC.saved, true);
        assert.equal(res.case6E.deskAfterCD.resC.clean, false);
        assert.equal(res.case6E.deskAfterCD.resD.saved, false);
        assert.equal(res.case6E.deskAfterCD.fileTitle, 'Desk-C');
        assert.equal(res.case6E.deskAfterCD.dirty, true);
        assert.equal(res.case6E.deskAfterCD.draftTitle, 'Desk-D');

        // Assertions for 6F
        assert.deepEqual(res.case6F.sharedEvents, [
          'open#1',
          'write#1(Tab1-X)',
          'close#1(Tab1-X)',
          'open#2',
          'write#2(Tab2-Y)',
          'close#2(Tab2-Y)',
        ], '6F: shared FileSystemFileHandle writes across tabs must serialize');
        assert.equal(res.case6F.sharedFinalTitle, 'Tab2-Y');

        // Assertions for 6G (real Chromium OPFS distinct FileSystemFileHandle instances)
        assert.equal(res.case6G.case6G1.sameEntry, true, '6G-1: OPFS handles h and j must satisfy isSameEntry === true');
        assert.equal(res.case6G.case6G1.strictEq, false, '6G-1: OPFS handles h and j must be distinct JS objects (h !== j)');
        assert.deepEqual(res.case6G.case6G1.mid6G1.eventsSoFar, ['writeA-start'], '6G-1: B must wait while A writes same underlying file');
        assert.equal(res.case6G.case6G1.mid6G1.bSettledBeforeRelease, false, '6G-1: B must NOT resolve as saved before landing on disk');
        assert.equal(res.case6G.case6G1.mid6G1.dirtyOnB, true, '6G-1: Tab B must remain dirty while waiting to persist');
        assert.equal(res.case6G.case6G1.mid6G1.draftOnB, 'OPFS-B', '6G-1: Tab B recovery draft must stay intact while waiting');
        assert.deepEqual(res.case6G.case6G1.events, [
          'writeA-start',
          'writeA-end',
          'closeA',
          'writeB-start',
          'writeB-end',
          'closeB',
        ], '6G-1: distinct real FileSystemFileHandles to same file must serialize A then B');
        assert.equal(res.case6G.case6G1.resA.saved, true);
        assert.equal(res.case6G.case6G1.resB.saved, true);
        assert.equal(res.case6G.case6G1.resB.clean, true);
        assert.equal(res.case6G.case6G1.fileViaH, 'OPFS-B', '6G-1: final OPFS file via handle h must be B');
        assert.equal(res.case6G.case6G1.fileViaJ, 'OPFS-B', '6G-1: final OPFS file via handle j must be B');
        assert.equal(res.case6G.case6G1.curTitle, 'OPFS-B');
        assert.equal(res.case6G.case6G1.finalDirty, false);
        assert.equal(res.case6G.case6G1.finalDraftB, null);

        assert.equal(res.case6G.case6G2.after6G2Fail.resA.saved, true);
        assert.equal(res.case6G.case6G2.after6G2Fail.resB.saved, false, '6G-2: failed B write must NOT report saved');
        assert.equal(res.case6G.case6G2.after6G2Fail.resB.hasError, true);
        assert.equal(res.case6G.case6G2.after6G2Fail.fileTitle, 'OPFS-A2', '6G-2: failed B write must leave A2 intact on disk');
        assert.equal(res.case6G.case6G2.after6G2Fail.dirtyOnB, true, '6G-2: failed B write must keep Tab B dirty');
        assert.equal(res.case6G.case6G2.after6G2Fail.draftOnB, 'OPFS-B2', '6G-2: failed B write must keep Tab B draft');
        assert.equal(res.case6G.case6G2.after6G2Retry.saved, true, '6G-2: retry after failed B write must succeed');
        assert.equal(res.case6G.case6G2.after6G2Retry.clean, true);
        assert.equal(res.case6G.case6G2.after6G2Retry.fileTitle, 'OPFS-B2');
        assert.equal(res.case6G.case6G2.after6G2Retry.dirtyOnB, false);
        assert.equal(res.case6G.case6G2.after6G2Retry.draftOnB, null);

        assert.equal(res.case6G.case6G3.sameName, true, '6G-3: handles must have identical filename demo.json');
        assert.equal(res.case6G.case6G3.sameEntry, false, '6G-3: distinct OPFS directories must report isSameEntry === false');
        assert.equal(res.case6G.case6G3.finishedConcurrently, true, '6G-3: distinct files sharing only a filename must NOT block each other');
        assert.equal(res.case6G.case6G3.resDir1.saved, true);
        assert.equal(res.case6G.case6G3.resDir2.saved, true);
        assert.equal(res.case6G.case6G3.dir1FileTitle, 'Dir1-A');
        assert.equal(res.case6G.case6G3.dir2FileTitle, 'Dir2-B');

        assert.deepEqual(errors, [], 'Test 6 page errors: ' + errors.join('; '));
        console.log('PASS 6: Concurrent save serialization (FSA, IDB, Desktop, shared & distinct OPFS handles, error chaining)');
      } finally {
        await ctx.close();
      }
    }

    console.log('tests/save-recovery.cjs PASSED (all 6 suites)!');
  } finally {
    await browser.close();
    await srv.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
