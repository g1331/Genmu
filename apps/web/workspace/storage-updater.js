/* Genmu Workspace — Storage, Interop Exports/Import & Desktop OTA Updater */
;(function (global) {
  'use strict';

  const W = (global.__genmuWorkspace = global.__genmuWorkspace || {});
  const S = (W.state = W.state || {
    uiThemeMode: 'dark',
    selection: null,
    scoreMounted: false,
    audioSyncVisible: false,
    hasOpenedScoreInSession: false,
    homeRowsCache: [],
    layoutState: {
      leftOpen: true,
      rightOpen: true,
      drawerTab: null,
      lastDrawerTab: 'overview'
    },
  });

  const UI_MODE_KEY = 'genmu_ui_mode_v1';
  const LAYOUT_KEY = 'genmu_layout_v1';
  const STARTUP_MODE_KEY = 'genmu_startup_mode_v1';
  const DRAWER_TABS = ['overview', 'mixer', 'fretboard', 'audiosync'];
  const MAX_ZIP_ENTRIES = 64;
  const MAX_ZIP_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
  const MAX_ALPHATAB_DECODE_BYTES = 16_000_000;

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }
  window.escapeHtml = escapeHtml;

  function safeHexColor(c, fallback = '#d97706') {
    return typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.trim()) ? c.trim() : fallback;
  }

  // Pure-JS ZIP Central Directory pre-check against multi-entry ZIP bombs (.gp / .mxl)
  function checkZipSafety(bytes, en) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 4) return;
    // Detect PK-ZIP signatures (local header PK\x03\x04, empty archive PK\x05\x06, spanned PK\x07\x08)
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);
    if (!isZip) return;
    if (bytes.length < 22) {
      throw new Error(en ? 'Invalid or truncated ZIP score archive.' : '压缩曲谱文件不完整或已损坏。');
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const minSearch = Math.max(0, bytes.length - 65557);
    let eocdPos = -1;
    for (let pos = bytes.length - 22; pos >= minSearch; pos--) {
      if (dv.getUint32(pos, true) === 0x06054b50) {
        const commentLen = dv.getUint16(pos + 20, true);
        if (pos + 22 + commentLen === bytes.length) {
          eocdPos = pos;
          break;
        }
      }
    }
    if (eocdPos < 0) {
      throw new Error(en ? 'Invalid ZIP archive (missing End of Central Directory).' : '无效的 ZIP 压缩曲谱（缺少目录尾记录）。');
    }
    const totalEntries = dv.getUint16(eocdPos + 10, true);
    const cdSize = dv.getUint32(eocdPos + 12, true);
    const cdOffset = dv.getUint32(eocdPos + 16, true);
    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      throw new Error(en ? 'ZIP64 archives are not supported for safety reasons.' : '出于安全限制，不支持超大 ZIP64 曲谱归档。');
    }
    if (totalEntries > MAX_ZIP_ENTRIES) {
      throw new Error(en
        ? `ZIP archive contains too many entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`
        : `压缩曲谱包含过多文件条目（${totalEntries} > ${MAX_ZIP_ENTRIES}），已拦截。`);
    }
    if (cdOffset + cdSize > bytes.length) {
      throw new Error(en ? 'Corrupted ZIP Central Directory bounds.' : '压缩曲谱中央目录越界或已损坏。');
    }
    let off = cdOffset;
    const cdEnd = cdOffset + cdSize;
    let totalUncompressed = 0;
    for (let idx = 0; idx < totalEntries; idx++) {
      if (off + 46 > cdEnd || dv.getUint32(off, true) !== 0x02014b50) {
        throw new Error(en ? 'Malformed ZIP Central Directory entry.' : '压缩曲谱目录项格式异常。');
      }
      const uncompSize = dv.getUint32(off + 24, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      if (uncompSize === 0xffffffff) {
        throw new Error(en ? 'ZIP64 entry size exceeds safety limit.' : '压缩曲谱条目解压体积超限，已拦截。');
      }
      totalUncompressed += uncompSize;
      if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
        throw new Error(en
          ? 'ZIP uncompressed size exceeds the 32 MB safety limit.'
          : '压缩曲谱总解压体积超过 32 MB 安全限制，已拦截。');
      }
      off += 46 + nameLen + extraLen + commentLen;
    }
  }

  // ---- Interop Exports (Guitar Pro .gp / MusicXML / MIDI / Smart In-Place Save) ----
  function doExportGP() {
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (typeof exportGPBlob !== 'function' || typeof inspectGpExportWarnings !== 'function') {
      return notify(en ? 'Guitar Pro export module is not loaded' : 'Guitar Pro 导出模块未加载');
    }
    const esc = escapeHtml;
    const report = inspectGpExportWarnings(project);
    const items = report.items || [];
    const listHtml = items.length
      ? `<div class="gpWarnList">${items.map(it => {
          const isWarn = it.severity === 'warn';
          const badge = isWarn ? (en ? 'Downgrade' : '功能降级') : (en ? 'Note' : '说明');
          const title = en ? it.titleEn : it.titleZh;
          const detail = en ? it.detailEn : it.detailZh;
          return `<div class="gpWarnItem ${isWarn ? 'is-warn' : 'is-info'}">
            <div class="gpWarnHead"><span class="gpWarnTag">${badge}</span><strong>${esc(title)}</strong></div>
            <p>${esc(detail)}</p>
          </div>`;
        }).join('')}</div>`
      : `<div class="gpWarnItem is-ok"><div class="gpWarnHead"><span class="gpWarnTag">${en ? 'Clean' : '完整兼容'}</span><strong>${en ? 'No notation downgrades detected in this score' : '当前曲谱未检测到记谱功能降级'}</strong></div><p>${en ? 'Standard tuning, uniform capo, frets, harmonics, H/P, slides, and rhythms map cleanly to Guitar Pro 7/8.' : '当前调弦、变调夹、品位、泛音、击勾弦、滑音与时值均可直接映射到 Guitar Pro 7/8。'}</p></div>`;

    const lead = report.hasDowngrades
      ? (en
          ? `<p class="gpWarnLead">Detected <b>${report.warnCount}</b> Genmu-exclusive feature(s) that Guitar Pro (.gp) cannot represent losslessly:</p>`
          : `<p class="gpWarnLead">检测到 <b>${report.warnCount}</b> 项弦木专属特性在导出为 Guitar Pro (.gp) 时将发生降级：</p>`)
      : (en
          ? `<p class="gpWarnLead">Ready to export a native Guitar Pro 7/8 (.gp) file:</p>`
          : `<p class="gpWarnLead">即将导出原生 Guitar Pro 7/8 (.gp) 乐谱文件：</p>`);

    const footerNote = en
      ? `<p class="muted" style="margin:10px 0 0">Tip: Keep <code>.genmu.json</code> as your lossless master project to preserve full Wood 2.28 acoustics, spider capos, and 5×5 body percussion.</p>`
      : `<p class="muted" style="margin:10px 0 0">提示：建议始终保留 <code>.genmu.json</code> 作为无损主工程，以完整保存原木 2.28 声学参数、蜘蛛变调夹与 5×5 琴箱敲击。</p>`;

    dialog(
      en ? 'Export Guitar Pro (.gp) — Compatibility Notice' : '导出 Guitar Pro (.gp) · 功能降级说明',
      `<div class="gtp-modal">${lead}${listHtml}${footerNote}</div>`,
      report.hasDowngrades ? (en ? 'Export .gp Anyway' : '了解并继续导出 .gp') : (en ? 'Export .gp' : '导出 .gp'),
      async () => {
        try {
          const { blob } = exportGPBlob(project);
          const fname = (project.title || '未命名曲谱') + '.gp';
          const res = typeof saveExportFile === 'function'
            ? await saveExportFile(blob, fname)
            : (saveFile(blob, fname), { saved: true, cancelled: false, fileName: fname });
          if (res?.cancelled) {
            notify(en ? 'Guitar Pro export cancelled' : '已取消导出 .gp');
          } else {
            notify(en
              ? ('Exported Guitar Pro 7/8 (.gp): ' + (res?.path || res?.fileName || fname))
              : ('已导出 Guitar Pro 7/8 (.gp)：' + (res?.path || res?.fileName || fname)));
          }
        } catch (e) {
          notify((en ? 'Export .gp failed: ' : '导出 .gp 失败：') + e.message);
        }
      }
    );
  }

  async function doExportMusicXML() {
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (typeof exportMusicXMLBlob !== 'function') return notify(en ? 'MusicXML module is not loaded' : 'MusicXML 模块未加载');
    try {
      const blob = exportMusicXMLBlob(project);
      const fname = (project.title || (en ? 'Untitled' : '未命名曲谱')) + '.musicxml';
      const res = typeof saveExportFile === 'function'
        ? await saveExportFile(blob, fname)
        : (saveFile(blob, fname), { saved: true, cancelled: false, fileName: fname });
      if (res?.cancelled) {
        notify(en ? 'MusicXML export cancelled' : '已取消导出 MusicXML');
      } else {
        notify(en
          ? ('Exported MusicXML 4.0: ' + (res?.path || res?.fileName || fname))
          : ('已导出多轨 MusicXML 4.0：' + (res?.path || res?.fileName || fname)));
      }
    } catch (e) {
      notify((en ? 'MusicXML export failed: ' : '导出 MusicXML 失败：') + e.message);
    }
  }

  async function doExportMidi() {
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (!window.PracticeKit?.exportMidi) return notify(en ? 'MIDI module is not loaded' : 'MIDI 模块未加载');
    try {
      const blob = PracticeKit.exportMidi(project, tm);
      const midiWarns = PracticeKit.exportMidi.lastWarnings || PracticeKit.encodeMidiBytes?.lastWarnings || [];
      const fname = (project.title || (en ? 'Untitled' : '未命名曲谱')) + '.mid';
      const res = typeof saveExportFile === 'function'
        ? await saveExportFile(blob, fname)
        : (saveFile(blob, fname), { saved: true, cancelled: false, fileName: fname });
      if (res?.cancelled) {
        notify(en ? 'MIDI export cancelled' : '已取消导出 MIDI');
      } else {
        const hasChLimit = midiWarns.some(w => w.code === 'MIDI_CHANNEL_LIMIT');
        const hasWidePb = midiWarns.some(w => w.code === 'MIDI_WIDE_PITCH_BEND');
        const warnParts = [];
        if (hasChLimit) warnParts.push(en ? 'exceeded 15 melodic MIDI channels (some tracks share a channel)' : '超出 15 条旋律 MIDI 通道上限（部分轨道共享通道）');
        if (hasWidePb) warnParts.push(en ? 'wide pitch-bend range (>±12 st)' : '含超 ±12 半音宽幅弯音');
        const warnSuffix = warnParts.length ? (en ? ` [Warning: ${warnParts.join('; ')}]` : `（警告：${warnParts.join('；')}）`) : '';
        notify((en
          ? ('Exported MIDI: ' + (res?.path || res?.fileName || fname))
          : ('已导出多轨 MIDI：' + (res?.path || res?.fileName || fname))) + warnSuffix);
      }
    } catch (e) {
      notify((en ? 'MIDI export failed: ' : '导出 MIDI 失败：') + e.message);
    }
  }

  const _fallbackTabSaveQueues = new Map();
  const _desktopPathSaveQueues = new Map();

  function enqueueSaveMap(map, key, task) {
    const k = key == null || key === '' ? '__default__' : String(key);
    const prev = map.get(k) || Promise.resolve();
    const next = prev.catch(() => {}).then(task);
    const tail = next.then(() => {}, () => {});
    map.set(k, tail);
    tail.finally(() => {
      if (map.get(k) === tail) map.delete(k);
    });
    return next;
  }

  function serializeTabSave(tabKey, task) {
    if (typeof window.CommandKit?.serializeTabSave === 'function') {
      return window.CommandKit.serializeTabSave(tabKey, task);
    }
    return enqueueSaveMap(_fallbackTabSaveQueues, tabKey, task);
  }

  function normalizeDesktopPathKey(rawPath) {
    const s = String(rawPath || '').trim().replace(/\\/g, '/');
    if (!s) return '';
    return /^[a-zA-Z]:\//.test(s) ? s.toLowerCase() : s;
  }

  function serializeDesktopPath(pathKey, task) {
    const norm = normalizeDesktopPathKey(pathKey);
    if (!norm) return task();
    return enqueueSaveMap(_desktopPathSaveQueues, norm, task);
  }

  async function saveScoreSmart() {
    const saveToken = scoreTabs?.beginSave?.();
    const targetProject = saveToken?.project || project;
    if (!targetProject || typeof targetProject !== 'object') {
      if (saveToken) scoreTabs?.abortSave?.(saveToken);
      return { saved: false, error: 'No active project' };
    }
    if (!saveToken) {
      if (typeof syncActiveTrack === 'function') syncActiveTrack(targetProject);
      window.PracticeKit?.recent?.ensureScoreId?.(targetProject);
    }
    const jsonText = saveToken?.jsonText || JSON.stringify(targetProject);
    const scoreId = targetProject.scoreId || window.PracticeKit?.recent?.getScoreId?.(targetProject) || '';
    const tabKey = saveToken?.tabId || W.host.getTabId();
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const fileName = (targetProject.title || '未命名曲谱') + '.genmu.json';

    return await serializeTabSave(tabKey, async () => {
      // 1. Desktop (Tauri): strict in-place overwrite for external/bound files, else transparent local Scores library!
      if (window.GenmuDesktop?.isDesktop && typeof window.GenmuDesktop.saveInPlace === 'function') {
        try {
          const boundPath = typeof window.GenmuDesktop.getProjectPath === 'function'
            ? window.GenmuDesktop.getProjectPath(targetProject)
            : null;
          const res = await serializeDesktopPath(boundPath, () =>
            window.GenmuDesktop.saveInPlace(fileName, jsonText, targetProject)
          );
          if (res?.cancelled) {
            scoreTabs?.abortSave?.(saveToken);
            return { saved: false, cancelled: true, method: 'desktop' };
          }
          if (!res?.saved) {
            scoreTabs?.abortSave?.(saveToken);
            const msg = res?.error || (en ? 'Desktop storage did not confirm write.' : '桌面端存储未确认写入成功。');
            notify((en ? 'Desktop save failed: ' : '保存失败：') + msg);
            return { saved: false, error: msg, method: 'desktop' };
          }
          const committed = saveToken
            ? scoreTabs?.commitSave?.(saveToken, jsonText)
            : { committed: true, stale: false, clean: true };
          const isCommitted = Boolean(committed && committed.committed && !committed.stale);
          const isClean = Boolean(isCommitted && committed.clean);
          if (isClean && window.CommandKit?.autoDraft) {
            try { await CommandKit.autoDraft.clear(tabKey); } catch (_) {}
          }
          notify(res.location === 'inplace'
            ? (en ? ('Saved in place: ' + (res.fileName || fileName)) : ('已原地保存：' + (res.fileName || fileName)))
            : (en ? ('Saved to Library: ' + (res.fileName || fileName)) : ('已保存到曲谱库：' + (res.fileName || fileName))));
          return {
            saved: true,
            method: 'desktop',
            location: res.location,
            path: res.path || '',
            fileName: res.fileName || fileName,
            clean: isClean
          };
        } catch (err) {
          scoreTabs?.abortSave?.(saveToken);
          const msg = err?.message || String(err);
          notify((en ? 'Desktop save failed: ' : '保存失败：') + msg);
          return { saved: false, error: msg, method: 'desktop' };
        }
      }

      // 2. Web HTTPS with an ALREADY-bound File System Access handle -> silent in-place overwrite (no picker popup)
      if (window.CommandKit?.getTabFileHandle?.(tabKey) && window.CommandKit?.saveProjectInPlace) {
        return await CommandKit.saveProjectInPlace(targetProject, W.host, {
          tabKey,
          saveToken,
          jsonText,
          _tabSerialized: true
        });
      }

      // 3. Web / Standalone HTML default: silent save into uncapped local IndexedDB library (zero download spam!)
      if (window.PracticeKit?.recent?.save) {
        try {
          const snapshotToSave = JSON.parse(jsonText);
          const savedRec = await PracticeKit.recent.save(snapshotToSave, { forceBrowser: true, id: scoreId || targetProject.scoreId });
          if (!savedRec || !savedRec.id) {
            throw new Error(en ? 'Local library did not confirm write.' : '本地曲谱库未确认写入成功。');
          }
          const committed = saveToken
            ? scoreTabs?.commitSave?.(saveToken, jsonText)
            : { committed: true, stale: false, clean: true };
          const isCommitted = Boolean(committed && committed.committed && !committed.stale);
          const isClean = Boolean(isCommitted && committed.clean);
          if (isClean && window.CommandKit?.autoDraft) {
            try { await CommandKit.autoDraft.clear(tabKey); } catch (_) {}
          }
          notify(en
            ? ('Saved to Local Library: "' + (targetProject.title || 'Untitled') + '" (use File → Export Project for a file copy)')
            : ('已保存到本地曲谱库：「' + (targetProject.title || '未命名曲谱') + '」（导出文件请点「文件 → 导出工程」）'));
          return { saved: true, method: 'idb', id: savedRec.id, clean: isClean };
        } catch (err) {
          scoreTabs?.abortSave?.(saveToken);
          const msg = err?.message || String(err);
          notify((en
            ? 'Save failed (local storage unavailable; unsaved changes & draft preserved — use File → Export Project): '
            : '保存失败（本地存储不可用，已保留未保存状态与草稿，请使用「文件 → 导出工程」备份）：') + msg);
          return { saved: false, error: msg, method: 'idb' };
        }
      }

      // Fallback if library unavailable
      return await doExportProject({ saveToken, jsonText, tabKey, _tabSerialized: true });
    });
  }

  async function doExportProject(opts = {}) {
    const saveToken = opts.saveToken || scoreTabs?.beginSave?.();
    const targetProject = saveToken?.project || project;
    if (!saveToken) {
      if (typeof syncActiveTrack === 'function') syncActiveTrack(targetProject);
      window.PracticeKit?.recent?.ensureScoreId?.(targetProject);
    }
    const jsonText = opts.jsonText || saveToken?.jsonText || JSON.stringify(targetProject);
    const scoreId = targetProject?.scoreId || window.PracticeKit?.recent?.getScoreId?.(targetProject) || '';
    const tabKey = opts.tabKey || saveToken?.tabId || W.host.getTabId();
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const fname = (targetProject.title || '未命名曲谱') + '.genmu.json';

    const runExport = async () => {
      try {
        const blob = new Blob([jsonText], { type: 'application/json' });
        const res = typeof saveExportFile === 'function'
          ? await saveExportFile(blob, fname)
          : (saveFile(blob, fname), { saved: true, cancelled: false, method: 'download', fileName: fname });
        if (res?.cancelled) {
          scoreTabs?.abortSave?.(saveToken);
          notify(en ? 'Project export cancelled' : '已取消导出工程');
          return { saved: false, cancelled: true, method: res.method || 'export' };
        }
        const committed = saveToken
          ? scoreTabs?.commitSave?.(saveToken, jsonText)
          : { committed: true, stale: false, clean: true };
        const isCommitted = Boolean(committed && committed.committed && !committed.stale);
        const isClean = Boolean(isCommitted && committed.clean);
        if (isClean && window.CommandKit?.autoDraft) {
          try { await CommandKit.autoDraft.clear(tabKey); } catch (_) {}
        }
        if (isCommitted && window.PracticeKit?.recent?.save && !window.GenmuDesktop?.isDesktop) {
          try { await PracticeKit.recent.save(JSON.parse(jsonText), { forceBrowser: true, id: scoreId || targetProject.scoreId }); } catch (_) {}
        }
        notify(en
          ? ('Exported project file: ' + (res?.path || res?.fileName || fname))
          : ('已导出工程文件：' + (res?.path || res?.fileName || fname)));
        return { saved: true, method: res?.method || 'blob', path: res?.path || '', fileName: res?.fileName || fname, clean: isClean };
      } catch (err) {
        scoreTabs?.abortSave?.(saveToken);
        const msg = err?.message || String(err);
        notify((en ? 'Export failed: ' : '导出失败：') + msg);
        return { saved: false, error: msg, method: 'blob' };
      }
    };

    if (opts._tabSerialized) return await runExport();
    return await serializeTabSave(tabKey, runExport);
  }

  async function doSaveAsProject() {
    const saveToken = scoreTabs?.beginSave?.();
    const targetProject = saveToken?.project || project;
    if (!saveToken) {
      if (typeof syncActiveTrack === 'function') syncActiveTrack(targetProject);
      window.PracticeKit?.recent?.ensureScoreId?.(targetProject);
    }
    const jsonText = saveToken?.jsonText || JSON.stringify(targetProject);
    const tabKey = saveToken?.tabId || W.host.getTabId();
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const fname = (targetProject.title || '未命名曲谱') + '.genmu.json';

    return await serializeTabSave(tabKey, async () => {
      if (window.GenmuDesktop?.isDesktop && typeof window.GenmuDesktop.saveAs === 'function') {
        try {
          const res = await window.GenmuDesktop.saveAs(fname, jsonText, targetProject);
          if (res?.saved) {
            const committed = saveToken
              ? scoreTabs?.commitSave?.(saveToken, jsonText)
              : { committed: true, stale: false, clean: true };
            const isCommitted = Boolean(committed && committed.committed && !committed.stale);
            const isClean = Boolean(isCommitted && committed.clean);
            if (isClean && window.CommandKit?.autoDraft) {
              try { await CommandKit.autoDraft.clear(tabKey); } catch (_) {}
            }
            notify(en ? ('Saved as: ' + (res.fileName || fname)) : ('已另存工程：' + (res.fileName || fname)));
            return { saved: true, method: 'desktop', fileName: res.fileName || fname, path: res.path || '', clean: isClean };
          }
          scoreTabs?.abortSave?.(saveToken);
          if (!res?.cancelled) {
            const msg = res?.error || (en ? 'Save As did not complete.' : '另存为未能完成。');
            notify((en ? 'Save As failed: ' : '另存为失败：') + msg);
            return { saved: false, error: msg, method: 'desktop' };
          }
          return { saved: false, cancelled: true, method: 'desktop' };
        } catch (err) {
          scoreTabs?.abortSave?.(saveToken);
          const msg = err?.message || String(err);
          notify((en ? 'Save As failed: ' : '另存为失败：') + msg);
          return { saved: false, error: msg, method: 'desktop' };
        }
      }
      if (window.CommandKit?.saveProjectInPlace) {
        return await CommandKit.saveProjectInPlace(targetProject, W.host, {
          saveAs: true,
          tabKey,
          saveToken,
          jsonText,
          _tabSerialized: true
        });
      }
      return await doExportProject({ saveToken, jsonText, tabKey, _tabSerialized: true });
    });
  }

  // ---- Unified Multi-Track GP / MusicXML / JSON File Importer ----
  async function importScoreFile(file) {
    if (!file) return;
    const en = window.GenmuI18n?.getLang?.() === 'en';
    try {
      if (file.size > 30000000) throw Error(en ? 'File exceeds 30 MB. Please choose a smaller score file.' : '文件超过 30 MB，请选择较小的曲谱文件。');
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.json')) {
        const p = validate(JSON.parse(await file.text()));
        W.host.openProject(p);
        if (window.GenmuDesktop?.isDesktop && !window.GenmuDesktop.getProjectPath?.(p) && typeof window.GenmuDesktop.importToLibrary === 'function') {
          window.GenmuDesktop.importToLibrary(p).catch(() => {});
        }
        notify(en
          ? ('Opened project "' + p.title + '" (' + p.bars.length + ' bars · ' + (p.tracks?.length || 1) + ' track(s))')
          : ('已打开工程「' + p.title + '」（' + p.bars.length + ' 小节 · ' + (p.tracks?.length || 1) + ' 轨）'));
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      checkZipSafety(bytes, en);
      const gpSettings = new alphaTab.Settings();
      if (gpSettings.importer) gpSettings.importer.maxDecodingBufferSize = MAX_ALPHATAB_DECODE_BYTES;
      const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, gpSettings);
      const allTracks = typeof gpAllTracks === 'function' ? gpAllTracks(score) : [];
      const guitars = allTracks.filter(t => t.kind === 'guitar');
      const percs = allTracks.filter(t => t.kind === 'percussion');
      if (!guitars.length && !percs.length) {
        throw Error(en ? 'No importable 6-string guitar or percussion tracks found.' : '没有找到可导入的六弦吉他或打击乐轨道。');
      }
      const baseName = file.name.replace(/\.[^.]+$/, '');

      // Clean multi-track import dialog
      const esc = escapeHtml;
      const gList = guitars.map(g =>
        `<label class="gtp-row" style="margin:4px 0"><input type="checkbox" class="impTrackChk" value="${g.trackIndex}:${g.staffIndex}" checked><span><b class="mono">${en ? '[Guitar]' : '[吉他]'}</b> ${esc(g.label)}${g.capo ? ' · Capo ' + g.capo : ''}</span></label>`
      ).join('');
      const pList = percs.length
        ? `<label class="gtp-row" style="margin:8px 0 4px"><input type="checkbox" id="impIncludePerc" checked><span><b class="mono">${en ? '[Perc → Body]' : '[打击 → 琴箱]'}</b> ${en ? `Import ${percs.length} percussion track(s) (${esc(percs.map(p => p.name).join(', '))})` : `导入 ${percs.length} 条打击乐轨（${esc(percs.map(p => p.name).join('、'))}）`}</span></label>`
        : '';
      const scrollOpt = guitars.length > 1
        ? `<label class="gtp-row" style="margin:4px 0"><input type="checkbox" id="impMergeCapo" checked><span>${en ? 'Auto-merge non-overlapping rolling-capo continuation tracks with identical tuning' : '自动合并同调弦、时间不重叠的滚动变调夹续接轨'}</span></label>`
        : '';
      const html = `<div class="gtp-modal">
        <p style="margin:0">${en
          ? `Detected <b>${guitars.length}</b> guitar track(s)${percs.length ? ' and <b>' + percs.length + '</b> percussion track(s), mapped to acoustic guitar body percussion' : ''}.`
          : `识别到 <b>${guitars.length}</b> 条吉他轨${percs.length ? '与 <b>' + percs.length + '</b> 条打击乐轨，打击乐将映射为原声吉他琴箱敲击' : ''}。`}</p>
        <div class="gtp-modal-sec">${gList}${pList}${scrollOpt}</div>
      </div>`;

      dialog((en ? 'Import Multi-Track Score · ' : '导入多轨曲谱 · ') + baseName, html, en ? 'Import Score' : '导入曲谱', () => {
        try {
          const picked = [...document.querySelectorAll('.impTrackChk:checked')].map(el => el.value);
          const mergeScrollCapo = $('impMergeCapo') ? $('impMergeCapo').checked : true;
          const includePercussion = $('impIncludePerc') ? $('impIncludePerc').checked : false;
          let p;
          if (typeof fromGPProject === 'function') {
            p = fromGPProject(score, {
              name: baseName,
              selectedKeys: picked.length ? picked : null,
              mergeScrollCapo,
              includePercussion
            });
          } else {
            p = fromGP(score, guitars[0].staff, baseName, includePercussion);
          }
          W.host.openProject(p);
          if (window.GenmuDesktop?.isDesktop && typeof window.GenmuDesktop.importToLibrary === 'function') {
            window.GenmuDesktop.importToLibrary(p).catch(() => {});
          }
          notify(en
            ? ('Imported "' + p.title + '" into Library: ' + p.bars.length + ' bars · ' + p.tracks.length + ' track(s)')
            : ('已导入并收入曲谱库「' + p.title + '」：' + p.bars.length + ' 小节 · ' + p.tracks.length + ' 轨'));
        } catch (err) {
          notify((en ? 'Import failed: ' : '导入失败：') + err.message);
        }
      });
    } catch (e) {
      notify((en ? 'Import failed: ' : '导入失败：') + (e.message || String(e)).slice(0, 140));
    }
  }
  window.importScoreFile = importScoreFile;


  // ---- Desktop OTA Updater & Web/PWA Update Check ----
  const UPD_AUTO_KEY = 'genmu_auto_update_check_v1';
  const UPD_LAST_KEY = 'genmu_last_update_check_v1';
  const UPD_SKIP_KEY = 'genmu_skip_update_ver_v1';
  const UPD_MIRROR_KEY = 'genmu_updater_mirror_v1';
  const UPD_CHANNEL_KEY = 'genmu_updater_channel_v1';
  const UPD_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
  const UPD_APP_VERSION = '0.2.5';
  const UPD_RELEASES_URL = 'https://github.com/g1331/Genmu/releases';
  const UPD_STABLE_ENDPOINT = 'https://github.com/g1331/Genmu/releases/latest/download/latest.json';
  const UPD_NIGHTLY_ENDPOINT = 'https://github.com/g1331/Genmu/releases/download/nightly/latest.json';

  const updaterState = {
    info: null,
    lastCheck: null,
    checking: false,
    downloading: false,
    progress: null,
    error: '',
    pwaStatus: '',
    pwaWaitingReg: null,
    unlistenProgress: null,
  };

  function getTauriCore() {
    return window.__TAURI__?.core || null;
  }

  function isDesktopUpdaterEnv() {
    return typeof getTauriCore()?.invoke === 'function';
  }

  function getAutoUpdatePref() {
    try { return localStorage.getItem(UPD_AUTO_KEY) !== '0'; } catch (_) { return true; }
  }

  function setAutoUpdatePref(enabled) {
    try { localStorage.setItem(UPD_AUTO_KEY, enabled ? '1' : '0'); } catch (_) {}
  }

  function getSavedMirrorEndpoint() {
    try { return (localStorage.getItem(UPD_MIRROR_KEY) || '').trim(); } catch (_) { return ''; }
  }

  function setSavedMirrorEndpoint(val) {
    try {
      const clean = String(val || '').trim();
      if (clean) localStorage.setItem(UPD_MIRROR_KEY, clean);
      else localStorage.removeItem(UPD_MIRROR_KEY);
    } catch (_) {}
  }

  function getSkippedUpdateVersion() {
    try { return (localStorage.getItem(UPD_SKIP_KEY) || '').trim(); } catch (_) { return ''; }
  }

  function setSkippedUpdateVersion(ver) {
    try {
      const clean = String(ver || '').trim();
      if (clean) localStorage.setItem(UPD_SKIP_KEY, clean);
      else localStorage.removeItem(UPD_SKIP_KEY);
    } catch (_) {}
  }

  function detectBuildChannel(ver) {
    const v = String(ver || updaterState.info?.version || UPD_APP_VERSION).toLowerCase();
    return v.includes('-nightly') ? 'nightly' : 'stable';
  }

  function getDefaultUpdaterChannel() {
    const infoCh = updaterState.info?.currentChannel;
    if (infoCh === 'nightly' || infoCh === 'stable') return infoCh;
    return detectBuildChannel(updaterState.info?.version || UPD_APP_VERSION);
  }

  function getSavedUpdaterChannel() {
    try {
      const raw = (localStorage.getItem(UPD_CHANNEL_KEY) || '').trim().toLowerCase();
      if (raw === 'stable' || raw === 'nightly') return raw;
    } catch (_) {}
    return getDefaultUpdaterChannel();
  }

  function setSavedUpdaterChannel(channel) {
    try {
      const clean = String(channel || '').trim().toLowerCase();
      if (clean === 'stable' || clean === 'nightly') {
        localStorage.setItem(UPD_CHANNEL_KEY, clean);
      }
    } catch (_) {}
  }

  function updateStatusPillUI() {
    const pill = $('updateAvailableBtn');
    if (!pill) return;
    const en = window.GenmuI18n?.getLang?.() === 'en';
    const chk = updaterState.lastCheck;
    if (chk && chk.status === 'available' && chk.version && chk.version !== getSkippedUpdateVersion()) {
      const vLabel = chk.version.startsWith('v') ? chk.version : 'v' + chk.version;
      if (chk.isChannelSwitch) {
        const chNameEn = chk.channel === 'nightly' ? 'Nightly' : 'Stable';
        const chNameZh = chk.channel === 'nightly' ? '夜间版' : '正式版';
        pill.textContent = en ? `Switch ${vLabel}` : `切换 ${vLabel}`;
        pill.title = en
          ? `Switch to ${chNameEn} ${vLabel} — click to review`
          : `切换至${chNameZh} ${vLabel}，点击查看更新`;
      } else {
        pill.textContent = en ? `Update ${vLabel}` : `发现新版本 ${vLabel}`;
        pill.title = en ? `Genmu ${vLabel} is available — click to review` : `弦木 ${vLabel} 已发布，点击查看更新`;
      }
      pill.hidden = false;
    } else {
      pill.hidden = true;
    }
  }

  function formatInstallKindLabel(kind, canAuto, en) {
    if (kind === 'nsis' || kind === 'msi' || kind === 'installed') {
      return en ? 'Installed · Auto OTA' : '安装版 · 支持自动更新';
    }
    if (kind === 'app') {
      return en ? 'macOS App · Auto OTA' : 'macOS 应用 · 支持自动更新';
    }
    if (kind === 'appimage') {
      return en ? 'AppImage · Auto OTA' : 'AppImage · 支持自动更新';
    }
    if (kind === 'portable') {
      return en ? 'Portable · Manual Download' : '便携版 · 手动下载更新';
    }
    if (kind === 'package') {
      return en ? 'System Package · Manual Download' : '系统包安装 · 手动下载更新';
    }
    return canAuto
      ? (en ? 'Desktop · Auto OTA' : '桌面端 · 支持自动更新')
      : (en ? 'Desktop · Manual Download' : '桌面端 · 手动下载');
  }

  function fmtUpdateBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return '0 MB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  async function ensureUpdaterInfo(forceRefresh = false) {
    if (!isDesktopUpdaterEnv()) return null;
    if (updaterState.info && !forceRefresh) return updaterState.info;
    try {
      const info = await getTauriCore().invoke('get_updater_info');
      updaterState.info = {
        ...info,
        currentChannel: info?.currentChannel || detectBuildChannel(info?.version || UPD_APP_VERSION),
        nightlyEndpoint: info?.nightlyEndpoint || UPD_NIGHTLY_ENDPOINT,
      };
    } catch (_) {
      updaterState.info = {
        version: UPD_APP_VERSION,
        currentChannel: detectBuildChannel(UPD_APP_VERSION),
        platform: 'desktop',
        arch: '',
        installKind: 'unknown',
        canAutoUpdate: false,
        defaultEndpoint: UPD_STABLE_ENDPOINT,
        nightlyEndpoint: UPD_NIGHTLY_ENDPOINT,
        releasePageUrl: UPD_RELEASES_URL,
      };
    }
    return updaterState.info;
  }

  async function performUpdateCheck(opts = {}) {
    const en = window.GenmuI18n?.getLang?.() === 'en';
    updaterState.error = '';
    updaterState.pwaStatus = '';

    if (isDesktopUpdaterEnv()) {
      updaterState.checking = true;
      if (opts.onRender) opts.onRender();
      try {
        await ensureUpdaterInfo(!!opts.refreshInfo);
        const customEndpoint = (opts.customEndpoint !== undefined ? opts.customEndpoint : getSavedMirrorEndpoint()).trim();
        const channel = (opts.channel === 'nightly' || opts.channel === 'stable')
          ? opts.channel
          : getSavedUpdaterChannel();
        const res = await getTauriCore().invoke('check_for_update', {
          customEndpoint: customEndpoint || null,
          channel,
        });
        updaterState.lastCheck = res;
        try { localStorage.setItem(UPD_LAST_KEY, String(Date.now())); } catch (_) {}
        if (res.status === 'available' && res.version && !opts.silent) {
          // Manual check clears any previous "skip this version" suppression for the discovered release
          if (getSkippedUpdateVersion() === res.version) setSkippedUpdateVersion('');
        }
        updateStatusPillUI();
        return res;
      } catch (err) {
        const msg = err?.message || String(err || (en ? 'Update check failed' : '检查更新失败'));
        if (!opts.silent) updaterState.error = msg;
        return null;
      } finally {
        updaterState.checking = false;
        if (opts.onRender) opts.onRender();
      }
    }

    // Web / PWA fallback
    updaterState.checking = true;
    if (opts.onRender) opts.onRender();
    try {
      if (location.protocol !== 'file:' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting) {
            updaterState.pwaWaitingReg = reg;
            updaterState.pwaStatus = en
              ? 'A newer PWA version has been downloaded in the background. Reload to apply it.'
              : '已在后台拉取到新版 PWA 资源，刷新页面即可立即生效。';
          } else {
            updaterState.pwaWaitingReg = null;
            updaterState.pwaStatus = en
              ? `PWA is up to date (v${UPD_APP_VERSION}). Updates apply automatically via Service Worker.`
              : `当前 PWA 已是最新版本（v${UPD_APP_VERSION}），后续版本会通过 Service Worker 自动热更新。`;
          }
          return { status: reg.waiting ? 'pwa_ready' : 'up_to_date', currentVersion: UPD_APP_VERSION };
        }
      }
      updaterState.pwaStatus = en
        ? `Running standalone offline edition (v${UPD_APP_VERSION}). Visit GitHub Releases to download newer builds or the Desktop app with built-in OTA.`
        : `当前为单文件离线版（v${UPD_APP_VERSION}），请前往 GitHub Releases 获取新版，或安装桌面端以启用应用内自动 OTA 更新。`;
      return { status: 'standalone', currentVersion: UPD_APP_VERSION };
    } catch (err) {
      updaterState.error = err?.message || String(err);
      return null;
    } finally {
      updaterState.checking = false;
      if (opts.onRender) opts.onRender();
    }
  }

  async function openExternalReleasePage(url) {
    const target = url || UPD_RELEASES_URL;
    if (isDesktopUpdaterEnv()) {
      try {
        await getTauriCore().invoke('open_release_page', { url: target });
        return;
      } catch (err) {
        notify(err?.message || String(err));
        return;
      }
    }
    window.open(target, '_blank', 'noopener,noreferrer');
  }

  async function startDesktopUpdateInstall(onRender) {
    const en = window.GenmuI18n?.getLang?.() === 'en';
    if (!isDesktopUpdaterEnv() || updaterState.downloading) return;

    // Protect unsaved user edits before installer restarts the app
    if (typeof dirty !== 'undefined' && dirty) {
      const ok = window.confirm(
        en
          ? 'You have unsaved changes in the current score. Installing the update will restart Genmu. Continue without saving?'
          : '当前曲谱还有未保存的改动，安装更新后将自动重启弦木。确定继续更新吗？'
      );
      if (!ok) return;
    }

    updaterState.downloading = true;
    updaterState.error = '';
    updaterState.progress = { stage: 'downloading', downloaded: 0, total: null, percent: 0 };
    onRender();

    try {
      const tauriEvent = window.__TAURI__?.event;
      if (tauriEvent?.listen) {
        if (updaterState.unlistenProgress) {
          try { updaterState.unlistenProgress(); } catch (_) {}
          updaterState.unlistenProgress = null;
        }
        updaterState.unlistenProgress = await tauriEvent.listen('genmu://update-progress', ev => {
          updaterState.progress = ev?.payload || updaterState.progress;
          onRender();
        });
      }
      await getTauriCore().invoke('download_and_install_update');
    } catch (err) {
      updaterState.error = err?.message || String(err || (en ? 'Update installation failed' : '下载或安装更新失败'));
    } finally {
      if (updaterState.unlistenProgress) {
        try { updaterState.unlistenProgress(); } catch (_) {}
        updaterState.unlistenProgress = null;
      }
      updaterState.downloading = false;
      onRender();
    }
  }

  function openUpdateDialog(opts = {}) {
    const isDesktop = isDesktopUpdaterEnv();
    let dlg = document.getElementById('genmuUpdateDialog');
    if (dlg) dlg.remove();
    dlg = document.createElement('dialog');
    dlg.id = 'genmuUpdateDialog';
    dlg.className = 'updDialog';
    document.body.appendChild(dlg);

    let mirrorDraft = getSavedMirrorEndpoint();

    const render = () => {
      const en = window.GenmuI18n?.getLang?.() === 'en';
      const info = updaterState.info;
      const curVer = info?.version || updaterState.lastCheck?.currentVersion || UPD_APP_VERSION;
      const isRunningNightly = detectBuildChannel(curVer) === 'nightly';
      const activeChannel = getSavedUpdaterChannel();
      const chk = updaterState.lastCheck;
      const hasUpdate = isDesktop && chk && chk.status === 'available' && chk.version;
      const isChannelSwitch = Boolean(hasUpdate && chk.isChannelSwitch);
      const targetChannel = chk?.channel || activeChannel;
      const canAuto = isDesktop && !!(chk ? chk.canAutoUpdate : info?.canAutoUpdate);
      const installKind = chk?.installKind || info?.installKind || (isDesktop ? 'desktop' : 'web');
      const releaseUrl = chk?.releaseUrl
        || (activeChannel === 'nightly'
          ? (isRunningNightly ? `${UPD_RELEASES_URL}/tag/v${curVer.replace(/^v/i, '')}` : `${UPD_RELEASES_URL}/tag/nightly`)
          : (info?.releasePageUrl || UPD_RELEASES_URL));

      let statusHtml = '';
      if (updaterState.error) {
        statusHtml = `
          <div class="updStatusBox err">
            <span class="updStatusDot err" aria-hidden="true"></span>
            <div class="updStatusContent">${escapeHtml(updaterState.error)}</div>
          </div>`;
      } else if (updaterState.downloading) {
        const p = updaterState.progress || {};
        const pct = typeof p.percent === 'number' ? p.percent : 0;
        const stageTxt = p.stage === 'installing'
          ? (en ? 'Verifying Ed25519 signature & installing…' : '正在校验 Ed25519 签名并安装…')
          : p.stage === 'restarting'
            ? (en ? 'Update installed — restarting Genmu…' : '安装完成，正在重启弦木…')
            : (en ? 'Downloading verified update package…' : '正在下载更新包…');
        const bytesTxt = p.total
          ? `${fmtUpdateBytes(p.downloaded)} / ${fmtUpdateBytes(p.total)}`
          : fmtUpdateBytes(p.downloaded || 0);
        statusHtml = `
          <div class="updStatusBox">
            <div class="updProgressWrap">
              <div class="updStageTitle">${escapeHtml(stageTxt)}</div>
              <div class="updProgressTrack"><div class="updProgressFill" style="width:${pct}%"></div></div>
              <div class="updProgressMeta"><span>${escapeHtml(bytesTxt)}</span><span>${pct}%</span></div>
            </div>
          </div>`;
      } else if (updaterState.checking) {
        const checkingTxt = activeChannel === 'nightly'
          ? (en ? 'Checking Nightly prerelease channel…' : '正在检查夜间版更新通道…')
          : (en ? 'Checking GitHub Releases for newer versions…' : '正在检查最新版本…');
        statusHtml = `
          <div class="updStatusBox">
            <span class="updStatusDot checking" aria-hidden="true"></span>
            <div class="updStatusContent">${escapeHtml(checkingTxt)}</div>
          </div>`;
      } else if (hasUpdate) {
        const nextLabel = chk.version.startsWith('v') ? chk.version : 'v' + chk.version;
        const dateStr = chk.date ? ` · ${escapeHtml(String(chk.date).slice(0, 10))}` : '';
        const targetLabelEn = targetChannel === 'nightly' ? 'Nightly' : 'Stable';
        const targetLabelZh = targetChannel === 'nightly' ? '夜间版' : '正式版';
        const titleText = isChannelSwitch
          ? (en ? `Switch to ${targetLabelEn} ${nextLabel}` : `切换至${targetLabelZh} ${nextLabel}`)
          : (en ? `New version available: ${nextLabel}` : `发现新版本：${nextLabel}`);
        const modeHint = canAuto
          ? (isChannelSwitch
              ? (en
                  ? `Switching channels installs ${targetLabelEn} ${nextLabel} with automatic Ed25519 signature verification. Your scores in Documents/Genmu/Scores are never touched.`
                  : `切换通道将安装${targetLabelZh} ${nextLabel}，下载后自动完成 Ed25519 签名校验，你在 Documents/Genmu/Scores 中的个人曲谱不受影响。`)
              : (en
                  ? 'Cryptographic Ed25519 signature is verified automatically before installation. Your scores in Documents/Genmu/Scores are never touched.'
                  : '下载后将自动完成 Ed25519 签名校验再安装，你在 Documents/Genmu/Scores 中的个人曲谱不受影响。'))
          : (en
              ? 'This build cannot self-replace in place (portable or system-managed package). Open GitHub Releases to download the new version.'
              : '当前为便携版或系统包管理器安装形态，不支持原地自覆盖，请点击下方按钮前往 Releases 下载新版。');
        statusHtml = `
          <div class="updStatusBox warn">
            <span class="updStatusDot warn" aria-hidden="true"></span>
            <div class="updStatusContent">
              <div class="updStatusTitle"><strong>${escapeHtml(titleText)}</strong><span class="muted">${dateStr}</span></div>
              <div class="updStatusHint">${escapeHtml(modeHint)}</div>
            </div>
          </div>
          ${chk.notes ? `<div class="updNotesWrap"><div class="updNotesLbl">${en ? 'Release Notes' : '更新说明'}</div><pre class="updNotes">${escapeHtml(chk.notes)}</pre></div>` : ''}`;
      } else if (isDesktop && chk && chk.status === 'up_to_date') {
        const upToDateTxt = activeChannel === 'nightly'
          ? (en ? `You are up to date on Nightly (v${curVer}).` : `当前夜间版已是最新（v${curVer}）。`)
          : (en ? `You are up to date (v${curVer}).` : `当前已是最新版本（v${curVer}）。`);
        statusHtml = `
          <div class="updStatusBox ok">
            <span class="updStatusDot ok" aria-hidden="true"></span>
            <div class="updStatusContent">${escapeHtml(upToDateTxt)}</div>
          </div>`;
      } else if (!isDesktop && updaterState.pwaStatus) {
        statusHtml = `
          <div class="updStatusBox">
            <span class="updStatusDot ok" aria-hidden="true"></span>
            <div class="updStatusContent">${escapeHtml(updaterState.pwaStatus)}</div>
          </div>`;
      } else {
        statusHtml = `
          <div class="updStatusBox">
            <span class="updStatusDot idle" aria-hidden="true"></span>
            <div class="updStatusContent">${en ? 'Click "Check Now" to check GitHub Releases for newer versions.' : '点击「立即检查」从 GitHub Releases 获取最新版本信息。'}</div>
          </div>`;
      }

      const modeBadgeText = isDesktop
        ? formatInstallKindLabel(installKind, canAuto, en)
        : (location.protocol === 'file:' ? (en ? 'Standalone HTML' : '单文件离线版') : 'Web / PWA');

      const channelDesc = activeChannel === 'nightly'
        ? (en ? 'Daily prerelease builds from main' : '来自 main 的每日夜间测试版')
        : (en ? 'Recommended stable releases' : '推荐使用的正式稳定版');
      const mirrorPlaceholder = activeChannel === 'nightly'
        ? (info?.nightlyEndpoint || UPD_NIGHTLY_ENDPOINT)
        : (info?.defaultEndpoint || UPD_STABLE_ENDPOINT);

      const desktopOptsHtml = isDesktop ? `
        <div class="updOpts">
          <div class="updChannelRow">
            <div class="updChannelMeta">
              <span class="updChannelLbl">${en ? 'Update Channel' : '更新通道'}</span>
              <span class="updChannelDesc">${escapeHtml(channelDesc)}</span>
            </div>
            <div class="updSeg" role="radiogroup" aria-label="${en ? 'Update Channel' : '更新通道'}">
              <button type="button" class="updSegBtn ${activeChannel === 'stable' ? 'active' : ''}" data-upd-channel="stable" role="radio" aria-checked="${activeChannel === 'stable' ? 'true' : 'false'}" ${updaterState.checking || updaterState.downloading ? 'disabled' : ''}>${en ? 'Stable' : '正式版'}</button>
              <button type="button" class="updSegBtn ${activeChannel === 'nightly' ? 'active' : ''}" data-upd-channel="nightly" role="radio" aria-checked="${activeChannel === 'nightly' ? 'true' : 'false'}" ${updaterState.checking || updaterState.downloading ? 'disabled' : ''}>${en ? 'Nightly' : '夜间版'}</button>
            </div>
          </div>
          <label class="updCheckRow">
            <input type="checkbox" id="updAutoCheck" ${getAutoUpdatePref() ? 'checked' : ''} ${updaterState.downloading ? 'disabled' : ''}>
            <span>${en ? 'Check for updates silently on startup (once every 24h)' : '启动时静默检查更新（每 24 小时最多一次，离线不打扰）'}</span>
          </label>
          <details class="updMirrorDet" ${mirrorDraft ? 'open' : ''}>
            <summary>${en ? 'Custom HTTPS mirror endpoint (optional)' : '自定义 HTTPS 更新镜像源（可选，适合加速访问 GitHub）'}</summary>
            <div class="updMirrorBody">
              <input type="url" id="updMirrorInput" value="${escapeHtml(mirrorDraft)}" placeholder="${escapeHtml(mirrorPlaceholder)}" ${updaterState.downloading ? 'disabled' : ''}>
              <small class="muted">${en ? 'Leave blank for official GitHub Releases. Only HTTPS .json endpoints are accepted; Ed25519 signature verification is always enforced.' : '留空使用官方 GitHub Releases；仅允许 HTTPS 的 .json 清单地址，下载后仍强制校验内置 Ed25519 公钥签名。'}</small>
            </div>
          </details>
        </div>` : '';

      let primaryBtn = '';
      if (hasUpdate && canAuto) {
        const installBtnLabel = isChannelSwitch
          ? (en ? 'Switch & Install' : '切换并安装')
          : (en ? 'Download & Install' : '立即下载并安装');
        primaryBtn = `<button type="button" class="primary" id="updInstallBtn" ${updaterState.downloading ? 'disabled' : ''}>${escapeHtml(installBtnLabel)}</button>`;
      } else if (hasUpdate && !canAuto) {
        primaryBtn = `<button type="button" class="primary" id="updOpenRelBtn">${en ? 'Open Download Page' : '前往 Releases 下载'}</button>`;
      } else if (!isDesktop && updaterState.pwaWaitingReg) {
        primaryBtn = `<button type="button" class="primary" id="updReloadPwaBtn">${en ? 'Reload to Update' : '刷新应用新版'}</button>`;
      } else {
        primaryBtn = `<button type="button" class="primary" id="updRecheckBtn" ${updaterState.checking || updaterState.downloading ? 'disabled' : ''}>${en ? 'Check Now' : '立即检查'}</button>`;
      }

      const skipBtn = hasUpdate && !updaterState.downloading
        ? `<button type="button" class="updGhostBtn" id="updSkipBtn">${en ? 'Skip This Version' : '跳过此版本'}</button>`
        : '';
      const relLinkBtn = !(hasUpdate && !canAuto)
        ? `<button type="button" class="updGhostBtn" id="updOpenRelBtn">${en ? 'Releases' : '发行页'}</button>`
        : '';

      dlg.innerHTML = `
        <div class="updModal">
          <div class="updHead">
            <div class="updHeadMain">
              <div class="updHeadRow">
                <h2>${en ? 'Software Updates' : '软件更新'}</h2>
                <span class="updBadge ${hasUpdate ? 'accent' : 'ok'}">${escapeHtml(modeBadgeText)}</span>
              </div>
              <div class="updVerRow">
                <span>Genmu v${escapeHtml(curVer)}</span>
                ${isRunningNightly ? '<span class="updNightlyBadge">Nightly</span>' : ''}
                ${hasUpdate ? `<span class="updVerArrow">→</span><span class="updVerNext">v${escapeHtml(chk.version.replace(/^v/i, ''))}</span>` : ''}
              </div>
            </div>
            <button type="button" class="updCloseIcon" id="updCloseIconBtn" aria-label="${en ? 'Close' : '关闭'}" ${updaterState.downloading ? 'disabled' : ''}>×</button>
          </div>
          <div class="updBody">
            ${statusHtml}
            ${desktopOptsHtml}
          </div>
          <div class="updActions">
            <div class="updActionsLeft">
              ${relLinkBtn}
              ${skipBtn}
            </div>
            <div class="updActionsRight">
              <button type="button" id="updCloseBtn" ${updaterState.downloading ? 'disabled' : ''}>${en ? 'Close' : '关闭'}</button>
              ${primaryBtn}
            </div>
          </div>
        </div>`;

      const autoCb = dlg.querySelector('#updAutoCheck');
      if (autoCb) autoCb.onchange = () => setAutoUpdatePref(autoCb.checked);
      const mirrorInput = dlg.querySelector('#updMirrorInput');
      if (mirrorInput) {
        mirrorInput.oninput = () => {
          mirrorDraft = mirrorInput.value.trim();
          setSavedMirrorEndpoint(mirrorDraft);
        };
      }
      dlg.querySelectorAll('[data-upd-channel]').forEach(btn => {
        btn.onclick = () => {
          if (updaterState.checking || updaterState.downloading) return;
          const nextCh = btn.dataset.updChannel;
          if (nextCh !== 'stable' && nextCh !== 'nightly') return;
          setSavedUpdaterChannel(nextCh);
          if (mirrorInput) {
            mirrorDraft = mirrorInput.value.trim();
            setSavedMirrorEndpoint(mirrorDraft);
          }
          performUpdateCheck({ channel: nextCh, customEndpoint: mirrorDraft, onRender: render });
        };
      });
      const closeHandler = () => { if (!updaterState.downloading) dlg.close(); };
      const closeBtn = dlg.querySelector('#updCloseBtn');
      if (closeBtn) closeBtn.onclick = closeHandler;
      const closeIconBtn = dlg.querySelector('#updCloseIconBtn');
      if (closeIconBtn) closeIconBtn.onclick = closeHandler;
      const recheckBtn = dlg.querySelector('#updRecheckBtn');
      if (recheckBtn) recheckBtn.onclick = () => {
        if (mirrorInput) {
          mirrorDraft = mirrorInput.value.trim();
          setSavedMirrorEndpoint(mirrorDraft);
        }
        performUpdateCheck({ channel: getSavedUpdaterChannel(), customEndpoint: mirrorDraft, onRender: render });
      };
      const installBtn = dlg.querySelector('#updInstallBtn');
      if (installBtn) installBtn.onclick = () => startDesktopUpdateInstall(render);
      const openRelBtn = dlg.querySelector('#updOpenRelBtn');
      if (openRelBtn) openRelBtn.onclick = () => openExternalReleasePage(releaseUrl);
      const skipBtnEl = dlg.querySelector('#updSkipBtn');
      if (skipBtnEl && chk?.version) {
        skipBtnEl.onclick = () => {
          setSkippedUpdateVersion(chk.version);
          updateStatusPillUI();
          dlg.close();
          notify(en ? `Skipped v${chk.version}` : `已跳过 v${chk.version}`);
        };
      }
      const reloadBtn = dlg.querySelector('#updReloadPwaBtn');
      if (reloadBtn) reloadBtn.onclick = () => location.reload();
    };

    dlg.addEventListener('cancel', e => {
      if (updaterState.downloading) e.preventDefault();
    });
    dlg.addEventListener('close', () => dlg.remove());
    render();
    dlg.showModal();
    if (opts.autoCheck) {
      performUpdateCheck({ refreshInfo: true, customEndpoint: mirrorDraft, onRender: render });
    } else if (isDesktop) {
      ensureUpdaterInfo(true).then(render);
    }
  }

  function scheduleStartupUpdateCheck() {
    if (!isDesktopUpdaterEnv()) return;
    if (!getAutoUpdatePref()) return;
    try {
      const last = Number(localStorage.getItem(UPD_LAST_KEY) || 0);
      if (last > 0 && Date.now() - last < UPD_CHECK_INTERVAL_MS) return;
    } catch (_) {}
    setTimeout(() => {
      if (!isDesktopUpdaterEnv() || !getAutoUpdatePref()) return;
      performUpdateCheck({ silent: true, refreshInfo: true });
    }, 4500);
  }

  window.GenmuUpdater = {
    openDialog: openUpdateDialog,
    check: performUpdateCheck,
    getChannel: getSavedUpdaterChannel,
    setChannel: setSavedUpdaterChannel,
    getState: () => ({
      info: updaterState.info,
      lastCheck: updaterState.lastCheck,
      checking: updaterState.checking,
      downloading: updaterState.downloading,
      error: updaterState.error,
      channel: getSavedUpdaterChannel(),
    }),
  };


  Object.assign(W, {
    UI_MODE_KEY, LAYOUT_KEY, STARTUP_MODE_KEY, DRAWER_TABS,
    MAX_ZIP_ENTRIES, MAX_ZIP_UNCOMPRESSED_BYTES, MAX_ALPHATAB_DECODE_BYTES,
    escapeHtml, safeHexColor, checkZipSafety,
    doExportGP, doExportMusicXML, doExportMidi,
    enqueueSaveMap, serializeTabSave, normalizeDesktopPathKey, serializeDesktopPath,
    saveScoreSmart, doExportProject, doSaveAsProject, importScoreFile,
    UPD_APP_VERSION, updaterState,
    getTauriCore, isDesktopUpdaterEnv, getAutoUpdatePref, setAutoUpdatePref,
    getSavedMirrorEndpoint, setSavedMirrorEndpoint, getSkippedUpdateVersion,
    setSkippedUpdateVersion, detectBuildChannel, getDefaultUpdaterChannel,
    getSavedUpdaterChannel, setSavedUpdaterChannel, updateStatusPillUI,
    formatInstallKindLabel, fmtUpdateBytes, ensureUpdaterInfo,
    performUpdateCheck, openExternalReleasePage, startDesktopUpdateInstall,
    openUpdateDialog, scheduleStartupUpdateCheck,
  });
})(typeof window !== 'undefined' ? window : globalThis);
