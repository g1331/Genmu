// Native Guitar Pro 7/8 (.gp) Multi-Track Exporter & Downgrade Inspector for Genmu.
// Reuses @coderline/alphatab's official alphaTab.exporter.Gp7Exporter so output
// ZIP/GPIF/BinaryStylesheet structure matches Guitar Pro 7/8 natively and
// round-trips cleanly through alphaTab.importer.ScoreLoader.

;(function () {
  'use strict';

  const STD_TUNING = [64, 59, 55, 50, 45, 40];
  const TONE_DEFAULTS = {
    melody: 55, tone: 62, human: 60, room: 37, rub: 43,
    amLevel: 52, tapForce: 76, buzz: 36, backMute: 50, flow: 72,
    leadAccent: 62, pmLevel: 33, phrase: 68, mutePressure: 46,
    thumbLead: 58, timeFeel: 64
  };

  function uClamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function getAlphaTab() {
    if (typeof alphaTab !== 'undefined' && alphaTab) return alphaTab;
    if (typeof window !== 'undefined' && window.alphaTab) return window.alphaTab;
    if (typeof globalThis !== 'undefined' && globalThis.alphaTab) return globalThis.alphaTab;
    if (typeof require === 'function') {
      try { return require('@coderline/alphatab'); } catch (_) {}
    }
    return null;
  }

  function collectTracks(p) {
    if (Array.isArray(p?.tracks) && p.tracks.length) return p.tracks;
    return [{
      id: 't1',
      name: p?.title || 'Steel Guitar',
      kind: 'guitar',
      tuning: Array.isArray(p?.tuning) && p.tuning.length === 6 ? [...p.tuning] : [...STD_TUNING],
      capo: p?.capo || 0,
      ...(Array.isArray(p?.capos) && p.capos.length === 6 ? { capos: [...p.capos] } : {}),
      volume: 85,
      pan: 0,
      mute: false,
      solo: false,
      withBody: !!p?.withBody,
      pmBass: !!p?.pmBass,
      bars: p?.bars || []
    }];
  }

  function normCaposLocal(val, fallback = 0) {
    if (typeof normalizeCapos === 'function') return normalizeCapos(val, fallback);
    if (Array.isArray(val) && val.length === 6) return val.map(v => uClamp(Math.round(+v || 0), 0, 14));
    if (typeof val === 'number' && Number.isFinite(val)) {
      const c = uClamp(Math.round(val), 0, 14);
      return [c, c, c, c, c, c];
    }
    if (fallback != null && fallback !== val) return normCaposLocal(fallback, 0);
    return [0, 0, 0, 0, 0, 0];
  }

  function isUniformLocal(arr) {
    if (typeof isUniformCapo === 'function') return isUniformCapo(arr);
    return !Array.isArray(arr) || arr.length !== 6 || arr.every(v => v === arr[0]);
  }

  function caposEqualLocal(a, b) {
    if (typeof caposEqual === 'function') return caposEqual(a, b);
    return Array.isArray(a) && Array.isArray(b) && a.length === 6 && b.length === 6 && a.every((v, i) => v === b[i]);
  }

  function baseCaposLocal(tr) {
    if (typeof baseCaposOf === 'function') return baseCaposOf(tr);
    if (Array.isArray(tr?.capos) && tr.capos.length === 6) return normCaposLocal(tr.capos, 0);
    return normCaposLocal(tr?.capo || 0, 0);
  }

  function effCapoAtLocal(tr, barIdx, tick = null) {
    if (typeof effectiveCapoAt === 'function') return effectiveCapoAt(tr, barIdx, tick);
    let cur = baseCaposLocal(tr);
    const bars = tr?.bars || [];
    const hi = Math.min(barIdx, bars.length - 1);
    for (let k = 0; k <= hi; k++) {
      const b = bars[k];
      if (b?.capo != null) cur = normCaposLocal(b.capo, cur);
      if (Array.isArray(b?.capoChanges)) {
        for (const [tx, cs] of b.capoChanges) {
          if (k < barIdx || (tick != null && tx <= tick)) cur = normCaposLocal(cs, cur);
        }
      }
    }
    return cur;
  }

  function fmtCapoLocal(arr, opts = {}) {
    if (typeof formatCapoLabel === 'function') return formatCapoLabel(arr, opts);
    const a = normCaposLocal(arr, 0);
    if (isUniformLocal(a)) {
      if (a[0] === 0) return opts.isMidChange ? (opts.en ? 'Capo Off' : '撤夹') : '';
      return 'Capo ' + a[0];
    }
    return opts.en ? 'Spider Capo' : '蜘蛛夹';
  }

  function uniqueSortedBars(set) {
    return [...set].sort((a, b) => a - b);
  }

  function formatBarPreview(bars, en) {
    if (!bars.length) return '';
    const sample = bars.slice(0, 6).join(en ? ', ' : '、');
    const tail = bars.length > 6 ? (en ? ` (+${bars.length - 6} more)` : ` 等 ${bars.length} 处`) : '';
    return en ? `Bars ${sample}${tail}` : `第 ${sample} 小节${tail}`;
  }

  // --------------------------------------------------------------------------
  // Honest Feature-Downgrade Inspector for Guitar Pro (.gp) Export
  // --------------------------------------------------------------------------
  function inspectGpExportWarnings(project) {
    if (typeof syncActiveTrack === 'function' && project?.tracks) syncActiveTrack(project);
    const tracks = collectTracks(project);
    const items = [];

    const spiderBars = new Set();
    let hasTrackSpider = false;
    const midCapoBars = new Set();
    const bodyHitBars = new Set();
    let bodyHitCount = 0;
    let hasPercTrack = false;
    const fxBars = new Set();
    const fxKindsZh = new Set();
    const fxKindsEn = new Set();
    let customAcousticCount = 0;

    for (const tr of tracks) {
      const bars = tr.bars || [];
      if (tr.kind === 'percussion') {
        hasPercTrack = true;
        for (let i = 0; i < bars.length; i++) {
          const hits = bars[i]?.hits || [];
          if (hits.length) {
            bodyHitBars.add(i + 1);
            bodyHitCount += hits.length;
          }
        }
        continue;
      }

      const baseC = baseCaposLocal(tr);
      if (!isUniformLocal(baseC)) hasTrackSpider = true;

      let prevC = baseC;
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (!b) continue;
        if (b.capo != null) {
          const nextC = normCaposLocal(b.capo, prevC);
          if (!isUniformLocal(nextC)) spiderBars.add(i + 1);
          if (i > 0 && !caposEqualLocal(nextC, prevC)) midCapoBars.add(i + 1);
          prevC = nextC;
        }
        if (Array.isArray(b.capoChanges) && b.capoChanges.length) {
          for (const [, cs] of b.capoChanges) {
            const nextC = normCaposLocal(cs, prevC);
            if (!isUniformLocal(nextC)) spiderBars.add(i + 1);
            if (!caposEqualLocal(nextC, prevC)) midCapoBars.add(i + 1);
            prevC = nextC;
          }
        }
        if (tr.withBody && Array.isArray(b.hits) && b.hits.length) {
          bodyHitBars.add(i + 1);
          bodyHitCount += b.hits.length;
        }
        for (const c of Object.values(b.cols || {})) {
          if (!c) continue;
          if (c.am) { fxBars.add(i + 1); fxKindsZh.add('AM 指甲击弦'); fxKindsEn.add('AM Nail Attack'); }
          if (c.thumb) { fxBars.add(i + 1); fxKindsZh.add('TA 拇指击弦'); fxKindsEn.add('Thumb Attack (TA)'); }
          if (c.boardSlap) { fxBars.add(i + 1); fxKindsZh.add('指板拍'); fxKindsEn.add('Fretboard Slap'); }
          if (c.returnStyle === 'light') { fxBars.add(i + 1); fxKindsZh.add('轻闷扫'); fxKindsEn.add('Light Muted Brush'); }
          if (c.roll) { fxBars.add(i + 1); fxKindsZh.add('小轮扫 (Ras.)'); fxKindsEn.add('Rasgueado Roll'); }
          if (c.rightTap) { fxBars.add(i + 1); fxKindsZh.add('右手点弦 (R.H.T.)'); fxKindsEn.add('R.H.T.'); }
          if (c.neckVib) { fxBars.add(i + 1); fxKindsZh.add('琴颈揉弦'); fxKindsEn.add('Neck Vibrato'); }
          for (const fx of Object.values(c.fx || {})) {
            if (!fx) continue;
            if ((fx.buzzMode && fx.buzzMode !== 'off') || (fx.motion && fx.motion !== 'auto') || fx.travelMs || fx.nail != null) {
              customAcousticCount++;
            }
          }
        }
      }
    }

    if (hasTrackSpider || spiderBars.size > 0) {
      const barsArr = uniqueSortedBars(spiderBars);
      items.push({
        code: 'SPIDER_OR_MULTI_CAPO',
        severity: 'warn',
        bars: barsArr,
        titleZh: '蜘蛛变调夹 / 叠加多夹降级',
        titleEn: 'Spider / Stacked Multi-Capo Downgrade',
        detailZh: 'Guitar Pro 不原生支持逐弦独立变调夹。导出时将把夹后空弦音高折算到轨道调弦中并附文本标注，相对品位视图会相应变化' + (barsArr.length ? `（${formatBarPreview(barsArr, false)}）` : '') + '。',
        detailEn: 'Guitar Pro does not natively support per-string spider capos. Clamped open pitches are folded into track tuning with text annotations, altering relative fret display' + (barsArr.length ? ` (${formatBarPreview(barsArr, true)})` : '') + '.'
      });
    }

    if (midCapoBars.size > 0) {
      const barsArr = uniqueSortedBars(midCapoBars);
      items.push({
        code: 'MID_SONG_CAPO',
        severity: 'warn',
        bars: barsArr,
        titleZh: '中途换夹将折算品位',
        titleEn: 'Mid-Song Capo Changes Flattened',
        detailZh: `Guitar Pro 单轨无法在曲中途移动变调夹（${formatBarPreview(barsArr, false)}）。导出时保留换夹文本标记，并将换夹后音符折算为相对轨头变调夹的品位以维持正确音高。`,
        detailEn: `Guitar Pro cannot move a capo mid-track (${formatBarPreview(barsArr, true)}). Text markers are preserved and frets after the change are offset relative to the track-header capo to keep accurate pitch.`
      });
    }

    if (hasPercTrack || bodyHitCount > 0) {
      const barsArr = uniqueSortedBars(bodyHitBars);
      items.push({
        code: 'BODY_PERCUSSION_5X5',
        severity: 'warn',
        count: bodyHitCount,
        bars: barsArr,
        titleZh: '5×5 琴箱敲击 / PM 底鼓简化为通用打击音符',
        titleEn: '5×5 Guitar Body Percussion Mapped to Generic MIDI Kit',
        detailZh: `检测到 ${bodyHitCount} 处琴箱敲击或打击轨${barsArr.length ? `（${formatBarPreview(barsArr, false)}）` : ''}。导出至 .gp 后会映射为标准 MIDI 打击音符（36/38/42/45），无法保留弦木 25 种琴体触点音色差异。`,
        detailEn: `Detected ${bodyHitCount} body hit(s) / percussion track${barsArr.length ? ` (${formatBarPreview(barsArr, true)})` : ''}. Mapped to generic GM drum notes (36/38/42/45); Genmu's 25-position acoustic body timbres cannot be represented in .gp.`
      });
    }

    if (fxBars.size > 0) {
      const barsArr = uniqueSortedBars(fxBars);
      items.push({
        code: 'FINGERSTYLE_COMPOUND_FX',
        severity: 'warn',
        bars: barsArr,
        titleZh: '指弹复合技巧转为记谱与文字标注',
        titleEn: 'Compound Fingerstyle Techniques Exported as Text Annotations',
        detailZh: `曲谱包含 ${[...fxKindsZh].join('、')}（${formatBarPreview(barsArr, false)}）。.gp 中会保留音符、扫弦与制音 × 并附加文字标注，但在 Guitar Pro 中播放时不会还原弦木专属拟真音效。`,
        detailEn: `Contains ${[...fxKindsEn].join(', ')} (${formatBarPreview(barsArr, true)}). Notes, strums, dead ×, and beat text markers are preserved, but Guitar Pro will not synthesize Genmu's acoustic gesture physics.`
      });
    }

    const toneDiff = Object.keys(TONE_DEFAULTS).some(k => project?.[k] != null && Math.round(project[k]) !== TONE_DEFAULTS[k]);
    if (customAcousticCount > 0 || toneDiff) {
      items.push({
        code: 'WOOD228_ACOUSTIC_PARAMS',
        severity: 'info',
        count: customAcousticCount,
        titleZh: '原木 2.28 物理声学参数不随 .gp 保存',
        titleEn: 'Wood 2.28 Acoustic Parameters Are Not Stored in .gp',
        detailZh: '打品强度、滑音曲线/用时、单音指甲比例及木房声学参数仅存在于 .genmu.json 工程中；Guitar Pro 会按其自带音源默认回放。',
        detailEn: 'Per-note fret buzz, slide curves/travel time, flesh-to-nail ratio, and Wood 2.28 room acoustics only live in .genmu.json; Guitar Pro plays using its own soundbank.'
      });
    }

    const warnCount = items.filter(it => it.severity === 'warn').length;
    return {
      hasDowngrades: warnCount > 0,
      warnCount,
      infoCount: items.length - warnCount,
      items
    };
  }

  // --------------------------------------------------------------------------
  // Direct alphaTab.model.Score Builder -> alphaTab.exporter.Gp7Exporter
  // --------------------------------------------------------------------------
  function beatDurationToGP(len, DurationEnum) {
    const dur = Math.max(15, Math.round(len || 480));
    const triplet = [80, 160, 320, 640, 1280].includes(dur);
    const base = triplet ? Math.round(dur * 1.5) : dur;
    const dens = [1, 2, 4, 8, 16, 32, 64];
    let best = { den: 8, dots: 0, err: Infinity };
    for (const den of dens) {
      for (let dots = 0; dots < 3; dots++) {
        const target = (3840 / den) * (2 - Math.pow(2, -dots));
        const err = Math.abs(target - base);
        if (err < best.err) best = { den, dots, err };
      }
    }
    const durMap = {
      1: DurationEnum.Whole,
      2: DurationEnum.Half,
      4: DurationEnum.Quarter,
      8: DurationEnum.Eighth,
      16: DurationEnum.Sixteenth,
      32: DurationEnum.ThirtySecond,
      64: DurationEnum.SixtyFourth
    };
    return {
      duration: durMap[best.den] ?? DurationEnum.Eighth,
      dots: best.dots,
      tupletNumerator: triplet ? 3 : 1,
      tupletDenominator: triplet ? 2 : 1
    };
  }

  function velToDynamic(v, DynamicEnum) {
    const vel = Number.isFinite(v) ? v : 76;
    if (vel < 32) return DynamicEnum.PPP;
    if (vel < 46) return DynamicEnum.PP;
    if (vel < 60) return DynamicEnum.P;
    if (vel < 74) return DynamicEnum.MP;
    if (vel < 88) return DynamicEnum.MF;
    if (vel < 104) return DynamicEnum.F;
    if (vel < 118) return DynamicEnum.FF;
    return DynamicEnum.FFF;
  }

  function barBeatTimeline(b) {
    const ticks = new Set([0]);
    for (const k of Object.keys(b.cols || {})) ticks.add(Number(k));
    for (const r of b.rhythm || []) if (r.x >= 0 && r.x < b.len) ticks.add(r.x);
    for (const h of b.hits || []) if (h[0] >= 0 && h[0] < b.len) ticks.add(h[0]);
    const sorted = [...ticks].filter(t => Number.isFinite(t) && t >= 0 && t < b.len).sort((a, c) => a - c);
    const out = [];
    for (let j = 0; j < sorted.length; j++) {
      const x = sorted[j];
      const next = j + 1 < sorted.length ? sorted[j + 1] : b.len;
      const r = b.rhythm?.find(k => k.x === x);
      const len = Math.max(15, Math.min(next - x, r?.len || (next - x)));
      const hitsAt = (b.hits || []).filter(h => h[0] === x);
      out.push({ x, len, gap: Math.max(0, (next - x) - len), r, c: b.cols?.[x] || null, hits: hitsAt });
    }
    return out;
  }

  function parseAlternateEndingsBitmask(endingStr) {
    if (!endingStr) return 0;
    let mask = 0;
    const parts = String(endingStr).split(/[,\s]+/);
    for (const part of parts) {
      const m = part.match(/^(\d+)(?:-(\d+))?$/);
      if (!m) continue;
      const lo = Number(m[1]);
      const hi = m[2] ? Number(m[2]) : lo;
      for (let k = lo; k <= hi && k <= 8; k++) {
        if (k >= 1) mask |= (1 << (k - 1));
      }
    }
    return mask;
  }

  function makeBeatText(b, x, c, capoLabel) {
    const labels = [];
    if (capoLabel) labels.push(capoLabel);
    if (b.annotations?.[x]) labels.push(String(b.annotations[x]));
    if (c?.am && !labels.some(t => /AM/i.test(t))) {
      labels.push(c.mode === 'down' ? 'AM↓' : c.mode === 'up' ? 'AM↑' : 'AM');
    }
    if (c?.thumb && !labels.some(t => /\bTA\b|T\.A\.|拇指/i.test(t))) labels.push('T.A.');
    if (c?.boardSlap && !labels.some(t => /板拍|指板|Slap/i.test(t))) labels.push('拍指板与面板');
    if (c?.roll && !labels.some(t => /轮扫|Ras\./i.test(t))) labels.push('小轮扫' + c.roll);
    if (c?.rightTap && !labels.some(t => /R\.H\.T\./i.test(t))) labels.push('R.H.T.');
    if (c?.returnStyle === 'light' && !labels.some(t => /轻闷扫/i.test(t))) labels.push('轻闷扫');
    if (c?.neckVib && !labels.some(t => /琴颈揉弦/i.test(t))) labels.push('琴颈揉弦');
    return labels.join(' · ');
  }

  function buildPercussionTrack(at, m, name, bars, masterBars, pmBass, volume, pan, isMute) {
    const tr = new m.Track();
    tr.name = name || 'Guitar Body Percussion';
    tr.shortName = 'Body';
    tr.playbackInfo.program = 0;
    tr.playbackInfo.primaryChannel = 9;
    tr.playbackInfo.secondaryChannel = 9;
    tr.playbackInfo.volume = uClamp(Math.round(((volume ?? 85) / 100) * 16), 0, 16);
    tr.playbackInfo.balance = uClamp(Math.round((((pan ?? 0) + 100) / 200) * 16), 0, 16);
    tr.playbackInfo.isMute = !!isMute;
    tr.ensureStaveCount(1);

    const st = tr.staves[0];
    st.isPercussion = true;
    st.showTablature = false;
    st.showStandardNotation = true;

    // 4 canonical acoustic guitar body-percussion articulations matching packages/score/percussion.js companionHit
    const artDefs = [
      { key: 'pm', elem: 'Kick', midi: 36, line: 5 },
      { key: 'slap', elem: 'Snare', midi: 38, line: 3 },
      { key: 'tap', elem: 'Hi-Hat', midi: 42, line: 1 },
      { key: 'body', elem: 'Tom', midi: 45, line: 4 }
    ];
    if (m.InstrumentArticulation) {
      for (const def of artDefs) {
        const art = new m.InstrumentArticulation();
        art.elementType = def.elem;
        art.outputMidiNumber = def.midi;
        art.staffLine = def.line;
        tr.percussionArticulations.push(art);
      }
    }

    const keyToArtIdx = { pm: 0, slap: 1, tap: 2, body: 3 };

    for (let i = 0; i < masterBars.length; i++) {
      const b = bars[i] || masterBars[i];
      const bar = new m.Bar();
      const voice = new m.Voice();
      const timeline = barBeatTimeline(b);

      if (!timeline.length) {
        const rest = new m.Beat();
        rest.duration = m.Duration.Whole;
        rest.isEmpty = false;
        voice.addBeat(rest);
      } else {
        for (const item of timeline) {
          const spec = beatDurationToGP(item.len, m.Duration);
          const bt = new m.Beat();
          bt.duration = spec.duration;
          bt.dots = spec.dots;
          bt.tupletNumerator = spec.tupletNumerator;
          bt.tupletDenominator = spec.tupletDenominator;
          bt.isEmpty = false;

          if (item.hits && item.hits.length) {
            bt.dynamics = velToDynamic(item.hits[0][1] || 78, m.DynamicValue);
            const usedArts = new Set();
            for (const hit of item.hits) {
              let kind = hit[2] || 'body';
              if (kind === 'body' && pmBass && hit[3] == null) kind = 'pm';
              const aIdx = keyToArtIdx[kind] ?? 3;
              if (usedArts.has(aIdx)) continue;
              usedArts.add(aIdx);
              const note = new m.Note();
              note.percussionArticulation = aIdx;
              bt.addNote(note);
            }
          }
          voice.addBeat(bt);

          if (item.gap >= 15) {
            const gs = beatDurationToGP(item.gap, m.Duration);
            const rb = new m.Beat();
            rb.duration = gs.duration;
            rb.dots = gs.dots;
            rb.tupletNumerator = gs.tupletNumerator;
            rb.tupletDenominator = gs.tupletDenominator;
            rb.isEmpty = false;
            voice.addBeat(rb);
          }
        }
      }
      bar.addVoice(voice);
      st.addBar(bar);
    }
    return tr;
  }

  function buildAlphaTabScore(project, at) {
    const m = at.model;
    const settings = new at.Settings();
    const tracks = collectTracks(project);
    const masterBars = tracks[0]?.bars || project?.bars || [];

    const score = new m.Score();
    score.title = String(project?.title || '未命名曲谱');
    score.instructions = 'Exported by 弦木 Genmu 2.28';

    const baseBpm = Math.round(uClamp(Number(project?.bpm || project?.base || 86), 20, 400));

    // 1. Build MasterBars
    for (let i = 0; i < masterBars.length; i++) {
      const mbSrc = masterBars[i];
      const mb = new m.MasterBar();
      mb.timeSignatureNumerator = mbSrc?.n || 4;
      mb.timeSignatureDenominator = mbSrc?.d || 4;
      if (mbSrc?.repeatStart) mb.isRepeatStart = true;
      if (mbSrc?.repeatEnd && mbSrc.repeatEnd > 0) mb.repeatCount = Math.max(2, Math.round(mbSrc.repeatEnd));
      if (mbSrc?.ending) mb.alternateEndings = parseAlternateEndingsBitmask(mbSrc.ending);
      if (mbSrc?.section) {
        const sec = new m.Section();
        sec.marker = String(mbSrc.section).slice(0, 8);
        sec.text = String(mbSrc.section);
        mb.section = sec;
      }

      if (i === 0) {
        const a0 = new m.Automation();
        a0.type = m.AutomationType.Tempo;
        a0.value = baseBpm;
        a0.ratioPosition = 0;
        a0.isLinear = false;
        mb.tempoAutomations.push(a0);
      }
      if (Array.isArray(mbSrc?.tempo)) {
        for (const [tx, tv] of mbSrc.tempo) {
          if (i === 0 && tx === 0) continue;
          if (!Number.isFinite(tv) || tv <= 0) continue;
          const auto = new m.Automation();
          auto.type = m.AutomationType.Tempo;
          auto.value = Math.round(uClamp(tv, 20, 400));
          auto.ratioPosition = uClamp(tx / Math.max(1, mbSrc.len || 3840), 0, 0.999);
          auto.isLinear = false;
          mb.tempoAutomations.push(auto);
        }
      }
      score.addMasterBar(mb);
    }

    // 2. Build Guitar & Percussion Tracks
    let midiChannel = 0;
    const hasDedicatedPerc = tracks.some(t => t.kind === 'percussion');
    const inlineBodyTracksToAdd = [];

    for (let ti = 0; ti < tracks.length; ti++) {
      const trSrc = tracks[ti];
      const bars = trSrc.bars || masterBars;

      if (trSrc.kind === 'percussion') {
        score.addTrack(buildPercussionTrack(
          at, m, trSrc.name || '吉他琴箱打击', bars, masterBars,
          trSrc.pmBass !== false, trSrc.volume, trSrc.pan, trSrc.mute
        ));
        continue;
      }

      const tr = new m.Track();
      tr.name = String(trSrc.name || (tracks.length > 1 ? `Steel Guitar ${ti + 1}` : 'Steel Guitar'));
      tr.shortName = tr.name.slice(0, 6) || 'Gtr';
      if (midiChannel === 9) midiChannel = 10;
      tr.playbackInfo.program = 25; // Acoustic Guitar (Steel)
      tr.playbackInfo.primaryChannel = midiChannel;
      tr.playbackInfo.secondaryChannel = midiChannel === 8 ? 10 : Math.min(15, midiChannel + 1);
      midiChannel = Math.min(15, midiChannel + 2);
      tr.playbackInfo.volume = uClamp(Math.round(((trSrc.volume ?? 85) / 100) * 16), 0, 16);
      tr.playbackInfo.balance = uClamp(Math.round((((trSrc.pan ?? 0) + 100) / 200) * 16), 0, 16);
      tr.playbackInfo.isMute = !!trSrc.mute;
      tr.playbackInfo.isSolo = !!trSrc.solo;
      tr.ensureStaveCount(1);

      const st = tr.staves[0];
      st.showTablature = true;
      st.showStandardNotation = true;

      const rawTuning = Array.isArray(trSrc.tuning) && trSrc.tuning.length === 6 ? [...trSrc.tuning] : [...STD_TUNING];
      const baseC = baseCaposLocal(trSrc);
      const uniformBase = isUniformLocal(baseC);

      // For uniform capo, store native staff.capo + raw tuning.
      // For spider/partial capo, fold per-string capo offsets into effective tuning so GP plays accurate pitches!
      const headerCapos = uniformBase ? baseC : baseC;
      if (uniformBase) {
        st.stringTuning.tunings = rawTuning;
        st.capo = baseC[0] || 0;
      } else {
        st.stringTuning.tunings = rawTuning.map((midi, s) => midi + baseC[s]);
        st.capo = 0;
      }

      // Track last note per string across bars to set isHammerPullOrigin cleanly on the origin note
      const prevNoteByString = Array(6).fill(null);
      let prevEffCapos = baseC;
      let hasInlineHits = false;

      for (let i = 0; i < masterBars.length; i++) {
        const b = bars[i] || masterBars[i];
        const bar = new m.Bar();
        const voice = new m.Voice();

        if (trSrc.withBody && Array.isArray(b.hits) && b.hits.length) hasInlineHits = true;

        // Register chord name on staff if present
        let barChordId = null;
        if (b.name && m.Chord) {
          barChordId = 'ch_' + b.name;
          if (!st.hasChord(barChordId)) {
            const ch = new m.Chord();
            ch.name = b.name;
            ch.strings = [-1, -1, -1, -1, -1, -1];
            st.addChord(barChordId, ch);
          }
        }

        const timeline = barBeatTimeline(b);
        if (!timeline.length) {
          const rest = new m.Beat();
          rest.duration = m.Duration.Whole;
          rest.isEmpty = false;
          if (barChordId) rest.chordId = barChordId;
          voice.addBeat(rest);
        } else {
          let chordApplied = false;
          for (const item of timeline) {
            const { x, len, gap, c } = item;
            const curCapos = effCapoAtLocal(trSrc, i, x);
            let capoAnno = '';
            if (i === 0 && x === 0 && !uniformBase) {
              capoAnno = fmtCapoLocal(curCapos, { en: true });
            } else if (!caposEqualLocal(curCapos, prevEffCapos)) {
              capoAnno = fmtCapoLocal(curCapos, { en: true, isMidChange: true });
            }
            prevEffCapos = curCapos;

            const spec = beatDurationToGP(len, m.Duration);
            const bt = new m.Beat();
            bt.duration = spec.duration;
            bt.dots = spec.dots;
            bt.tupletNumerator = spec.tupletNumerator;
            bt.tupletDenominator = spec.tupletDenominator;
            bt.isEmpty = false;
            if (barChordId && !chordApplied) {
              bt.chordId = barChordId;
              chordApplied = true;
            }

            const textStr = makeBeatText(b, x, c, capoAnno);
            if (textStr) bt.text = textStr;

            const activeStrings = c && Array.isArray(c.f)
              ? c.f.map((f, s) => (f != null ? s : -1)).filter(s => s >= 0)
              : [];

            if (activeStrings.length) {
              bt.dynamics = velToDynamic(c.v, m.DynamicValue);
              if (c.mode === 'down' && activeStrings.length > 1) bt.brushType = m.BrushType.BrushDown;
              else if (c.mode === 'up' && activeStrings.length > 1) bt.brushType = m.BrushType.BrushUp;
              if (c.brushTicks > 0 && bt.brushType) bt.brushDuration = Math.round(c.brushTicks);
              if (c.slap || c.boardSlap) bt.slap = true;
              if (c.mode === 'mute') bt.isPalmMute = true;

              for (const s of activeStrings) {
                const rawFret = c.f[s];
                const fx = c.fx?.[s] || {};
                // Offset fret by mid-song capo delta relative to track header capo so pitch stays accurate
                const capoDelta = curCapos[s] - headerCapos[s];
                const keepNode = capoDelta !== 0 && (fx.harmonicType === 1 || (fx.tapH && rawFret === 0));
                const exportFret = keepNode ? rawFret : uClamp(Math.round(rawFret + capoDelta), 0, 36);

                const note = new m.Note();
                note.string = 6 - s;
                note.fret = exportFret;
                if (fx.dead) note.isDead = true;
                if (fx.mute || c.mode === 'mute') note.isPalmMute = true;
                if (fx.short) note.isStaccato = true;
                if (fx.writtenRing || fx.len === 0) note.isLetRing = true;
                if (fx.wideVib) note.vibrato = m.VibratoType.Wide;
                else if (fx.vib || fx.neckVib) note.vibrato = m.VibratoType.Slight;
                if (fx.accent < -5) note.isGhost = true;
                else if (fx.accent > 5) note.accentuated = m.AccentuationType.Normal;
                if (fx.finger > 0) note.leftHandFinger = fx.finger;

                // Harmonics
                if (fx.tapH || c.tapH) {
                  note.harmonicType = m.HarmonicType.Tap;
                  note.harmonicValue = fx.harmonicType === 2 ? 12 : (fx.touch || exportFret || 12);
                } else if (fx.harmonicType === 2) {
                  note.harmonicType = m.HarmonicType.Artificial;
                  note.harmonicValue = 12;
                } else if (fx.harmonicType === 1 || fx.pitch != null) {
                  note.harmonicType = m.HarmonicType.Natural;
                  note.harmonicValue = fx.touch ?? exportFret;
                }

                // Slides
                if (fx.entry < 0) note.slideInType = m.SlideInType.IntoFromBelow;
                else if (fx.entry > 0) note.slideInType = m.SlideInType.IntoFromAbove;

                if (fx.exit) {
                  note.slideOutType = fx.slide < 0 ? m.SlideOutType.OutDown : m.SlideOutType.OutUp;
                } else if (fx.slide) {
                  note.slideOutType = fx.slideLegato ? m.SlideOutType.Legato : m.SlideOutType.Shift;
                }

                // Legato (H/P sets isHammerPullOrigin on previous note of same string)
                if (fx.link === 'tap') {
                  note.isLeftHandTapped = true;
                } else if ((fx.link === 'hammer' || fx.link === 'pull') && prevNoteByString[s]) {
                  prevNoteByString[s].isHammerPullOrigin = true;
                }

                bt.addNote(note);
                prevNoteByString[s] = note;
              }
            }

            voice.addBeat(bt);

            if (gap >= 15) {
              const gs = beatDurationToGP(gap, m.Duration);
              const rb = new m.Beat();
              rb.duration = gs.duration;
              rb.dots = gs.dots;
              rb.tupletNumerator = gs.tupletNumerator;
              rb.tupletDenominator = gs.tupletDenominator;
              rb.isEmpty = false;
              voice.addBeat(rb);
            }
          }
        }

        bar.addVoice(voice);
        st.addBar(bar);
      }

      score.addTrack(tr);

      // Preserve inline acoustic body-hits as a companion percussion track when no dedicated percussion track exists
      if (!hasDedicatedPerc && hasInlineHits) {
        inlineBodyTracksToAdd.push({
          name: 'Guitar Body Percussion',
          bars,
          pmBass: !!trSrc.pmBass,
          volume: trSrc.hitVolume ?? 74,
          pan: 0,
          mute: false
        });
      }
    }

    for (const extra of inlineBodyTracksToAdd) {
      score.addTrack(buildPercussionTrack(
        at, m, extra.name, extra.bars, masterBars,
        extra.pmBass, extra.volume, extra.pan, extra.mute
      ));
    }

    score.finish(settings);
    return { score, settings };
  }

  function exportGP(project) {
    const at = getAlphaTab();
    if (!at?.exporter?.Gp7Exporter) {
      throw new Error('alphaTab Gp7Exporter is unavailable in this environment.');
    }
    if (typeof syncActiveTrack === 'function' && project?.tracks) syncActiveTrack(project);
    const warnings = inspectGpExportWarnings(project);
    const { score, settings } = buildAlphaTabScore(project, at);
    const exporter = new at.exporter.Gp7Exporter();
    const bytes = exporter.export(score, settings);
    return { bytes, warnings };
  }

  function exportGPBytes(project) {
    return exportGP(project).bytes;
  }

  function exportGPBlob(project) {
    const { bytes, warnings } = exportGP(project);
    return {
      blob: new Blob([bytes], { type: 'application/octet-stream' }),
      bytes,
      warnings
    };
  }

  if (typeof window !== 'undefined') {
    window.inspectGpExportWarnings = inspectGpExportWarnings;
    window.exportGP = exportGP;
    window.exportGPBytes = exportGPBytes;
    window.exportGPBlob = exportGPBlob;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.inspectGpExportWarnings = inspectGpExportWarnings;
    globalThis.exportGP = exportGP;
    globalThis.exportGPBytes = exportGPBytes;
    globalThis.exportGPBlob = exportGPBlob;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { inspectGpExportWarnings, exportGP, exportGPBytes, exportGPBlob };
  }
})();
