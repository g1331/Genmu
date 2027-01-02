// Pure zero-DOM normalized diagnostic and dry-run patch proposal summary helpers
// shared by browser editor UI and CLI/MCP tools.
import { createAnchor, resolveBarAnchor, collectTouchedBars } from './anchors.js';

export const DIAGNOSTIC_SEVERITIES = Object.freeze(['error', 'warning', 'comfort']);
const VALID_SEVERITIES = new Set(DIAGNOSTIC_SEVERITIES);

function normalizeSeverity(raw) {
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (VALID_SEVERITIES.has(s)) return s;
    if (s === 'info' || s === 'hint' || s === 'ergonomic') return 'comfort';
    if (s === 'warn') return 'warning';
  }
  return 'warning';
}

function resolveBarsOf(trackOrProject) {
  if (Array.isArray(trackOrProject)) return trackOrProject;
  if (!trackOrProject || typeof trackOrProject !== 'object') return [];
  if (Array.isArray(trackOrProject.bars)) return trackOrProject.bars;
  if (Array.isArray(trackOrProject.tracks) && trackOrProject.tracks.length > 0) {
    const idx = Number.isInteger(trackOrProject.activeTrack)
      ? Math.max(0, Math.min(trackOrProject.tracks.length - 1, trackOrProject.activeTrack))
      : 0;
    return trackOrProject.tracks[idx]?.bars || [];
  }
  return [];
}

function enrichAnchor(rawAnchor, trackOrProject) {
  const base = createAnchor(rawAnchor || {});
  if (trackOrProject && (base.bar != null || base.barId != null)) {
    const res = resolveBarAnchor(trackOrProject, base);
    if (!res.error) {
      base.bar = res.bar;
      if (res.barId) base.barId = res.barId;
    }
  }
  if (trackOrProject && typeof trackOrProject === 'object' && !Array.isArray(trackOrProject)) {
    if (base.trackIndex == null && Number.isInteger(trackOrProject.activeTrack)) {
      base.trackIndex = trackOrProject.activeTrack;
    }
    if (base.trackId == null && Array.isArray(trackOrProject.tracks) && base.trackIndex != null) {
      const tr = trackOrProject.tracks[base.trackIndex];
      if (typeof tr?.id === 'string' && tr.id) base.trackId = tr.id;
    } else if (base.trackId == null && typeof trackOrProject.id === 'string' && trackOrProject.id) {
      base.trackId = trackOrProject.id;
    }
  }
  return base;
}

/**
 * Construct a normalized diagnostic record (`severity: 'error' | 'warning' | 'comfort'`,
 * `anchor`, `related`, `code`, `message`, optional `suggestion`).
 */
export function createDiagnostic({
  severity = 'warning',
  code = 'DIAGNOSTIC',
  message = '',
  anchor = null,
  related = [],
  suggestion = null,
} = {}, trackOrProject = null) {
  const diag = {
    severity: normalizeSeverity(severity),
    code: String(code || 'DIAGNOSTIC'),
    message: String(message || ''),
    anchor: enrichAnchor(anchor, trackOrProject),
    related: Array.isArray(related)
      ? related.filter(Boolean).map((r) => ({
          anchor: enrichAnchor(r.anchor || r, trackOrProject),
          ...(r.message ? { message: String(r.message) } : {}),
        }))
      : [],
  };
  if (suggestion != null && String(suggestion).trim()) {
    diag.suggestion = String(suggestion);
  }
  return diag;
}

/**
 * Normalize a legacy solver/meter issue (e.g. from `validateFingering` or `computeMeterIssues`)
 * into the shared canonical diagnostic shape.
 */
export function normalizeDiagnostic(issue, trackOrProject = null) {
  if (!issue || typeof issue !== 'object') {
    return createDiagnostic({ severity: 'warning', code: 'UNKNOWN', message: String(issue || '') }, trackOrProject);
  }
  const anchorInput = issue.anchor && typeof issue.anchor === 'object'
    ? issue.anchor
    : {
        trackIndex: issue.trackIndex,
        trackId: issue.trackId,
        bar: issue.bar,
        barId: issue.barId,
        tick: issue.tick,
        string: issue.string !== undefined ? issue.string : issue.s,
      };
  return createDiagnostic({
    severity: issue.severity,
    code: issue.code || (issue.status ? `METER_${String(issue.status).toUpperCase()}` : 'DIAGNOSTIC'),
    message: issue.message || '',
    anchor: anchorInput,
    related: issue.related,
    suggestion: issue.suggestion,
  }, trackOrProject);
}

