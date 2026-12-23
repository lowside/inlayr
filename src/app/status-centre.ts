/**
 * Five-state feedback for the bottom-right canvas corner (spec 0041 B–C, Increment 1).
 *
 * States and their lifetimes:
 *   progress   – set by setProgress(); cleared by clearProgress() on operation end.
 *   transient  – set by setTransient(); auto-dismissed after 6 s unless hovered/focused.
 *   error      – set by setError(); dismissed by user, successful retry, or clearError().
 *   stale      – toggled by setStale(true/false); persists through edits and failed generate.
 *   risk       – keyed Map; each key set/cleared independently by setRisk/clearRisk.
 *
 * Overflow (0041 B):
 *   Collapsed shows ≤ 2 highest-severity non-stale items plus stale (always sticky at end).
 *   Toggle appears when any item is hidden or the list is expanded.
 *   Expanded shows all items; same 40% height cap; internal scroll.
 *   Escape while expanded collapses and returns focus to the toggle.
 *   Height cap: min(192 px, 40% canvas height).
 *
 * Severity order (top to bottom inside the scroll list):
 *   error > wall-risk > other-risk > latest-export > progress/transient > stale (always last).
 *
 * Legacy sync: keeps hidden #status and #warnings elements updated so existing
 * e2e tests that read those elements continue to pass without modification.
 */

export type RiskKind = 'wall' | 'other';

export interface WallRiskOpts {
  kind: 'wall';
  groupId: string;
  onGoToGroup: () => void;
}

export interface OtherRiskOpts {
  kind?: 'other';
}

export type RiskOpts = WallRiskOpts | OtherRiskOpts;

interface RiskEntry {
  text: string;
  kind: RiskKind;
  groupId?: string;
  onGoToGroup?: () => void;
}

/** What the caller passes to createStatusCentre(). */
export interface StatusCentreConfig {
  /** The <main id="view"> element the centre is appended to. */
  view: HTMLElement;
  /** Called when Go to group is activated: reveals sidebar if collapsed. */
  revealSidebar(): void;
  /** Scrolls the group card and focuses its depth input. */
  focusGroupDepth(groupId: string): void;
  /** Hidden #status element kept in sync for legacy e2e tests. */
  legacyStatus?: HTMLElement | null;
  /** Hidden #warnings element kept in sync for legacy e2e tests. */
  legacyWarnings?: HTMLUListElement | null;
}

/** The five-state feedback controller for the status centre. */
export interface StatusCentre {
  // ── five state setters ──────────────────────────────────────────────────
  setProgress(message: string): void;
  clearProgress(): void;
  /**
   * Shows a transient success/info message; auto-dismissed after 6 s unless
   * hovered or focused. `preview` mirrors the C3 data-preview attribute.
   */
  setTransient(message: string, options?: { preview?: 'draft' | 'exact' }): void;
  setError(message: string): void;
  clearError(): void;
  /** Pass true to show/update the stale notice; false to clear it. */
  setStale(show: boolean, message?: string): void;
  setRisk(id: string, text: string, opts?: RiskOpts): void;
  clearRisk(id: string): void;
  clearAllRisks(): void;
  setLatestExport(text: string): void;
  clearLatestExport(): void;
  /** Job change clears everything. */
  clearAll(): void;
}

// Max non-stale items shown in collapsed view.
const COLLAPSE_SHOW = 2;
const TRANSIENT_MS  = 6000;

