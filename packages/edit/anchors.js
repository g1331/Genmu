// Pure zero-DOM canonical document anchor and bar-range helpers shared by
// browser editor, GenmuRuntime, and Node CLI/MCP patch/diagnostic consumers.

function extractBars(trackOrProject) {
  if (Array.isArray(trackOrProject)) return trackOrProject;
  if (!trackOrProject || typeof trackOrProject !== 'object') return [];
  if (Array.isArray(trackOrProject.bars)) return trackOrProject.bars;
  if (Array.isArray(trackOrProject.tracks) && trackOrProject.tracks.length > 0) {
    const activeIdx = Number.isInteger(trackOrProject.activeTrack)
      ? Math.max(0, Math.min(trackOrProject.tracks.length - 1, trackOrProject.activeTrack))
      : 0;
    const active = trackOrProject.tracks[activeIdx];
    if (active && Array.isArray(active.bars)) return active.bars;
  }
  return [];
}

/**
 * Create a canonical, plain document anchor descriptor.
 * Coordinates are normalized and omitted when unset so anchors serialize cleanly
 * and compare identically across browser UI and CLI/MCP JSON outputs.
 */
export function createAnchor({
  trackIndex = null,
  trackId = null,
  bar = null,
  barId = null,
  tick = null,
  string = null,
} = {}) {
  const anchor = {};
  if (Number.isInteger(trackIndex) && trackIndex >= 0) anchor.trackIndex = trackIndex;
  if (typeof trackId === 'string' && trackId.trim()) anchor.trackId = trackId.trim();
  if (Number.isInteger(bar) && bar >= 1) anchor.bar = bar;
  if (typeof barId === 'string' && barId.trim()) anchor.barId = barId.trim();
  if (Number.isInteger(tick) && tick >= 0) anchor.tick = tick;
  if (Number.isInteger(string) && string >= 0 && string <= 5) anchor.string = string;
  return anchor;
}

/**
 * Resolve either a 1-based `bar` number, a stable `barId` string, or an object
 * `{ bar?, barId? }` against a project, track, or bars array.
 */
export function resolveBarAnchor(trackOrProject, barOrBarId, { field = 'bar', idField = 'barId' } = {}) {
  const bars = extractBars(trackOrProject);
  if (!bars.length) {
    return { error: `Cannot resolve ${field}: target has no bars.` };
  }

  let rawBar = undefined;
  let rawBarId = undefined;

  if (barOrBarId && typeof barOrBarId === 'object' && !Array.isArray(barOrBarId)) {
    rawBar = barOrBarId[field];
    rawBarId = barOrBarId[idField];
  } else if (typeof barOrBarId === 'string') {
    rawBarId = barOrBarId;
  } else {
    rawBar = barOrBarId;
  }

  const hasBar = rawBar !== undefined && rawBar !== null;
  const hasBarId = rawBarId !== undefined && rawBarId !== null;

  let resolvedById = -1;
  let normalizedId = null;
  if (hasBarId) {
    if (typeof rawBarId !== 'string' || !rawBarId.trim()) {
      return { error: `Invalid ${idField}: ${JSON.stringify(rawBarId)}. Expected non-empty string barId.` };
    }
    normalizedId = rawBarId.trim();
    resolvedById = bars.findIndex((b) => b && b.id === normalizedId);
    if (resolvedById < 0) {
      return { error: `Unknown ${idField}: "${normalizedId}". No matching bar in track.` };
    }
  }

  let resolvedByNum = -1;
  if (hasBar) {
    if (typeof rawBar === 'string' && rawBar.trim() && !/^\d+$/.test(rawBar.trim())) {
      const idStr = rawBar.trim();
      const idx = bars.findIndex((b) => b && b.id === idStr);
      if (idx < 0) {
        return { error: `Unknown ${field} barId: "${idStr}". No matching bar in track.` };
      }
      resolvedByNum = idx;
    } else if (!Number.isInteger(rawBar) || rawBar < 1 || rawBar > bars.length) {
      return { error: `Invalid ${field}: ${rawBar}. Expected integer in 1..${bars.length}.` };
    } else {
      resolvedByNum = rawBar - 1;
    }
  }

  if (resolvedById >= 0 && resolvedByNum >= 0 && resolvedById !== resolvedByNum) {
    return {
      error: `Conflicting ${field} (${resolvedByNum + 1}) and ${idField} ("${normalizedId}" -> bar ${resolvedById + 1}).`,
    };
  }

  const barIndex = resolvedById >= 0 ? resolvedById : resolvedByNum;
  if (barIndex < 0) {
    return { error: `Invalid ${field}: ${rawBar}. Expected integer in 1..${bars.length}.` };
  }

  const barObj = bars[barIndex];
  return {
    barIndex,
    barIdx: barIndex,
    bar: barIndex + 1,
    barId: typeof barObj?.id === 'string' ? barObj.id : null,
    barObj,
  };
}