/**
 * Aggregate counts and groupings for a list of normalized diagnostics.
 */
export function summarizeDiagnostics(diagnostics = []) {
  const list = Array.isArray(diagnostics) ? diagnostics : [];
  let errorCount = 0;
  let warningCount = 0;
  let comfortCount = 0;
  const byCode = {};
  const byBar = {};

  for (const d of list) {
    if (!d) continue;
    const sev = normalizeSeverity(d.severity);
    if (sev === 'error') errorCount++;
    else if (sev === 'comfort') comfortCount++;
    else warningCount++;

    const code = String(d.code || 'DIAGNOSTIC');
    byCode[code] = (byCode[code] || 0) + 1;

    const barKey = d.anchor?.barId || (d.anchor?.bar != null ? String(d.anchor.bar) : null);
    if (barKey) byBar[barKey] = (byBar[barKey] || 0) + 1;
  }

  return {
    ok: errorCount === 0,
    total: list.length,
    errorCount,
    warningCount,
    comfortCount,
    byCode,
    byBar,
  };
}

/**
 * Summarize a dry-run or applied patch result into a uniform proposal report
 * consumable identically by browser preview UI and CLI/MCP tools.
 */
export function summarizePatchProposal(beforeProject, patchResult, ops = [], extraDiagnostics = []) {
  const res = patchResult && typeof patchResult === 'object' ? patchResult : { ok: false, errors: ['Missing patch result'] };
  const afterProject = res.project || null;

  const beforeBars = resolveBarsOf(beforeProject);
  const afterBars = afterProject ? resolveBarsOf(afterProject) : [];
  const hasOpaqueId = (id) => typeof id === 'string' && id.length >= 1 && id.length <= 64;
  const beforeIds = new Set(beforeBars.map((b) => b?.id).filter(hasOpaqueId));
  const afterIds = new Set(afterBars.map((b) => b?.id).filter(hasOpaqueId));

  const addedBars = afterProject
    ? afterBars
      .map((b, i) => ({ bar: i + 1, barId: hasOpaqueId(b?.id) ? b.id : null }))
      .filter((entry) => entry.barId !== null && !beforeIds.has(entry.barId))
    : [];
  const removedBars = afterProject
    ? beforeBars
      .map((b, i) => ({ bar: i + 1, barId: hasOpaqueId(b?.id) ? b.id : null }))
      .filter((entry) => entry.barId !== null && !afterIds.has(entry.barId))
    : [];

  const touchedBars = collectTouchedBars(ops, afterProject || beforeProject);
  const diagnostics = [];

  if (Array.isArray(res.errors)) {
    for (const errMsg of res.errors) {
      diagnostics.push(createDiagnostic({
        severity: 'error',
        code: 'PATCH_ERROR',
        message: errMsg,
      }, beforeProject));
    }
  }
  if (Array.isArray(res.warnings)) {
    for (const warnMsg of res.warnings) {
      diagnostics.push(createDiagnostic({
        severity: 'warning',
        code: 'PATCH_WARNING',
        message: warnMsg,
      }, afterProject || beforeProject));
    }
  }
  if (Array.isArray(res.meterIssues)) {
    for (const mi of res.meterIssues) {
      const severity = mi.status === 'overflow' ? 'error' : 'warning';
      const code = mi.status === 'overflow'
        ? 'METER_OVERFLOW'
        : mi.status === 'underflow'
          ? 'METER_UNDERFLOW'
          : mi.status === 'collision'
            ? 'METER_COLLISION'
            : 'METER_ISSUE';
      diagnostics.push(createDiagnostic({
        severity,
        code,
        message: `Bar ${mi.bar}: ${mi.status} (${mi.deltaTicks} ticks).`,
        anchor: { bar: mi.bar, tick: 0 },
      }, afterProject || beforeProject));
    }
  }
  if (Array.isArray(extraDiagnostics)) {
    for (const item of extraDiagnostics) {
      diagnostics.push(normalizeDiagnostic(item, afterProject || beforeProject));
    }
  }

  return {
    ok: Boolean(res.ok),
    applied: Number.isInteger(res.applied) ? res.applied : 0,
    barCountBefore: beforeBars.length,
    barCountAfter: afterBars.length,
    touchedBars,
    addedBars,
    removedBars,
    diagnostics,
    summary: summarizeDiagnostics(diagnostics),
  };
}
