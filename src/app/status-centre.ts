/** Canvas feedback: an item's lifetime is independent of whether it fits in the list. */
type Kind = 'error' | 'wall' | 'overlap' | 'floor' | 'other' | 'slots' | 'export' | 'progress' | 'transient' | 'stale';
const priority: Kind[] = ['error', 'wall', 'overlap', 'floor', 'other', 'slots', 'export', 'progress', 'transient', 'stale'];
/** A live per-group depth risk: a cut-through (spec 0016) or a thin floor (spec 0037). */
export interface WallNotice { kind: 'wall' | 'floor'; text: string }
const staleText = 'Artwork changed since the last generate — regenerate to export.';
const lifetime = 6000;

interface Notice {
  kind: Kind;
  text: string;
  element: HTMLElement;
}

/** Canvas-local, in CSS pixels. Also used for any controls over the bottom edge. */
export interface Obstacle { left: number; right: number; top: number; bottom: number }

/** Find a clear bottom edge, preferring full-sized right, then left, then a shorter scroller. */
function placement(width: number, height: number, w: number, h: number, obstacles: readonly Obstacle[], bar: Obstacle | null, drawer: Obstacle | null) {
  const bottom = height - 8;
  const right = width - 8;
  let best = { right, bottom, width: 0, height: 0 };
  function consider(x: number, y: number) {
    const left = Math.max(0, bar && y > bar.top ? bar.right : 0, drawer && y > drawer.top ? drawer.right : 0);
    const available = Math.min(w, x - left - 8);
    if (available < Math.min(130, w) || y < height * 0.5) return;
    let space = Math.min(h, y - 8);
    for (const box of obstacles) {
      if (box.left < x && box.right > x - available && box.top < y) space = Math.min(space, y - box.bottom);
    }
    if (space > 0 && available * space > best.width * best.height) best = { right: x, bottom: y, width: available, height: space };
  }
  consider(right, bottom);
  // A collapsed sidebar leaves its actions on the canvas. Stack above them
  // when the full list won't fit beside them, keeping the drawer lane clear.
  if (bar && best.width < w) consider(right, bar.top - 8);
  const collision = best.height < h;
  if (collision) {
    consider(8 + w, bottom);
    for (const box of obstacles) {
      if (best.width === w && best.height === h) break;
      if (box.left > 8 && box.left < right) consider(box.left, bottom);
      if (box.right > 8 && box.right + w < right) consider(box.right + w, bottom);
      if (box.top < bottom && box.top > bottom - h) {
        consider(right, box.top);
        consider(8 + w, box.top);
      }
    }
  }
  return { ...best, collision };
}

