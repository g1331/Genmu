// Shared Guitar Pro beat-text technique marker protocol for Genmu.
// Single source of truth used by both packages/score/import-gp.js and
// packages/score/export-gp.js so human-readable fingerstyle markers round-trip
// symmetrically with strict token boundaries and zero annotation accumulation.

;(function () {
  'use strict';

  const SEP = ' · ';
  const NOTE_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const PC_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  function parseNoteNameMidi(str) {
    const m = String(str || '').trim().match(/^([A-Ga-g])([#♯b♭]?)(-?\d)$/);
    if (!m) return null;
    let pc = NOTE_PC[m[1].toUpperCase()];
    if (pc == null) return null;
    if (m[2] === '#' || m[2] === '♯') pc += 1;
    else if (m[2] === 'b' || m[2] === '♭') pc -= 1;
    const midi = (Number(m[3]) + 1) * 12 + pc;
    return midi >= 15 && midi <= 95 ? midi : null;
  }
  function midiToNoteLabel(midi) {
    const m = Math.max(15, Math.min(95, Math.round(midi)));
    return PC_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  }
  // Explicit Chinese fingerstyle slap/tap markers starting with '拍' (e.g. 拍泛音,
  // 拍弦, 拍板, 拍打, 拍击, standalone 拍 + separator/end), avoiding ordinary prose
  // such as 拍号变化 / 拍子 / 拍速变化 / 拍点.
  const SLAP_PREFIX_RE = /^拍(?:$|[\s+，,/·\-—(（]|泛音|弦|板|打|击|指板|面板|琴箱|琴体|箱|音孔|扫|闷|止|\d+\s*品)/;

  function splitSegments(rawText) {
    if (!rawText) return [];
    return String(rawText)
      .split(/\s*·\s*/)
      .map(s => s.trim())
      .filter(Boolean);
  }

  function isTimePrecededPm(sub) {
    // Guard ordinary clock/prose times such as "5 PM", "12:30 PM", "at PM", "by PM".
    return /(?:^|\s)(?:\d+(?::\d+)?|at|by|after|before|until|till)\s+PM$/i.test(sub);
  }

  /**
   * Parse Guitar Pro beat text into Genmu fingerstyle technique flags and
   * genuine user text. Canonical Genmu auto-tokens are separated from userText
   * only when applied to actual notes/techniques, guaranteeing idempotent
   * multi-round-trip stability without stripping legacy 3rd-party annotations.
   */
  function parseGpBeatText(rawText, opts = {}) {
    const thumbKey = !!opts.thumbKey;
    const hasNotes = opts.hasNotes !== false;
    const hasSlideLegato = !!opts.hasSlideLegato;
    const thumbEligible = opts.thumbEligible !== false;

    const res = {
      am: false,
      amDir: null, // 'down' | 'up' | null
      glance: false,
      nearBridge: false,
      muteHigh: false,
      thumb: false,
      tambora: false,
      boardSlap: false,
      roll: 0,
      tremoloMap: null,
      harmCapoShiftMap: null,
      snapMap: null,
      nailClickStrings: null,
      zoneMap: null,
      sfxList: [],
      sfxRest: false,
      sfxKeepRing: false,
      sfxKeepRingRest: false,
      onBeatGraceStrings: null,
      offsetAnnotations: [],
      tuningChanges: [],
      tuningCarry: [],
      openTapStrings: null,
      rightTap: false,
      rightTapStrings: null,
      catchBrush: false,
      clearTop: false,
      returnStyle: null,
      neckVib: false,
      graceSlide: false,
      pickupSlide: false,
      pm: false,
      hitBoard: false,
      slapPrefix: false,
      userText: '',
      segments: [],
    };

    const segments = splitSegments(rawText);
    res.segments = segments;
    if (!segments.length) return res;

    // Classify each top-level ' · ' segment so canonical auto-tokens can be
    // cleanly separated from free user text while legacy phrases stay intact.
    const entries = segments.map(seg => ({ seg, kind: 'user', amMod: null }));
    let maybeGlance = false;
    let maybeNearBridge = false;
    let maybeMuteHigh = false;

    for (const entry of entries) {
      const seg = entry.seg;
      let m;

      // 1. Pure canonical Genmu auto-tokens (exact segment match)
      if ((m = seg.match(/^AM([↓↑])?(?:\s+轻触)?$/))) {
        res.am = true;
        if (m[1] === '↓') res.amDir = 'down';
        else if (m[1] === '↑') res.amDir = 'up';
        if (seg.includes('轻触')) res.glance = true;
        entry.kind = 'canonical';
        continue;
      }
      if (seg === '轻触') {
        maybeGlance = true;
        entry.kind = 'amMod';
        entry.amMod = 'glance';
        continue;
      }
      if (seg === '琴桥' || seg === '靠近琴桥') {
        maybeNearBridge = true;
        entry.kind = 'amMod';
        entry.amMod = 'nearBridge';
        continue;
      }
      if (seg === '闷住高音') {
        maybeMuteHigh = true;
        entry.kind = 'amMod';
        entry.amMod = 'muteHigh';
        continue;
      }
      if (seg === 'T.A.' || seg === 'TA') {
        res.thumb = true;
        entry.kind = 'thumb';
        continue;
      }
      if (seg === '拍指板与面板') {
        res.boardSlap = true;
        entry.kind = 'canonical';
        continue;
      }
      if (seg === 'Tamb.') {
        res.tambora = true;
        entry.kind = 'canonical';
        continue;
      }
      if ((m = seg.match(/^小轮扫\s*([2345])$/))) {
        res.roll = +m[1];
        entry.kind = 'canonical';
        continue;
      }
      if ((m = seg.match(/^颤拨((?:[1-6]:(?:8|16|32))(?:,[1-6]:(?:8|16|32))*)$/))) {
        res.tremoloMap ??= {};
        for (const pair of m[1].split(',')) {
          const [sStr, dStr] = pair.split(':');
          const sIdx = Number(sStr) - 1;
          const marks = dStr === '8' ? 1 : dStr === '16' ? 2 : 3;
          if (sIdx >= 0 && sIdx <= 5) res.tremoloMap[sIdx] = marks;
        }
        entry.kind = 'canonical';
        continue;
      }
      if ((m = seg.match(/^空弦拍泛音([1-6](?:,[1-6])*)$/))) {
        res.openTapStrings ??= [];
        for (const sStr of m[1].split(',')) {
          const sIdx = Number(sStr) - 1;
          if (sIdx >= 0 && sIdx <= 5 && !res.openTapStrings.includes(sIdx)) res.openTapStrings.push(sIdx);
        }
        entry.kind = 'canonical';
        continue;
      }
      if ((m = seg.match(/^泛音夹((?:[1-6]:[+-]?\d+)(?:,[1-6]:[+-]?\d+)*)$/))) {
        const cand = {};
        let allValid = true;
        for (const pair of m[1].split(',')) {
          const [sStr, dStr] = pair.split(':');
          const sIdx = Number(sStr) - 1;
          const delta = Number(dStr);
          if (sIdx >= 0 && sIdx <= 5 && Number.isInteger(delta) && delta !== 0 && delta >= -14 && delta <= 14) {
            cand[sIdx] = delta;
          } else {
            allValid = false;
            break;
          }
        }
        if (allValid && Object.keys(cand).length) {
          res.harmCapoShiftMap ??= {};
          Object.assign(res.harmCapoShiftMap, cand);
          entry.kind = 'canonical';
          continue;
        }
      }
      if ((m = seg.match(/^拧弦([1-6])(?:→|↘|↗|↝)([A-Ga-g][#♯b♭]?-?\d)(?:\((\d+)\))?(?:@(\d+))?$/))) {
        const sIdx = Number(m[1]) - 1;
        const targetMidi = parseNoteNameMidi(m[2]);
        const rampTicks = m[3] != null ? Math.max(0, Math.min(15360, Number(m[3]))) : 0;
        const explicitTick = m[4] != null ? Math.max(0, Number(m[4])) : null;
        if (sIdx >= 0 && sIdx <= 5 && targetMidi != null) {
          res.tuningChanges.push(explicitTick != null ? [sIdx, targetMidi, rampTicks, explicitTick] : [sIdx, targetMidi, rampTicks]);
          entry.kind = 'tuningChange';
          continue;
        }
      }
      if ((m = seg.match(/^续拧([1-6]):(\d+(?:\.\d+)?)(?:(?:→|↘|↗|↝)(\d+(?:\.\d+)?)\((\d+)\))?$/))) {
        const sIdx = Number(m[1]) - 1;
        const fromMidi = Number(m[2]);
        const toMidi = m[3] != null ? Number(m[3]) : fromMidi;
        const remTicks = m[4] != null ? Math.max(0, Math.min(15360, Math.round(Number(m[4])))) : 0;
        if (sIdx >= 0 && sIdx <= 5 && Number.isFinite(fromMidi) && fromMidi >= 15 && fromMidi <= 95 && Number.isFinite(toMidi) && toMidi >= 15 && toMidi <= 95) {
          res.tuningCarry.push([sIdx, fromMidi, toMidi, remTicks]);
          entry.kind = 'tuningChange';
          continue;
        }
      }
      if ((m = seg.match(/^巴托克([1-6]!(?:,[1-6]!?)*|[1-6](?:,[1-6]!?)*)$/))) {
        res.snapMap ??= {};
        for (const tok of m[1].split(',')) {
          const heavy = tok.endsWith('!');
          const sIdx = Number(heavy ? tok.slice(0, -1) : tok) - 1;
          if (sIdx >= 0 && sIdx <= 5) res.snapMap[sIdx] = heavy ? 'heavy' : true;
        }
        entry.kind = 'canonical';
        continue;
      }
      if ((m = seg.match(/^甲触([1-6](?:,[1-6])*)$/))) {
        res.nailClickStrings ??= [];
        for (const sStr of m[1].split(',')) {
          const sIdx = Number(sStr) - 1;
          if (sIdx >= 0 && sIdx <= 5 && !res.nailClickStrings.includes(sIdx)) res.nailClickStrings.push(sIdx);
        }
        entry.kind = 'canonical';
        continue;
      }
      if ((m = seg.match(/^弦区((?:[1-6]:(?:指|桥|夹|枕))(?:,[1-6]:(?:指|桥|夹|枕))*)$/))) {
        res.zoneMap ??= {};
        for (const pair of m[1].split(',')) {
          const [sStr, zCh] = pair.split(':');
          const sIdx = Number(sStr) - 1;
          const zVal = zCh === '指' ? 'tasto' : zCh === '桥' ? 'bridge' : zCh === '夹' ? 'capo' : 'nut';
          if (sIdx >= 0 && sIdx <= 5) res.zoneMap[sIdx] = zVal;
        }
        entry.kind = 'canonical';
        continue;
      }
      if ((m = seg.match(/^(上)?护板(?::v(\d{1,3}))?(?:@(\d+))?(!休)?$/))) {
        const arg = m[1] ? 1 : 0;
        const vel = m[2] != null ? Math.max(1, Math.min(127, Number(m[2]))) : 80;
        const explicitTick = m[3] != null ? Math.max(0, Number(m[3])) : null;
        if (m[4]) res.sfxRest = true;
        res.sfxList.push(['golpe', vel, arg, 0, explicitTick]);
        entry.kind = 'barSfx';
        continue;
      }
      if ((m = seg.match(/^擦箱(?:\((\d+)\))?(?::v(\d{1,3}))?(?:@(\d+))?(!休)?$/))) {
        const dur = m[1] != null ? Math.max(60, Math.min(15360, Number(m[1]))) : 480;
        const vel = m[2] != null ? Math.max(1, Math.min(127, Number(m[2]))) : 80;
        const explicitTick = m[3] != null ? Math.max(0, Number(m[3])) : null;
        if (m[4]) res.sfxRest = true;
        res.sfxList.push(['brush', vel, 0, dur, explicitTick]);
        entry.kind = 'barSfx';
        continue;
      }
      if ((m = seg.match(/^刮弦([↓↑])(?:\((\d+)\))?(?::v(\d{1,3}))?(?:@(\d+))?(!休)?$/))) {
        const arg = m[1] === '↑' ? 1 : 0;
        const dur = m[2] != null ? Math.max(60, Math.min(15360, Number(m[2]))) : 480;
        const vel = m[3] != null ? Math.max(1, Math.min(127, Number(m[3]))) : 80;
        const explicitTick = m[4] != null ? Math.max(0, Number(m[4])) : null;
        if (m[5]) res.sfxRest = true;
        res.sfxList.push(['scrape', vel, arg, dur, explicitTick]);
        entry.kind = 'barSfx';
        continue;
      }
      if ((m = seg.match(/^切音止弦(?::v(\d{1,3}))?(?:@(\d+))?(!休)?$/))) {
        const vel = m[1] != null ? Math.max(1, Math.min(127, Number(m[1]))) : 80;
        const explicitTick = m[2] != null ? Math.max(0, Number(m[2])) : null;
        if (m[3]) res.sfxRest = true;
        res.sfxList.push(['choke', vel, 0, 0, explicitTick]);
        entry.kind = 'barSfx';
        continue;
      }
      if (seg === '[续响]') {
        res.sfxKeepRing = true;
        entry.kind = 'barSfx';
        continue;
      }
      if (seg === '[续休]') {
        res.sfxKeepRingRest = true;
        entry.kind = 'barSfx';
        continue;
      }
      if ((m = seg.match(/^\[占倚:([1-6](?:,[1-6])*)\]$/))) {
        res.onBeatGraceStrings = m[1].split(',').map(n => Number(n) - 1);
        entry.kind = 'barSfx';
        continue;
      }
      if ((m = seg.match(/^\[注:([^\]]+)\]$/))) {
        let txt = m[1];
        try { txt = decodeURIComponent(m[1]); } catch (_) {}
        if (txt) {
          entry.kind = 'user';
          entry.seg = txt;
        }
        continue;
      }
      if ((m = seg.match(/^\[注@(\d+):([^\]]+)\]$/))) {
        const tx = Math.max(0, Number(m[1]));
        let txt = m[2];
        try { txt = decodeURIComponent(m[2]); } catch (_) {}
        if (txt) res.offsetAnnotations.push([tx, txt]);
        entry.kind = 'barSfx';
        continue;
      }
      if ((m = seg.match(/^R\.H\.T\.([1-6](?:,[1-6])*)$/))) {
        res.rightTapStrings ??= [];
        for (const sStr of m[1].split(',')) {
          const sIdx = Number(sStr) - 1;
          if (sIdx >= 0 && sIdx <= 5 && !res.rightTapStrings.includes(sIdx)) res.rightTapStrings.push(sIdx);
        }
        entry.kind = 'canonical';
        continue;
      }
      if (seg === 'R.H.T.') {
        res.rightTap = true;
        entry.kind = 'canonical';
        continue;
      }
      if (seg === '轻扫收弦') {
        res.catchBrush = true;
        entry.kind = 'canonical';
        continue;
      }
      if (seg === '短扫留低音') {
        res.clearTop = true;
        entry.kind = 'canonical';
        continue;
      }
      if (seg === '轻闷扫') {
        res.returnStyle = 'light';
        entry.kind = 'canonical';
        continue;
      }
      if (seg === '琴颈揉弦') {
        res.neckVib = true;
        entry.kind = 'canonical';
        continue;
      }
      if (seg === '倚滑') {
        res.graceSlide = true;
        entry.kind = 'canonical';
        continue;
      }
      if (seg === '起音即滑') {
        res.pickupSlide = true;
        entry.kind = 'pickupSlide';
        continue;
      }

      // 2. Non-canonical segment: preserved in userText, scanned with strict
      // token boundaries for legacy 3rd-party GP / compound fingerstyle markers.
      if (seg.includes('Hit 击板')) res.hitBoard = true;
      if (/底\s*\+\s*M/.test(seg) || (thumbKey && /(?:^M$|拇指击[ -]*M)/.test(seg))) res.thumb = true;

      const subs = seg.split(/\s*[+，,\n/]\s*/).map(s => s.trim()).filter(Boolean);
      for (const sub of subs) {
        if ((m = sub.match(/^AM([↓↑])?(?:$|[\s(（]|(?=[轻琴闷]))/))) {
          res.am = true;
          if (m[1] === '↓') res.amDir = 'down';
          else if (m[1] === '↑') res.amDir = 'up';
        } else if ((m = sub.match(/此处AM([↓↑])?/))) {
          res.am = true;
          if (m[1] === '↓') res.amDir = 'down';
          else if (m[1] === '↑') res.amDir = 'up';
        } else if ((m = sub.match(/(?:^|\s)AM([↓↑])(?:$|\s)/))) {
          // Arrowed AM↓ / AM↑ is unambiguously a Genmu nail-sweep mark.
          res.am = true;
          res.amDir = m[1] === '↓' ? 'down' : 'up';
        }

        if (sub.includes('轻触')) maybeGlance = true;
        if (sub.includes('琴桥')) maybeNearBridge = true;
        if (sub.includes('闷住高音')) maybeMuteHigh = true;

        if (/^(?:T\.A\.|TA|拇指击(?:[ -]*M)?)$/.test(sub)) {
          res.thumb = true;
        }
        if (/拍指板与面板|指板拍|拍板止弦/.test(sub)) {
          res.boardSlap = true;
        }
        if (/^(?:Tamb\.?|Tambora|敲琴桥)$/i.test(sub)) {
          res.tambora = true;
        }
        if ((m = sub.match(/小轮扫\s*([2345])|(?:\bRas\.?\s*[×x]?\s*([2345])\b)/))) {
          res.roll = +(m[1] || m[2]);
        }
        if (/(?:^|\s)R\.H\.T\.(?:$|\s)/.test(sub) || sub === 'RHT') {
          res.rightTap = true;
        }
        if (sub.includes('轻扫收弦')) res.catchBrush = true;
        if (sub.includes('短扫留低音')) res.clearTop = true;
        if (sub.includes('轻闷扫')) res.returnStyle = 'light';
        if (sub.includes('琴颈揉弦')) res.neckVib = true;
        if (sub.includes('倚滑')) res.graceSlide = true;
        if (sub.includes('起音即滑')) res.pickupSlide = true;

        if (SLAP_PREFIX_RE.test(sub)) {
          res.slapPrefix = true;
        }
        if (sub.includes('Hit 击板')) {
          res.hitBoard = true;
        } else if (
          sub === 'PM' ||
          sub.includes('掌根敲音孔') ||
          /^PM\s*(?:[(（]|[\u4e00-\u9fff])/.test(sub) ||
          (/\sPM$/.test(sub) && !isTimePrecededPm(sub))
        ) {
          res.pm = true;
        }
      }
    }

    if (res.am) {
      if (maybeGlance) res.glance = true;
      if (maybeNearBridge) res.nearBridge = true;
      if (maybeMuteHigh) res.muteHigh = true;
    }

    // Reassemble clean userText: strip canonical tokens only when they were
    // actually materialized into structured beat/note fields.
    const kept = [];
    for (const entry of entries) {
      if (entry.kind === 'user') {
        kept.push(entry.seg);
      } else if (entry.kind === 'tuningChange' || entry.kind === 'barSfx') {
        // Canonical peg-detuning and bar-SFX tokens materialize on the bar even on rest beats.
        continue;
      } else if (!hasNotes) {
        kept.push(entry.seg);
      } else if (entry.kind === 'amMod' && !res.am) {
        kept.push(entry.seg);
      } else if (entry.kind === 'thumb' && !thumbEligible) {
        kept.push(entry.seg);
      } else if (entry.kind === 'pickupSlide' && !hasSlideLegato) {
        kept.push(entry.seg);
      }
    }

    res.userText = kept.join(SEP);
    return res;
  }

  function escapeLiteralGpUserText(rawUserText) {
    const clean = String(rawUserText || '').trim();
    if (!clean) return '';
    return splitSegments(clean).map(seg => {
      if (/^\[注(?:@\d+)?:[^\]]+\]$/.test(seg) || seg === '[续响]' || seg === '[续休]' || /^\[占倚:[1-6](?:,[1-6])*\]$/.test(seg)) {
        return `[注:${encodeURIComponent(seg)}]`;
      }
      const probe = parseGpBeatText(seg, { hasNotes: true, hasSlideLegato: true });
      if (probe.sfxList.length || probe.sfxKeepRing || probe.sfxKeepRingRest || probe.onBeatGraceStrings || probe.offsetAnnotations.length ||
          probe.snapMap || probe.nailClickStrings || probe.zoneMap || probe.rightTapStrings) {
        return `[注:${encodeURIComponent(seg)}]`;
      }
      return seg;
    }).join(SEP);
  }

  /**
   * Build canonical, human-readable Guitar Pro beat text from optional capo
   * change label, user free text, and structured Genmu column/note techniques.
   */
  function formatGpBeatText(opts = {}) {
    const {
      userText = '',
      capoLabel = '',
      col = null,
      hasPickupSlide = false,
      singleString = false,
      tremoloMap = null,
      harmCapoShiftMap = null,
      snapMap = null,
      nailClickStrings = null,
      zoneMap = null,
      sfxList = null,
      sfxRest = false,
      sfxKeepRing = false,
      sfxKeepRingRest = false,
      onBeatGraceStrings = null,
      offsetAnnotations = null,
      tuningChanges = null,
      tuningCarry = null,
      prevTuning = null,
    } = opts;

    const cleanUser = escapeLiteralGpUserText(userText);
    const existing = parseGpBeatText(cleanUser, { hasNotes: true, hasSlideLegato: true });
    const labels = [];

    if (capoLabel && !existing.segments.includes(capoLabel)) {
      labels.push(capoLabel);
    }
    if (Array.isArray(tuningCarry) && tuningCarry.length) {
      const fmtM = v => {
        const n = Number(v);
        return Math.abs(n - Math.round(n)) < 1e-4 ? String(Math.round(n)) : String(Number(n.toFixed(4)));
      };
      for (const tc of tuningCarry) {
        if (!Array.isArray(tc) || tc.length < 4) continue;
        const s = Math.max(0, Math.min(5, Math.round(Number(tc[0]) || 0)));
        const fromM = Number(tc[1]);
        const toM = Number(tc[2]);
        const rem = Math.max(0, Math.min(15360, Math.round(Number(tc[3]) || 0)));
        if (!Number.isFinite(fromM) || !Number.isFinite(toM)) continue;
        const arrow = toM > fromM ? '↗' : toM < fromM ? '↘' : '→';
        const tok = rem > 0
          ? `续拧${s + 1}:${fmtM(fromM)}${arrow}${fmtM(toM)}(${rem})`
          : `续拧${s + 1}:${fmtM(fromM)}`;
        if (!existing.segments.includes(tok)) labels.push(tok);
      }
    }
    if (Array.isArray(tuningChanges) && tuningChanges.length) {
      for (const tc of tuningChanges) {
        if (!Array.isArray(tc) || tc.length < 3) continue;
        const s = Math.max(0, Math.min(5, Math.round(Number(tc[1]) || 0)));
        const targetMidi = Math.max(15, Math.min(95, Math.round(Number(tc[2]) || 64)));
        const ramp = Math.max(0, Math.min(15360, Math.round(Number(tc[3]) || 0)));
        const prevM = tc[5] != null ? Number(tc[5]) : (Array.isArray(prevTuning) ? prevTuning[s] : null);
        const arrow = ramp > 0 ? (prevM != null && targetMidi > prevM ? '↗' : prevM != null && targetMidi < prevM ? '↘' : '↝') : '→';
        const explicitAt = tc[4] === true ? `@${Math.max(0, Math.round(Number(tc[0]) || 0))}` : '';
        const tok = `拧弦${s + 1}${arrow}${midiToNoteLabel(targetMidi)}${ramp > 0 ? `(${ramp})` : ''}${explicitAt}`;
        if (!existing.segments.includes(tok)) labels.push(tok);
      }
    }
    if (cleanUser) {
      labels.push(cleanUser);
    }

    if (col) {
      if (col.am) {
        const wantDir = col.mode === 'down' ? 'down' : col.mode === 'up' ? 'up' : null;
        const amTok = wantDir === 'down' ? 'AM↓' : wantDir === 'up' ? 'AM↑' : 'AM';
        const needAm = !existing.am || (singleString && wantDir && existing.amDir !== wantDir);
        if (needAm) labels.push(amTok);
        if (col.glance && !existing.glance) labels.push('轻触');
        if (col.nearBridge && !existing.nearBridge) labels.push('琴桥');
        if (col.muteHigh && !existing.muteHigh) labels.push('闷住高音');
      }
      if (col.tambora && !existing.tambora) labels.push('Tamb.');
      if (col.thumb && !existing.thumb) labels.push('T.A.');
      if (col.boardSlap && !existing.boardSlap) labels.push('拍指板与面板');
      if (col.roll >= 2 && col.roll <= 5 && existing.roll !== col.roll) labels.push('小轮扫' + col.roll);
      const rhtStrs = typeof columnRightTapStrings === 'function'
        ? columnRightTapStrings(col)
        : (col.rightTap ? [0] : []);
      const wholeRht = typeof isWholeColumnRightTap === 'function'
        ? isWholeColumnRightTap(col)
        : !!col.rightTap;
      if (rhtStrs.length) {
        if (wholeRht) {
          if (!existing.rightTap && !existing.rightTapStrings) labels.push('R.H.T.');
        } else if (!existing.rightTapStrings) {
          labels.push('R.H.T.' + rhtStrs.map(s => s + 1).join(','));
        }
      }
      if (col.catchBrush && !existing.catchBrush) labels.push('轻扫收弦');
      if (col.clearTop && !existing.clearTop) labels.push('短扫留低音');
      if (col.returnStyle === 'light' && existing.returnStyle !== 'light') labels.push('轻闷扫');
      const hasNeckVib = !!(col.neckVib || (col.fx && Object.values(col.fx).some(fx => fx?.neckVib)));
      if (hasNeckVib && !existing.neckVib) labels.push('琴颈揉弦');
      if (col.graceSlide && !existing.graceSlide) labels.push('倚滑');
    }

    if (tremoloMap && Object.keys(tremoloMap).length && !existing.tremoloMap) {
      const pairs = Object.keys(tremoloMap)
        .map(Number)
        .sort((a, z) => a - z)
        .map(s => `${s + 1}:${tremoloMap[s] === 1 ? 8 : tremoloMap[s] === 2 ? 16 : 32}`);
      if (pairs.length) labels.push('颤拨' + pairs.join(','));
    }

    if (harmCapoShiftMap && Object.keys(harmCapoShiftMap).length && !existing.harmCapoShiftMap) {
      const pairs = Object.keys(harmCapoShiftMap)
        .map(Number)
        .sort((a, z) => a - z)
        .map(s => {
          const d = Math.round(Number(harmCapoShiftMap[s]) || 0);
          return d !== 0 ? `${s + 1}:${d > 0 ? '+' + d : d}` : '';
        })
        .filter(Boolean);
      if (pairs.length) labels.push('泛音夹' + pairs.join(','));
    }

    if (snapMap && Object.keys(snapMap).length && !existing.snapMap) {
      const toks = Object.keys(snapMap)
        .map(Number)
        .sort((a, z) => a - z)
        .map(s => `${s + 1}${snapMap[s] === 'heavy' ? '!' : ''}`);
      if (toks.length) labels.push('巴托克' + toks.join(','));
    }

    if (Array.isArray(nailClickStrings) && nailClickStrings.length && !existing.nailClickStrings) {
      const strs = [...new Set(nailClickStrings.map(Number).filter(s => s >= 0 && s <= 5))].sort((a, z) => a - z);
      if (strs.length) labels.push('甲触' + strs.map(s => s + 1).join(','));
    }

    if (zoneMap && Object.keys(zoneMap).length && !existing.zoneMap) {
      const pairs = Object.keys(zoneMap)
        .map(Number)
        .sort((a, z) => a - z)
        .map(s => {
          const z = zoneMap[s];
          const ch = z === 'tasto' ? '指' : z === 'bridge' ? '桥' : z === 'capo' ? '夹' : z === 'nut' ? '枕' : '';
          return ch ? `${s + 1}:${ch}` : '';
        })
        .filter(Boolean);
      if (pairs.length) labels.push('弦区' + pairs.join(','));
    }

    if (Array.isArray(sfxList) && sfxList.length) {
      const rSuf = sfxRest ? '!休' : '';
      for (const entry of sfxList) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [tx, kind, vel = 80, arg = 0, dur = 0, explicitAt = false] = entry;
        const vSuf = (Number.isFinite(vel) && Math.round(vel) !== 80) ? `:v${Math.max(1, Math.min(127, Math.round(vel)))}` : '';
        const atSuf = explicitAt ? `@${Math.max(0, Math.round(Number(tx) || 0))}` : '';
        let tok = '';
        if (kind === 'golpe') tok = `${arg === 1 ? '上' : ''}护板${vSuf}${atSuf}${rSuf}`;
        else if (kind === 'brush') tok = `擦箱${dur && dur !== 480 ? `(${Math.round(dur)})` : ''}${vSuf}${atSuf}${rSuf}`;
        else if (kind === 'scrape') tok = `刮弦${arg === 1 ? '↑' : '↓'}${dur && dur !== 480 ? `(${Math.round(dur)})` : ''}${vSuf}${atSuf}${rSuf}`;
        else if (kind === 'choke') tok = `切音止弦${vSuf}${atSuf}${rSuf}`;
        if (tok && !existing.segments.includes(tok)) labels.push(tok);
      }
    }

    if (sfxKeepRing && !existing.sfxKeepRing && !labels.includes('[续响]')) {
      labels.push('[续响]');
    }
    if (sfxKeepRingRest && !existing.sfxKeepRingRest && !labels.includes('[续休]')) {
      labels.push('[续休]');
    }
    if (Array.isArray(onBeatGraceStrings) && onBeatGraceStrings.length && !existing.onBeatGraceStrings) {
      const strs = [...new Set(onBeatGraceStrings.map(Number).filter(s => s >= 0 && s <= 5))].sort((a, z) => a - z);
      if (strs.length) labels.push(`[占倚:${strs.map(s => s + 1).join(',')}]`);
    }
    if (Array.isArray(offsetAnnotations) && offsetAnnotations.length) {
      for (const oa of offsetAnnotations) {
        if (!Array.isArray(oa) || oa.length < 2) continue;
        const tx = Math.max(0, Math.round(Number(oa[0]) || 0));
        const raw = String(oa[1] || '').trim();
        if (!raw) continue;
        const tok = `[注@${tx}:${encodeURIComponent(raw)}]`;
        if (!existing.segments.includes(tok) && !labels.includes(tok)) labels.push(tok);
      }
    }

    if (hasPickupSlide && !existing.pickupSlide) {
      labels.push('起音即滑');
    }

    return labels.join(SEP);
  }

  if (typeof window !== 'undefined') {
    window.parseGpBeatText = parseGpBeatText;
    window.formatGpBeatText = formatGpBeatText;
    window.escapeLiteralGpUserText = escapeLiteralGpUserText;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.parseGpBeatText = parseGpBeatText;
    globalThis.formatGpBeatText = formatGpBeatText;
    globalThis.escapeLiteralGpUserText = escapeLiteralGpUserText;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseGpBeatText, formatGpBeatText };
  }
})();