export function createStatusCentre(cfg: StatusCentreConfig): StatusCentre {
  // ── private state ────────────────────────────────────────────────────────
  let _progress: string | null  = null;
  let _transient: { message: string; preview?: 'draft' | 'exact' } | null = null;
  let _transientTimer: number | undefined;
  let _transientRemain = TRANSIENT_MS;
  let _transientAt = 0;
  let _transientPaused = false;
  let _error: string | null = null;
  let _staleMsg: string | null = null;
  let _latestExport: string | null = null;
  const _risks = new Map<string, RiskEntry>();
  let _expanded = false;

  // ── build DOM ────────────────────────────────────────────────────────────
  const centre = document.createElement('div');
  centre.id = 'statusCentre';
  centre.className = 'status-centre';
  centre.setAttribute('aria-label', 'Feedback');

  const toggle = document.createElement('button');
  toggle.id = 'statusToggle';
  toggle.className = 'status-toggle';
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'statusList');
  toggle.hidden = true;

  const list = document.createElement('div');
  list.id = 'statusList';
  list.className = 'status-list';
  list.setAttribute('role', 'list');

  centre.append(toggle, list);
  cfg.view.appendChild(centre);

  // ── toggle keyboard / click ───────────────────────────────────────────────
  toggle.addEventListener('click', () => {
    _expanded = !_expanded;
    render();
    toggle.focus();
  });

  centre.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && _expanded) {
      e.stopPropagation();
      _expanded = false;
      render();
      toggle.focus();
    }
  });

  // Pause auto-dismiss while the centre is hovered or contains focus.
  centre.addEventListener('mouseenter', pauseTransient);
  centre.addEventListener('focusin',    pauseTransient);
  centre.addEventListener('mouseleave', resumeTransient);
  centre.addEventListener('focusout',   resumeTransient);

  // ── transient timer ──────────────────────────────────────────────────────
  function startTransientTimer() {
    clearTimeout(_transientTimer);
    _transientAt = Date.now();
    _transientTimer = window.setTimeout(() => {
      _transientTimer = undefined;
      _transient = null;
      render();
    }, _transientRemain);
  }

  function pauseTransient() {
    if (_transientTimer === undefined || _transientPaused) return;
    _transientPaused = true;
    _transientRemain = Math.max(0, _transientRemain - (Date.now() - _transientAt));
    clearTimeout(_transientTimer);
    _transientTimer = undefined;
  }

  function resumeTransient() {
    if (!_transientPaused || _transient === null) return;
    _transientPaused = false;
    if (_transientRemain > 0) startTransientTimer();
  }

  // ── render ───────────────────────────────────────────────────────────────
  function render() {
    // Build ordered item descriptors. Severity order:
    //   error > wall-risk > other-risk > export > progress/transient > stale (last).
    type Action = { label: string; onClick: () => void };
    type ItemDesc = { kind: string; id?: string; text: string; action?: Action };

    const items: ItemDesc[] = [];
    if (_error !== null) items.push({ kind: 'error', text: _error });

    for (const [id, r] of _risks) {
      if (r.kind === 'wall') {
        items.push({ kind: 'wall', id, text: r.text,
          action: r.onGoToGroup ? { label: 'Go to group', onClick: r.onGoToGroup } : undefined });
      }
    }
    for (const [id, r] of _risks) {
      if (r.kind !== 'wall') items.push({ kind: r.kind, id, text: r.text });
    }

    if (_latestExport !== null) items.push({ kind: 'export', text: _latestExport });

    if (_progress !== null) {
      items.push({ kind: 'progress', text: _progress });
    } else if (_transient !== null) {
      items.push({ kind: 'transient', text: _transient.message, id: _transient.preview });
    }

    const staleDesc: ItemDesc | null = _staleMsg !== null ? { kind: 'stale', text: _staleMsg } : null;

    // Determine overflow: how many non-stale items are hidden in collapsed mode.
    const hidden = !_expanded && items.length > COLLAPSE_SHOW ? items.length - COLLAPSE_SHOW : 0;
    const showToggle = hidden > 0 || _expanded;

    if (showToggle) {
      toggle.hidden = false;
      const errCount  = _error !== null ? 1 : 0;
      const riskCount = _risks.size;
      const staleCount = _staleMsg !== null ? 1 : 0;
      const totalNotices = items.length + staleCount;
      const parts: string[] = [];
      if (errCount)   parts.push(`${errCount} error`);
      if (staleCount) parts.push(`${staleCount} stale`);
      if (riskCount)  parts.push(`${riskCount} risk${riskCount > 1 ? 's' : ''}`);
      const hiddenSuffix = hidden ? ` · ${hidden} hidden` : '';
      const action = _expanded ? 'Show less' : 'Show all';
      toggle.textContent = parts.length
        ? `${totalNotices} notice${totalNotices > 1 ? 's' : ''}: ${parts.join(' · ')}${hiddenSuffix} — ${action}`
        : action;
      toggle.setAttribute('aria-expanded', String(_expanded));
    } else {
      toggle.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    }

    // Rebuild the item list DOM.
    list.replaceChildren();
    let shown = 0;
    for (const desc of items) {
      if (!_expanded && shown >= COLLAPSE_SHOW) break;
      shown++;
      list.appendChild(buildItem(desc));
    }
    if (staleDesc) list.appendChild(buildItem(staleDesc));

    centre.hidden = items.length === 0 && staleDesc === null;
    syncLegacy();
  }

  function buildItem(desc: { kind: string; id?: string; text: string; action?: { label: string; onClick: () => void } }): HTMLElement {
    const el = document.createElement('div');
    el.className = `sc-item sc-${desc.kind}`;
    el.setAttribute('role', 'listitem');

    // Latest export wraps in a <details> disclosure.
    if (desc.kind === 'export') {
      const details = document.createElement('details');
      details.className = 'sc-export-details';
      const summary = document.createElement('summary');
      summary.textContent = 'Latest export';
      const content = document.createElement('p');
      content.className = 'sc-text';
      content.textContent = desc.text;
      details.append(summary, content);
      el.appendChild(details);
      return el;
    }

    const textEl = document.createElement('p');
    textEl.className = 'sc-text';
    textEl.textContent = desc.text;
    el.appendChild(textEl);

    if (desc.kind === 'error') {
      el.setAttribute('role', 'alert');
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'sc-dismiss';
      dismiss.setAttribute('aria-label', 'Dismiss error');
      dismiss.textContent = '✕';
      dismiss.addEventListener('click', () => { _error = null; render(); syncLegacy(); });
      el.appendChild(dismiss);
    }

    if (desc.action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sc-action';
      btn.textContent = desc.action.label;
      btn.addEventListener('click', desc.action.onClick);
      el.appendChild(btn);
    }

    if (desc.kind === 'transient' && desc.id) el.dataset.preview = desc.id;

    return el;
  }

  // ── legacy sync for e2e backward-compat ──────────────────────────────────
  function syncLegacy() {
    const statusEl = cfg.legacyStatus;
    if (statusEl) {
      // Priority for the single legacy line: progress > error > transient > stale > empty.
      // setStale(true) clears _transient so the stale message shows immediately after an
      // artwork-invalidating edit; a subsequent setTransient (e.g. SVG-load completion)
      // then wins again, as it did in the original single-line status approach.
      if (_progress !== null) {
        statusEl.textContent = _progress;
        statusEl.dataset.tone = 'ok';
        delete statusEl.dataset.preview;
      } else if (_error !== null) {
        statusEl.textContent = _error;
        statusEl.dataset.tone = 'error';
        delete statusEl.dataset.preview;
      } else if (_transient !== null) {
        statusEl.textContent = _transient.message;
        statusEl.dataset.tone = 'ok';
        if (_transient.preview) statusEl.dataset.preview = _transient.preview;
        else delete statusEl.dataset.preview;
      } else if (_staleMsg !== null) {
        statusEl.textContent = _staleMsg;
        statusEl.dataset.tone = 'info';
        delete statusEl.dataset.preview;
      } else {
        statusEl.textContent = '';
        statusEl.dataset.tone = 'ok';
        delete statusEl.dataset.preview;
      }
    }

    const warningsEl = cfg.legacyWarnings;
    if (warningsEl) {
      if (_risks.size === 0) {
        warningsEl.hidden = true;
        warningsEl.replaceChildren();
      } else {
        warningsEl.hidden = false;
        warningsEl.replaceChildren();
        for (const r of _risks.values()) {
          const li = document.createElement('li');
          li.textContent = `⚠ ${r.text}`;
          warningsEl.appendChild(li);
        }
      }
    }
  }

  // ── public API ────────────────────────────────────────────────────────────
  return {
    setProgress(message) {
      _progress = message;
      _transient = null;
      clearTimeout(_transientTimer);
      _transientTimer = undefined;
      render();
    },

    clearProgress() {
      _progress = null;
      render();
    },

    setTransient(message, options) {
      clearTimeout(_transientTimer);
      _transientTimer = undefined;
      _transient = { message, preview: options?.preview };
      _transientRemain = TRANSIENT_MS;
      _transientPaused = false;
      render();
      startTransientTimer();
    },

    setError(message) {
      _error = message;
      render();
    },

    clearError() {
      _error = null;
      render();
    },

    setStale(show, message) {
      _staleMsg = show ? (message ?? 'Artwork changed since the last generate — regenerate to export.') : null;
      if (show) {
        // Clear any previous success transient so the next setTransient call (from
        // the artwork-load path) wins in the legacy sync element.
        clearTimeout(_transientTimer);
        _transientTimer = undefined;
        _transient = null;
      }
      render();
    },

    setRisk(id, text, opts) {
      const kind: RiskKind = opts && 'kind' in opts && opts.kind === 'wall' ? 'wall' : 'other';
      const entry: RiskEntry = { text, kind };
      if (kind === 'wall' && opts && 'groupId' in opts) {
        const wallOpts = opts as WallRiskOpts;
        entry.groupId = wallOpts.groupId;
        entry.onGoToGroup = () => {
          cfg.revealSidebar();
          cfg.focusGroupDepth(wallOpts.groupId);
        };
      }
      _risks.set(id, entry);
      render();
    },

    clearRisk(id) {
      _risks.delete(id);
      render();
    },

    clearAllRisks() {
      _risks.clear();
      render();
    },

    setLatestExport(text) {
      _latestExport = text;
      render();
    },

    clearLatestExport() {
      _latestExport = null;
      render();
    },

    clearAll() {
      _progress = null;
      _transient = null;
      clearTimeout(_transientTimer);
      _transientTimer = undefined;
      _error = null;
      _staleMsg = null;
      _latestExport = null;
      _risks.clear();
      _expanded = false;
      render();
    },
  };
}