export function createStatusCentre(view: HTMLElement, actions: HTMLElement, more: HTMLElement, goToGroup: (id: string) => void) {
  const centre = document.createElement('section');
  centre.id = 'statusCentre';
  centre.setAttribute('aria-label', 'Feedback');
  centre.hidden = true;
  centre.innerHTML = `<div id="statusList" tabindex="0" aria-label="Notices">
    <button id="statusToggle" type="button" aria-controls="statusItems" aria-expanded="false" hidden></button>
    <div id="statusItems" role="list"></div>
  </div>`;
  const list = centre.querySelector<HTMLElement>('#statusList')!;
  const toggle = centre.querySelector<HTMLButtonElement>('#statusToggle')!;
  const items = centre.querySelector<HTMLElement>('#statusItems')!;
  // Only deltas are live. Expanding, scrolling or moving an existing notice never speaks it again.
  const polite = document.createElement('div');
  const alert = document.createElement('div');
  polite.className = alert.className = 'sc-announcement';
  polite.setAttribute('role', 'status');
  alert.setAttribute('role', 'alert');
  view.append(centre, polite, alert);
  const notices = new Map<string, Notice>();
  let expanded = false;
  let obstacles: readonly Obstacle[] = [];
  let bar: Obstacle | null = null;
  let drawer: Obstacle | null = null;
  let timer: number | undefined;
  let remaining = lifetime;
  let started = 0;
  let announcements: string[] = [];
  /** Count of non-transient, non-progress notices; updated by render(), used by layout(). */
  let persistentCount = 0;

  function announce(text: string) {
    if (!announcements.length) queueMicrotask(() => {
      polite.textContent = announcements.join(' ');
      announcements = [];
    });
    announcements.push(text);
  }

  function remove(key: string) {
    const notice = notices.get(key);
    if (!notice) return false;
    notice.element.remove();
    notices.delete(key);
    return true;
  }

  function put(key: string, kind: Kind, text: string, action?: () => void, actionLabel = 'Go to group') {
    const existing = notices.get(key);
    if (existing?.text === text) return existing.element;
    const element = existing?.element ?? document.createElement('div');
    if (!existing) {
      // Overlap is a Generate result like any other, with its own rank.
      element.className = kind === 'overlap' ? 'sc-item sc-other sc-overlap' : `sc-item sc-${kind}`;
      element.setAttribute('role', 'listitem');
      const next = [...items.children].find(child => priority.indexOf((child as HTMLElement).dataset.kind as Kind) > priority.indexOf(kind));
      element.dataset.kind = kind;
      items.insertBefore(element, next ?? null);
      if (kind === 'export') {
        element.innerHTML = '<details class="sc-export-details"><summary>Latest export</summary><p class="sc-text"></p></details>';
      } else {
        element.innerHTML = '<p class="sc-text"></p>';
      }
      if (action) {
        const button = document.createElement('button');
        button.type = 'button';
        if (kind === 'error') {
          button.className = 'sc-dismiss';
          button.setAttribute('aria-label', 'Dismiss error');
          button.textContent = '✕';
        } else {
          button.className = 'sc-action';
          button.textContent = actionLabel;
        }
        button.onclick = action;
        element.append(button);
      }
    }
    notices.set(key, { kind, text, element });
    element.querySelector('.sc-text')!.textContent = text;
    if (kind === 'error') alert.replaceChildren(text);
    else if (kind !== 'export') announce(text);
    return element;
  }

  // Measure the normal stack only when its contents change. Camera-only updates reuse it.
  let naturalHeight = 0;
  let summary = '';
  function layout() {
    if (centre.hidden) return;
    const width = view.clientWidth, height = view.clientHeight;
    const w = Math.min(320, width - 16);
    const h = Math.min(192, height * 0.4, naturalHeight);
    let area = placement(width, height, w, h, obstacles, bar, drawer);
    const compact = !expanded && area.collision;
    if (compact) area = placement(width, height, w, 28, obstacles, bar, drawer);
    // The collapsed button hides every notice, so it names the overlap itself.
    const label = compact ? `${notices.has('overlap') ? 'Check overlap · ' : ''}${toggleLabel('Show all')}` : summary;
    if (toggle.textContent !== label) toggle.textContent = label;
    toggle.hidden = !compact && !summary;
    items.hidden = compact;
    centre.style.right = `${width - area.right}px`;
    centre.style.bottom = `${height - area.bottom}px`;
    centre.style.width = `${area.width}px`;
    centre.style.maxHeight = `${area.height}px`;
  }

  /** Only short-lived messages may be left, and they are not counted: name the action alone. */
  function toggleLabel(action: string, detail = '') {
    return persistentCount ? `${persistentCount} notice${persistentCount === 1 ? '' : 's'}${detail} — ${action}` : action;
  }

  function render() {
    centre.hidden = !notices.size;
    if (centre.hidden) { expanded = false; persistentCount = 0; return; }
    // The folded list shows two notices. Overlap is never the one folded away, so it holds a place.
    const room = notices.has('overlap') ? 1 : 2;
    let count = 0, hasHiddenDom = false, persistentHidden = 0;
    persistentCount = 0;
    for (const child of items.children) {
      const item = child as HTMLElement;
      const kind = item.dataset.kind as Kind;
      const isStale = kind === 'stale';
      const isShortLived = kind === 'transient' || kind === 'progress';
      const hide = !isStale && !expanded && kind !== 'overlap' && ++count > room;
      item.hidden = hide;
      if (hide) hasHiddenDom = true;
      if (!isShortLived) {
        persistentCount++;
        if (!isStale && hide) persistentHidden++;
      }
    }
    const hidden = expanded ? 0 : persistentHidden;
    // "Show all" appears when any DOM item is hidden (including short-lived ones),
    // but only persistent notices are named in the parts list and the total.
    const anyHidden = !expanded && hasHiddenDom;
    const parts: string[] = [];
    let errors = 0, risks = 0;
    for (const { kind } of notices.values()) {
      if (kind === 'error') errors++;
      if (kind === 'wall' || kind === 'overlap' || kind === 'floor' || kind === 'other' || kind === 'slots') risks++;
    }
    if (errors) parts.push(`${errors} error${errors === 1 ? '' : 's'}`);
    if (notices.has('stale')) parts.push('1 stale');
    if (risks) parts.push(`${risks} risk${risks === 1 ? '' : 's'}`);
    if (notices.has('export')) parts.push('1 export');
    if (hidden) parts.push(`${hidden} hidden`);
    summary = expanded || anyHidden ? toggleLabel(expanded ? 'Show less' : 'Show all', `: ${parts.join(' · ')}`) : '';
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.hidden = !summary;
    toggle.textContent = summary;
    items.hidden = false;
    centre.style.width = centre.style.maxHeight = '';
    naturalHeight = list.scrollHeight;
    layout();
  }

  function expand(next: boolean) {
    expanded = next;
    render();
    list.scrollTop = 0;
    if (toggle.hidden) list.focus();
    else toggle.focus();
  }
  toggle.onclick = () => expand(!expanded);
  centre.addEventListener('keydown', event => {
    if (event.key === 'Escape' && expanded) {
      event.stopPropagation();
      expand(false);
    }
    if (event.key.startsWith('Arrow')) event.stopPropagation();
  });
  items.addEventListener('toggle', render, true);
  // Only collapsed desktop actions overlap the canvas. Measure on layout
  // changes, not on every camera frame.
  const resize = new ResizeObserver(() => {
    const canvas = view.getBoundingClientRect();
    const row = actions.getBoundingClientRect();
    bar = row.right > canvas.left && row.bottom > canvas.top ? row : null;
    drawer = bar && !more.hidden ? more.getBoundingClientRect() : null;
    render();
  });
  resize.observe(view);
  resize.observe(actions);
  resize.observe(more);

  function stopTimer() {
    clearTimeout(timer);
    timer = undefined;
  }
  function updateTimer() {
    if (!notices.has('transient')) return;
    if (centre.matches(':hover, :focus-within')) {
      if (timer !== undefined) remaining -= performance.now() - started;
      stopTimer();
    } else if (timer === undefined) {
      started = performance.now();
      timer = window.setTimeout(() => {
        timer = undefined;
        remove('transient');
        render();
      }, remaining);
    }
  }
  for (const event of ['mouseenter', 'mouseleave', 'focusin', 'focusout']) centre.addEventListener(event, () => queueMicrotask(updateTimer));

  // Completion of an older operation cannot remove another operation's progress.
  const busy = new Map<HTMLElement, { message: string }>();
  function progress(control: HTMLElement, message: string) {
    const operation = { message };
    busy.delete(control);
    busy.set(control, operation);
    control.setAttribute('aria-busy', 'true');
    stopTimer();
    remove('transient');
    put('progress', 'progress', message);
    render();
    return () => {
      if (busy.get(control) !== operation) return;
      busy.delete(control);
      control.removeAttribute('aria-busy');
      const previous = [...busy.values()].at(-1);
      if (previous) put('progress', 'progress', previous.message);
      else remove('progress');
      render();
    };
  }

  function clearError(operation: string) {
    if (remove(`error:${operation}`)) render();
  }

  return {
    progress, clearError,
    clearTransient() {
      stopTimer();
      if (remove('transient')) render();
    },
    setError(operation: string, message: string) {
      put(`error:${operation}`, 'error', message, () => {
        clearError(operation);
        if (!centre.hidden) (toggle.hidden ? list : toggle).focus();
        else view.querySelector<HTMLElement>('canvas')?.focus();
      });
      list.scrollTop = 0;
      render();
    },
    setTransient(message: string, preview?: 'draft' | 'exact') {
      if (busy.size) return;
      stopTimer();
      const el = put('transient', 'transient', message);
      if (preview) el.dataset.preview = preview;
      else delete el.dataset.preview;
      remaining = lifetime;
      render();
      updateTimer();
    },
    setStale() {
      stopTimer();
      remove('transient');
      put('stale', 'stale', staleText);
      for (const [key, notice] of notices) {
        if (notice.kind === 'other' || notice.kind === 'overlap') put(key, notice.kind, `Previous generate: ${notice.text}`);
      }
      render();
    },
    /** `overlap` is empty when no artwork bodies share material. */
    setGenerated(risks: Map<string, string>, overlap: string) {
      remove('stale');
      for (const [key, notice] of notices) if (notice.kind === 'other' && !risks.has(key)) remove(key);
      for (const [key, text] of risks) put(key, 'other', text);
      if (overlap) put('overlap', 'overlap', overlap);
      else remove('overlap');
      render();
    },
    setWalls(warnings: Map<string, WallNotice>) {
      let changed = false;
      for (const [key, notice] of notices) {
        if (notice.kind !== 'wall' && notice.kind !== 'floor') continue;
        // A group that changes kind gets a new element, so it sorts by its new rank.
        if (warnings.get(key.slice(notice.kind.length + 1))?.kind !== notice.kind) changed = remove(key);
      }
      for (const [id, { kind, text }] of warnings) {
        const key = `${kind}:${id}`;
        if (notices.get(key)?.text === text) continue;
        put(key, kind, text, () => goToGroup(id));
        changed = true;
      }
      if (changed) render();
    },
    /** Update or clear the live slot-count risk. It ranks below every risk to the geometry. */
    setSlots(text: string | null, openSlots: () => void) {
      const changed = text !== null ? (put('slots', 'slots', text, openSlots, 'Open filament slots'), true) : remove('slots');
      if (changed) render();
    },
    setLatestExport(text: string) {
      put('export', 'export', text);
      render();
    },
    setObstacles(next: readonly Obstacle[]) {
      obstacles = next;
      layout();
    },
    clearAll() {
      stopTimer();
      for (const control of busy.keys()) control.removeAttribute('aria-busy');
      busy.clear();
      notices.clear();
      announcements = [];
      polite.textContent = alert.textContent = '';
      items.replaceChildren();
      render();
    },
  };
}
