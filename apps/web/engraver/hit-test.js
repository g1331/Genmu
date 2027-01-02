/* Genmu Score Engraver — Hit-Testing, Pointer/Touch Interaction, Follow & Overlays */
;(function (global) {
  'use strict';
  const E = (global.__genmuEngraver = global.__genmuEngraver || {});
  const {
    SVG_NS, _clamp, getProjectTracks, normSelection, isInSelection, svgEl,
  } = E;

  function createEngraverInteraction(S) {
    function emitFollowChange() {
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('genmu:followchange', { detail: getFollowState() }));
      }
    }

    function getFollowState() {
      return {
        mode: S.followMode,
        detached: S.followDetached,
        active: S.followMode === 'auto' && !S.followDetached,
        playing: S.currentPlaySysIdx >= 0 || !!S.lastPlayTarget
      };
    }

    function detachFollowOnUserScroll() {
      if (!S.viewportEl) return;
      if (S.viewportEl.scrollHeight <= S.viewportEl.clientHeight + 2) return;
      if (S.followMode === 'auto' && !S.followDetached && (S.currentPlaySysIdx >= 0 || S.lastPlayTarget)) {
        S.followDetached = true;
        emitFollowChange();
      }
    }

    function scrollToSystem(sysIdx, smooth = true, always = false) {
      if (!S.viewportEl || sysIdx < 0 || !S.systemsMeta[sysIdx]) return;
      const sys = S.systemsMeta[sysIdx];
      const vpRect = S.viewportEl.getBoundingClientRect();
      const svgRect = sys.svg.getBoundingClientRect();
      const vb = sys.svg.viewBox.baseVal;
      if (!(vb.height > 0 && svgRect.height > 0)) return;
      const scale = svgRect.height / vb.height;
      const sysTopPx = svgRect.top + sys.sysTopY * scale;
      const sysBotPx = svgRect.top + sys.sysBotY * scale;
      const margin = 36;
      if (always || sysTopPx < vpRect.top + margin || sysBotPx > vpRect.bottom - margin) {
        const targetTop = Math.max(0, S.viewportEl.scrollTop + (sysTopPx - vpRect.top) - Math.max(24, vpRect.height * 0.28));
        const dist = Math.abs(targetTop - S.viewportEl.scrollTop);
        const useSmooth = smooth && dist < vpRect.height * 1.6;
        S.programmaticScrollUntil = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + (useSmooth ? 700 : 140);
        S.lastVpScrollTop = targetTop;
        S.viewportEl.scrollTo({
          top: targetTop,
          behavior: useSmooth ? 'smooth' : 'auto'
        });
      }
    }

    function findBeatMetaFor(barIdx, x = 0) {
      if (!S.lastProject || !S.systemsMeta.length) return null;
      const { activeIdx } = getProjectTracks(S.lastProject);
      const list = S.barBeatsMap.get(`${activeIdx}:${barIdx}`);
      if (!list || !list.length) return null;
      let meta = list[0];
      for (let k = list.length - 1; k >= 0; k--) {
        if (list[k].x <= x) {
          meta = list[k];
          break;
        }
      }
      return meta;
    }

    function scrollToBeat(barIdx, x = 0, smooth = true) {
      const meta = findBeatMetaFor(barIdx, x);
      if (!meta) return false;
      scrollToSystem(meta.sysIdx, smooth, true);
      return true;
    }

    function recenter(smooth = true) {
      const changed = S.followMode !== 'auto' || S.followDetached;
      S.followMode = 'auto';
      S.followDetached = false;
      S.lastScrollSysIdx = -1;
      if (changed) emitFollowChange();
      const target = S.lastPlayTarget || S.lastState?.pos;
      if (!target) return getFollowState();
      const meta = findBeatMetaFor(target.i, target.x);
      if (meta) {
        S.lastScrollSysIdx = meta.sysIdx;
        scrollToSystem(meta.sysIdx, smooth, true);
      }
      return getFollowState();
    }

    function setFollowMode(mode, opts = {}) {
      const next = mode === 'free' ? 'free' : 'auto';
      const changed = S.followMode !== next || S.followDetached;
      S.followMode = next;
      S.followDetached = false;
      if (changed) emitFollowChange();
      if (next === 'auto' && opts.scroll !== false) {
        recenter(opts.smooth !== false);
      }
      return getFollowState();
    }

    // Drag selection & velocity drag state
    let dragSelAnchor = null;
    let dragSelActive = false;
    let dragSelLast = null;
    let dragVel = null;


    function clientToSvgPoint(svg, clientX, clientY) {
      const rect = svg.getBoundingClientRect();
      const vb = svg.viewBox.baseVal;
      if (!rect.width || !rect.height || !vb.width || !vb.height) return { x: 0, y: 0 };
      return {
        x: ((clientX - rect.left) / rect.width) * vb.width,
        y: ((clientY - rect.top) / rect.height) * vb.height
      };
    }

    function hitTestBeat(targetEl, clientX, clientY) {
      let meta = null;
      let pt = null;
      const hit = targetEl?.closest?.('[data-sc-beat]');
      if (hit) {
        meta = S.beatMetaMap.get(hit.getAttribute('data-sc-beat')) || null;
        if (meta) pt = clientToSvgPoint(meta.svg, clientX, clientY);
      }
      if (!meta) {
        const svg = targetEl?.closest?.('svg.scSvg') || targetEl?.closest?.('svg');
        if (!svg) return null;
        pt = clientToSvgPoint(svg, clientX, clientY);
        let best = null;
        let bestDist = Infinity;
        for (const m of S.beatMetaMap.values()) {
          if (m.svg !== svg) continue;
          const topY = (m.sysTopY || 0) + m.fullTop;
          const botY = (m.sysTopY || 0) + m.fullBottom;
          if (pt.y < topY - 4 || pt.y > botY + 4) continue;
          if (pt.x < m.colLeft - 4 || pt.x > m.colRight + 4) continue;
          const dx = Math.abs(pt.x - m.cx);
          const dy = pt.y < topY ? (topY - pt.y) : (pt.y > botY ? (pt.y - botY) : 0);
          const dist = dx + dy * 4;
          if (dist < bestDist) {
            bestDist = dist;
            best = m;
          }
        }
        meta = best;
      }
      if (!meta || !pt) return null;
      const localY = pt.y - (meta.sysTopY || 0);
      let s = _clamp(Math.round((localY - meta.tabTop) / meta.rowGap), 0, meta.rows - 1);
      // If user clicked in the 5-line standard staff above TAB, snap to first played string or 0
      if (localY < meta.tabTop - meta.rowGap * 0.6 && meta.firstPlayedString != null) {
        s = meta.firstPlayedString;
      }
      return { meta, s, pt: { x: pt.x, y: localY } };
    }

    function bindEvents() {
      if (!S.viewportEl) return;
      if (S.listenerAbort) S.listenerAbort.abort();
      S.listenerAbort = typeof AbortController === 'function' ? new AbortController() : null;
      const sig = S.listenerAbort ? { signal: S.listenerAbort.signal } : undefined;

      const activeTouches = new Map();
      let touchPending = null;
      let touchLongTimer = null;
      let lastTouchLongAt = 0;
      let lastTouchActivityAt = 0;
      let pinchState = null;

      function clearTouchPending() {
        if (touchLongTimer) {
          clearTimeout(touchLongTimer);
          touchLongTimer = null;
        }
        touchPending = null;
      }

      function cancelVelDrag() {
        if (!dragVel) return;
        if (dragVel.barEl) {
          if (dragVel.origY != null) dragVel.barEl.setAttribute('y', dragVel.origY);
          if (dragVel.origH != null) dragVel.barEl.setAttribute('height', dragVel.origH);
        }
        if (dragVel.lblEl && dragVel.origText != null) {
          dragVel.lblEl.textContent = dragVel.origText;
        }
        dragVel = null;
      }

      function touchDistance() {
        if (activeTouches.size < 2) return 0;
        const pts = [...activeTouches.values()];
        return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }

      function clearAllPointers() {
        clearTouchPending();
        activeTouches.clear();
        pinchState = null;
        cancelVelDrag();
        dragSelAnchor = null;
        dragSelActive = false;
        dragSelLast = null;
      }

      S.viewportEl.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'touch') {
          lastTouchActivityAt = Date.now();
          activeTouches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          if (activeTouches.size >= 2) {
            clearTouchPending();
            if (dragVel && dragVel.pointerType === 'touch') cancelVelDrag();
            if (dragSelAnchor && dragSelAnchor.pointerType === 'touch') {
              dragSelAnchor = null;
              dragSelActive = false;
              dragSelLast = null;
            }
            const d0 = touchDistance();
            if (d0 > 12) {
              pinchState = { startDist: d0, startZoom: S.view.zoom, lastZoom: S.view.zoom };
            }
            return;
          }

          // Velocity bar drag handling on single touch (skip if mouse/pen drag already owns dragVel)
          const velHit = ev.target.closest?.('[data-sc-vel]');
          if (velHit && !dragVel) {
            ev.preventDefault();
            const barIdx = Number(velHit.getAttribute('data-bar'));
            const x = Number(velHit.getAttribute('data-x'));
            const svg = velHit.closest('svg');
            const velTop = Number(velHit.getAttribute('data-vtop'));
            const velH = Number(velHit.getAttribute('data-vh'));
            const barEl = velHit.parentElement?.querySelector?.('.scVelBar');
            const lblEl = velHit.parentElement?.querySelector?.('.scVelVal');
            dragVel = {
              barIdx, x, svg, hitEl: velHit, velTop, velH, barEl, lblEl, lastV: -1,
              pointerId: ev.pointerId, pointerType: 'touch',
              origY: barEl?.getAttribute?.('y') ?? null,
              origH: barEl?.getAttribute?.('height') ?? null,
              origText: lblEl?.textContent ?? null,
            };
            updateVelDrag(ev.clientY, false);
            return;
          }

          // Defer touch bar/beat selection until pointerup so 1-finger drag scrolls smoothly
          const barHead = ev.target.closest?.('[data-sc-barhead]');
          const barHeadIdx = barHead ? Number(barHead.getAttribute('data-sc-barhead')) : null;
          const found = barHeadIdx == null ? hitTestBeat(ev.target, ev.clientX, ev.clientY) : null;
          if (barHeadIdx == null && !found) return;

          clearTouchPending();
          touchPending = {
            pointerId: ev.pointerId,
            startX: ev.clientX,
            startY: ev.clientY,
            found,
            barHeadIdx,
            longFired: false,
          };
          if (found && typeof S.callbacks.onTouchContext === 'function') {
            const pendingRef = touchPending;
            touchLongTimer = setTimeout(() => {
              touchLongTimer = null;
              if (touchPending !== pendingRef || activeTouches.size !== 1) return;
              pendingRef.longFired = true;
              lastTouchLongAt = Date.now();
              try { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(10); } catch (_) {}
              S.callbacks.onTouchContext(
                pendingRef.found.meta.trackIdx,
                pendingRef.found.meta.barIdx,
                pendingRef.found.meta.x,
                pendingRef.found.s,
                pendingRef.startX,
                pendingRef.startY
              );
            }, 420);
          }
          return;
        }

        // Velocity bar drag handling (mouse / pen)
        const velHit = ev.target.closest?.('[data-sc-vel]');
        if (velHit && ev.button === 0) {
          ev.preventDefault();
          const barIdx = Number(velHit.getAttribute('data-bar'));
          const x = Number(velHit.getAttribute('data-x'));
          const svg = velHit.closest('svg');
          const velTop = Number(velHit.getAttribute('data-vtop'));
          const velH = Number(velHit.getAttribute('data-vh'));
          const barEl = velHit.parentElement?.querySelector?.('.scVelBar');
          const lblEl = velHit.parentElement?.querySelector?.('.scVelVal');
          dragVel = {
            barIdx, x, svg, hitEl: velHit, velTop, velH, barEl, lblEl, lastV: -1,
            pointerId: ev.pointerId, pointerType: ev.pointerType || 'mouse',
            origY: barEl?.getAttribute?.('y') ?? null,
            origH: barEl?.getAttribute?.('height') ?? null,
            origText: lblEl?.textContent ?? null,
          };
          updateVelDrag(ev.clientY, false);
          return;
        }

        // Bar header click
        const barHead = ev.target.closest?.('[data-sc-barhead]');
        if (barHead && ev.button === 0) {
          const barIdx = Number(barHead.getAttribute('data-sc-barhead'));
          if (typeof S.callbacks.onBarClick === 'function') S.callbacks.onBarClick(barIdx);
          else if (typeof S.callbacks.onSelect === 'function') {
            const { activeIdx } = getProjectTracks(S.lastProject);
            S.callbacks.onSelect(activeIdx, barIdx, 0, S.lastState?.pos?.s ?? 0, ev);
          }
          return;
        }

        if (ev.button !== 0) return;
        const found = hitTestBeat(ev.target, ev.clientX, ev.clientY);
        if (!found) return;
        const { meta, s } = found;

        if (ev.shiftKey && S.lastState?.pos) {
          const anchor = { i: S.lastState.pos.i, x: S.lastState.pos.x };
          const focus = { i: meta.barIdx, x: meta.x };
          const norm = normSelection({ anchor, focus });
          updateCursor({ i: meta.barIdx, x: meta.x, s }, norm);
          if (typeof S.callbacks.onRangeSelect === 'function') {
            S.callbacks.onRangeSelect({ ...norm, anchor, focus });
          }
          return;
        }

        // Begin potential drag selection (mouse / pen)
        dragSelAnchor = { i: meta.barIdx, x: meta.x, s, trackIdx: meta.trackIdx, pointerId: ev.pointerId, pointerType: ev.pointerType || 'mouse' };
        dragSelActive = false;
        dragSelLast = null;
        if (typeof S.callbacks.onSelect === 'function') {
          S.callbacks.onSelect(meta.trackIdx, meta.barIdx, meta.x, s, ev);
        }
      }, sig);

      window.addEventListener('pointermove', (ev) => {
        if (ev.pointerType === 'touch') {
          if (activeTouches.has(ev.pointerId)) {
            activeTouches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          }
          if (pinchState && activeTouches.size >= 2) {
            const dist = touchDistance();
            if (dist > 12 && pinchState.startDist > 12) {
              const nextZ = Math.round(_clamp(pinchState.startZoom * (dist / pinchState.startDist), 0.6, 1.8) * 20) / 20;
              if (Math.abs(nextZ - pinchState.lastZoom) >= 0.05) {
                pinchState.lastZoom = nextZ;
                S.setView({ zoom: nextZ });
                if (typeof S.callbacks.onZoomChange === 'function') S.callbacks.onZoomChange(S.view.zoom);
              }
            }
            return;
          }
          if (dragVel && dragVel.pointerType === 'touch' && dragVel.pointerId === ev.pointerId) {
            updateVelDrag(ev.clientY, false);
            return;
          }
          if (touchPending && ev.pointerId === touchPending.pointerId) {
            const dist = Math.hypot(ev.clientX - touchPending.startX, ev.clientY - touchPending.startY);
            if (dist > 9) {
              clearTouchPending();
              detachFollowOnUserScroll();
            }
          }
          return;
        }
        if (dragVel && dragVel.pointerType === (ev.pointerType || 'mouse') && dragVel.pointerId === ev.pointerId) {
          updateVelDrag(ev.clientY, false);
          return;
        }
        if (!dragSelAnchor || dragSelAnchor.pointerType !== (ev.pointerType || 'mouse') || dragSelAnchor.pointerId !== ev.pointerId) return;
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const found = hitTestBeat(el, ev.clientX, ev.clientY);
        if (!found) return;
        const { meta } = found;
        if (meta.barIdx !== dragSelAnchor.i || meta.x !== dragSelAnchor.x) {
          dragSelActive = true;
          const anchor = { i: dragSelAnchor.i, x: dragSelAnchor.x };
          const focus = { i: meta.barIdx, x: meta.x };
          const norm = normSelection({ anchor, focus });
          dragSelLast = { ...norm, anchor, focus };
          renderSelectionOverlay(norm);
        }
      }, sig);

      window.addEventListener('pointerup', (ev) => {
        if (ev.pointerType === 'touch') {
          lastTouchActivityAt = Date.now();
          activeTouches.delete(ev.pointerId);
          if (activeTouches.size < 2) pinchState = null;
          if (dragVel && dragVel.pointerType === 'touch' && dragVel.pointerId === ev.pointerId) {
            updateVelDrag(ev.clientY, true);
            dragVel = null;
            return;
          }
          if (touchPending && ev.pointerId === touchPending.pointerId) {
            const pending = touchPending;
            clearTouchPending();
            if (!pending.longFired) {
              if (pending.barHeadIdx != null) {
                if (typeof S.callbacks.onBarClick === 'function') S.callbacks.onBarClick(pending.barHeadIdx);
                else if (typeof S.callbacks.onSelect === 'function') {
                  const { activeIdx } = getProjectTracks(S.lastProject);
                  S.callbacks.onSelect(activeIdx, pending.barHeadIdx, 0, S.lastState?.pos?.s ?? 0, ev);
                }
              } else if (pending.found) {
                const { meta, s } = pending.found;
                const rangeLatch = typeof S.callbacks.isTouchRangeMode === 'function' ? S.callbacks.isTouchRangeMode() : !!global.__genmuTouchRangeLatch;
                if (rangeLatch && S.lastState?.pos) {
                  const anchor = { i: S.lastState.pos.i, x: S.lastState.pos.x };
                  const focus = { i: meta.barIdx, x: meta.x };
                  const norm = normSelection({ anchor, focus });
                  updateCursor({ i: meta.barIdx, x: meta.x, s }, norm);
                  if (typeof S.callbacks.onRangeSelect === 'function') {
                    S.callbacks.onRangeSelect({ ...norm, anchor, focus });
                  }
                } else if (typeof S.callbacks.onSelect === 'function') {
                  S.callbacks.onSelect(meta.trackIdx, meta.barIdx, meta.x, s, ev);
                }
              }
            }
          }
          return;
        }
        if (dragVel && dragVel.pointerType === (ev.pointerType || 'mouse') && dragVel.pointerId === ev.pointerId) {
          updateVelDrag(ev.clientY, true);
          dragVel = null;
          return;
        }
        if (!dragSelAnchor || dragSelAnchor.pointerType !== (ev.pointerType || 'mouse') || dragSelAnchor.pointerId !== ev.pointerId) return;
        if (dragSelActive) {
          const el = document.elementFromPoint(ev.clientX, ev.clientY);
          const found = hitTestBeat(el, ev.clientX, ev.clientY);
          let finalSel = dragSelLast;
          if (found) {
            const anchor = { i: dragSelAnchor.i, x: dragSelAnchor.x };
            const focus = { i: found.meta.barIdx, x: found.meta.x };
            const norm = normSelection({ anchor, focus });
            finalSel = { ...norm, anchor, focus };
          }
          if (finalSel) {
            renderSelectionOverlay(finalSel);
            if (typeof S.callbacks.onRangeSelect === 'function') {
              S.callbacks.onRangeSelect(finalSel);
            }
          }
        }
        dragSelAnchor = null;
        dragSelActive = false;
        dragSelLast = null;
      }, sig);

      window.addEventListener('pointercancel', (ev) => {
        if (ev.pointerType === 'touch') {
          lastTouchActivityAt = Date.now();
          activeTouches.delete(ev.pointerId);
          if (activeTouches.size < 2) pinchState = null;
          if (touchPending && ev.pointerId === touchPending.pointerId) clearTouchPending();
          if (dragVel && dragVel.pointerType === 'touch' && dragVel.pointerId === ev.pointerId) cancelVelDrag();
          return;
        }
        if (dragVel && dragVel.pointerType === (ev.pointerType || 'mouse') && dragVel.pointerId === ev.pointerId) cancelVelDrag();
        if (dragSelAnchor && dragSelAnchor.pointerType === (ev.pointerType || 'mouse') && dragSelAnchor.pointerId === ev.pointerId) {
          dragSelAnchor = null;
          dragSelActive = false;
          dragSelLast = null;
        }
      }, sig);

      window.addEventListener('blur', clearAllPointers, sig);

      S.viewportEl.addEventListener('contextmenu', (ev) => {
        if (ev.pointerType !== 'mouse' && (activeTouches.size > 0 || ev.pointerType === 'touch' || Date.now() - lastTouchActivityAt < 900 || Date.now() - lastTouchLongAt < 1200)) {
          ev.preventDefault();
          return;
        }
        const found = hitTestBeat(ev.target, ev.clientX, ev.clientY);
        if (!found) return;
        ev.preventDefault();
        if (typeof S.callbacks.onRightClick === 'function') {
          S.callbacks.onRightClick(found.meta.trackIdx, found.meta.barIdx, found.meta.x, found.s);
        }
      }, sig);

      // Ctrl+Wheel zoom; normal wheel during playback detaches auto-follow into Free Scroll
      S.viewportEl.addEventListener('wheel', (ev) => {
        if (ev.ctrlKey) {
          ev.preventDefault();
          const delta = ev.deltaY < 0 ? 0.1 : -0.1;
          S.setView({ zoom: Math.round(_clamp(S.view.zoom + delta, 0.6, 1.8) * 10) / 10 });
          return;
        }
        if (Math.abs(ev.deltaY) > 0 || Math.abs(ev.deltaX) > 0) {
          detachFollowOnUserScroll();
        }
      }, sig ? { passive: false, signal: S.listenerAbort.signal } : { passive: false });

      // Touch drag or scrollbar drag during playback detaches auto-follow cleanly
      S.viewportEl.addEventListener('touchmove', () => {
        detachFollowOnUserScroll();
      }, sig ? { passive: true, signal: S.listenerAbort.signal } : { passive: true });

      S.viewportEl.addEventListener('scroll', () => {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const curTop = S.viewportEl.scrollTop;
        const moved = Math.abs(curTop - S.lastVpScrollTop) > 4;
        S.lastVpScrollTop = curTop;
        if (now > S.programmaticScrollUntil && moved) {
          detachFollowOnUserScroll();
        }
      }, sig ? { passive: true, signal: S.listenerAbort.signal } : { passive: true });

      if (typeof document !== 'undefined') {
        document.addEventListener('genmu:langchange', () => {
          if (S.lastProject && S.viewportEl) S.render(S.lastProject, S.lastTm, S.lastState);
        }, sig);
      }
      if (typeof window !== 'undefined') {
        window.addEventListener('beforeprint', () => S.enterPrintMode(), sig);
        window.addEventListener('afterprint', () => S.exitPrintMode(), sig);
      }
    }

    function updateVelDrag(clientY, commit) {
      if (!dragVel) return;
      const r = dragVel.hitEl?.getBoundingClientRect?.();
      const frac = r && r.height > 0
        ? _clamp(1 - (clientY - r.top) / r.height, 0.02, 1)
        : _clamp(1 - (clientToSvgPoint(dragVel.svg, 0, clientY).y - dragVel.velTop) / dragVel.velH, 0.02, 1);
      const v = _clamp(Math.round(frac * 127), 1, 127);
      const h = Math.max(2, (v / 127) * (dragVel.velH - 6));
      if (dragVel.barEl) {
        dragVel.barEl.setAttribute('y', (dragVel.velTop + dragVel.velH - 2 - h).toFixed(1));
        dragVel.barEl.setAttribute('height', h.toFixed(1));
      }
      if (dragVel.lblEl) dragVel.lblEl.textContent = String(v);
      if (commit && v !== dragVel.lastV && typeof S.callbacks.onVelocityChange === 'function') {
        dragVel.lastV = v;
        S.callbacks.onVelocityChange(dragVel.barIdx, dragVel.x, v);
      }
    }

    // ----------------------------------------------------------------------
    // Fast Overlay Updaters (Zero Full SVG Rebuild!)
    // ----------------------------------------------------------------------
    function renderSelectionOverlay(norm) {
      for (const sys of S.systemsMeta) {
        if (sys.selGroup) sys.selGroup.replaceChildren();
      }
      if (!norm) return;
      // Group highlighted beats per (sysIdx, trackIdx) into contiguous bands
      const activeIdx = getProjectTracks(S.lastProject).activeIdx;
      for (let b = norm.fromBar; b <= norm.toBar; b++) {
        const list = S.barBeatsMap.get(`${activeIdx}:${b}`);
        if (!list || !list.length) continue;
        const matched = list.filter(m => isInSelection(norm, b, m.x));
        if (!matched.length) continue;
        const first = matched[0];
        const last = matched[matched.length - 1];
        const sys = S.systemsMeta[first.sysIdx];
        if (!sys?.selGroup) continue;
        svgEl(sys.selGroup, 'rect', {
          x: first.colLeft,
          y: first.fullTop,
          width: Math.max(12, last.colRight - first.colLeft),
          height: first.fullBottom - first.fullTop,
          rx: 3,
          class: 'scSelBand'
        });
      }
    }

    function updateCursor(newPos, newSelection) {
      if (!S.lastProject || !S.systemsMeta.length) return;
      const { activeIdx } = getProjectTracks(S.lastProject);
      const p = newPos || S.lastState?.pos || { i: 0, x: 0, s: 0 };
      if (S.lastState) {
        S.lastState.pos = { ...p };
        if (newSelection !== undefined) S.lastState.selection = normSelection(newSelection);
      }

      // Hide previous cursor
      if (S.currentCursorSysIdx >= 0 && S.systemsMeta[S.currentCursorSysIdx]?.cursorGroup) {
        S.systemsMeta[S.currentCursorSysIdx].cursorGroup.setAttribute('display', 'none');
      }

      let meta = S.beatMetaMap.get(`${activeIdx}:${p.i}:${p.x}`);
      if (!meta) {
        // Nearest beat in bar if exact x isn't in DOM yet
        const list = S.barBeatsMap.get(`${activeIdx}:${p.i}`);
        if (list && list.length) {
          for (let k = list.length - 1; k >= 0; k--) {
            if (list[k].x <= p.x) { meta = list[k]; break; }
          }
          if (!meta) meta = list[0];
        }
      }

      if (meta) {
        const sys = S.systemsMeta[meta.sysIdx];
        if (sys?.cursorGroup && sys?.cursorRect) {
          const s = _clamp(p.s ?? 0, 0, meta.rows - 1);
          const cy = meta.tabTop + s * meta.rowGap;
          const rh = meta.rowGap * 0.94;
          const rw = 24;
          sys.cursorRect.setAttribute('x', (meta.cx - rw / 2).toFixed(1));
          sys.cursorRect.setAttribute('y', (cy - rh / 2).toFixed(1));
          sys.cursorRect.setAttribute('width', rw.toFixed(1));
          sys.cursorRect.setAttribute('height', rh.toFixed(1));
          sys.cursorGroup.removeAttribute('display');
          S.currentCursorSysIdx = meta.sysIdx;
        }
      }

      if (newSelection !== undefined) {
        renderSelectionOverlay(normSelection(newSelection));
      }
    }

    function clearPlayhead() {
      if (S.currentPlaySysIdx >= 0 && S.systemsMeta[S.currentPlaySysIdx]?.playheadGroup) {
        S.systemsMeta[S.currentPlaySysIdx].playheadGroup.setAttribute('display', 'none');
      }
      const hadPlay = S.currentPlaySysIdx >= 0 || !!S.lastPlayTarget || S.followDetached;
      S.currentPlaySysIdx = -1;
      S.lastPlayTarget = null;
      S.lastScrollSysIdx = -1;
      if (S.followDetached) S.followDetached = false;
      if (hadPlay) emitFollowChange();
    }

    function followPlayback(barIdx, x, force = false) {
      if (!S.lastProject || !S.systemsMeta.length) return;
      const meta = findBeatMetaFor(barIdx, x);
      if (!meta) return;

      const sys = S.systemsMeta[meta.sysIdx];
      if (!sys?.playheadGroup) return;

      const wasPlaying = S.currentPlaySysIdx >= 0 || !!S.lastPlayTarget;
      S.lastPlayTarget = { i: barIdx, x };

      if (S.currentPlaySysIdx !== meta.sysIdx && S.currentPlaySysIdx >= 0) {
        S.systemsMeta[S.currentPlaySysIdx]?.playheadGroup?.setAttribute('display', 'none');
      }
      S.currentPlaySysIdx = meta.sysIdx;
      sys.playheadGroup.removeAttribute('display');

      const bandW = Math.max(16, Math.min(34, meta.colRight - meta.colLeft));
      sys.playheadBand.setAttribute('x', (meta.cx - bandW / 2).toFixed(1));
      sys.playheadBand.setAttribute('y', sys.playTop.toFixed(1));
      sys.playheadBand.setAttribute('width', bandW.toFixed(1));
      sys.playheadBand.setAttribute('height', (sys.playBot - sys.playTop).toFixed(1));

      sys.playheadLine.setAttribute('x1', meta.cx.toFixed(1));
      sys.playheadLine.setAttribute('x2', meta.cx.toFixed(1));
      sys.playheadLine.setAttribute('y1', sys.playTop.toFixed(1));
      sys.playheadLine.setAttribute('y2', sys.playBot.toFixed(1));

      if (!wasPlaying) emitFollowChange();

      // Smooth auto-scroll only when follow is active (never fight user's free scroll!)
      if (S.followMode === 'auto' && !S.followDetached && S.viewportEl && (force || S.lastScrollSysIdx !== meta.sysIdx)) {
        S.lastScrollSysIdx = meta.sysIdx;
        scrollToSystem(meta.sysIdx, !force, false);
      }
    }


    return {
      emitFollowChange,
      getFollowState,
      detachFollowOnUserScroll,
      scrollToSystem,
      findBeatMetaFor,
      scrollToBeat,
      recenter,
      setFollowMode,
      clientToSvgPoint,
      hitTestBeat,
      bindEvents,
      updateVelDrag,
      renderSelectionOverlay,
      updateCursor,
      clearPlayhead,
      followPlayback,
    };
  }

  E.createEngraverInteraction = createEngraverInteraction;
})(typeof window !== 'undefined' ? window : globalThis);