/**
 * Resolve an inclusive bar range `[fromBarOrId, toBarOrId]` to canonical
 * 1-based numbers, 0-based indices, and stable bar IDs.
 */
export function normalizeBarRange(trackOrProject, fromBarOrId = 1, toBarOrId = null) {
  const bars = extractBars(trackOrProject);
  if (!bars.length) {
    return { fromBar: 1, toBar: 0, fromIndex: 0, toIndex: -1, barIds: [] };
  }
  const fromRes = fromBarOrId == null
    ? { barIndex: 0, bar: 1, barId: bars[0]?.id ?? null }
    : resolveBarAnchor(bars, fromBarOrId, { field: 'fromBar', idField: 'fromBarId' });
  if (fromRes.error) return { error: fromRes.error };

  const toRes = toBarOrId == null
    ? { barIndex: bars.length - 1, bar: bars.length, barId: bars[bars.length - 1]?.id ?? null }
    : resolveBarAnchor(bars, toBarOrId, { field: 'toBar', idField: 'toBarId' });
  if (toRes.error) return { error: toRes.error };

  const fromIndex = Math.min(fromRes.barIndex, toRes.barIndex);
  const toIndex = Math.max(fromRes.barIndex, toRes.barIndex);
  const barIds = [];
  for (let i = fromIndex; i <= toIndex; i++) {
    if (typeof bars[i]?.id === 'string') barIds.push(bars[i].id);
  }
  return {
    fromBar: fromIndex + 1,
    toBar: toIndex + 1,
    fromIndex,
    toIndex,
    barIds,
  };
}

/**
 * Compute sorted touched-bar metadata (1-based bar numbers, indices, stable barIds,
 * and bounding range) for a list of patch operations against a project/track.
 */
export function collectTouchedBars(ops, trackOrProject) {
  const bars = extractBars(trackOrProject);
  const indices = new Set();

  if (Array.isArray(ops)) {
    for (const op of ops) {
      if (!op || typeof op !== 'object') continue;
      if (op.bar !== undefined || op.barId !== undefined) {
        const res = resolveBarAnchor(bars, op);
        if (!res.error) indices.add(res.barIndex);
      }
      if (op.afterBar !== undefined || op.afterBarId !== undefined) {
        if (op.afterBar === 0) {
          if (bars.length > 0) indices.add(0);
        } else {
          const res = resolveBarAnchor(bars, op, { field: 'afterBar', idField: 'afterBarId' });
          if (!res.error) indices.add(res.barIndex);
        }
      }
      if (op.fromBar !== undefined || op.toBar !== undefined) {
        const range = normalizeBarRange(bars, op.fromBar ?? 1, op.toBar ?? bars.length);
        if (!range.error) {
          for (let i = range.fromIndex; i <= range.toIndex; i++) indices.add(i);
        }
      }
    }
  }

  const sorted = [...indices].sort((a, b) => a - b);
  const barNumbers = sorted.map((i) => i + 1);
  const barIds = sorted.map((i) => (typeof bars[i]?.id === 'string' ? bars[i].id : null)).filter(Boolean);
  return {
    indices: sorted,
    bars: barNumbers,
    barIds,
    fromBar: barNumbers.length ? barNumbers[0] : null,
    toBar: barNumbers.length ? barNumbers[barNumbers.length - 1] : null,
  };
}

/**
 * Stable string key for comparing or deduplicating anchors.
 */
export function anchorKey(anchor) {
  if (!anchor || typeof anchor !== 'object') return '';
  return [
    anchor.trackIndex ?? '',
    anchor.trackId ?? '',
    anchor.barId ?? '',
    anchor.bar ?? '',
    anchor.tick ?? '',
    anchor.string ?? '',
  ].join(':');
}

export function anchorsEqual(a, b) {
  return anchorKey(a) === anchorKey(b);
}
