import type { ModelNotice } from '../core/model-file';

/** Canvas feedback: an item's lifetime is independent of whether it fits in the list. */
/** `report` is an outcome too long to time out: it stays until dismissed or superseded. */
type Kind = 'error' | 'model' | 'drawing' | 'overlap' | 'outline' | DepthRisk | 'other' | 'slots' | 'export' | 'report' | 'progress' | 'transient' | 'stale';
const priority: Kind[] = ['error', 'model', 'drawing', 'wall', 'overlap', 'outline', 'trimming', 'floor', 'taper', 'shallow', 'other', 'slots', 'export', 'report', 'progress', 'transient', 'stale'];
/** Notices that are never folded away, and that the collapsed button names. */
const pinned: readonly Kind[] = ['model', 'drawing', 'overlap', 'outline'];
const isPinned = (kind: Kind) => pinned.includes(kind);
/** Notices the button names while they are out of view. Artwork that loses a part folds, but not without a word. */
const named: readonly Kind[] = [...pinned, 'trimming'];
/** Pinned notices that come from Generate, so an edit makes them old. Those about a file do not. */
const fromGenerate = (kind: Kind) => kind === 'overlap' || kind === 'outline';
/**
 * Live per-group risks: a cut-through (spec 0016), a thin floor (spec 0037), and on a
 * round wall artwork that reaches past it, a wall that may end early or a pocket that
 * comes out shallow (spec 0047).
 */
const depthRisks = ['wall', 'trimming', 'floor', 'taper', 'shallow'] as const;
type DepthRisk = typeof depthRisks[number];
/** A group has one notice of a kind at most. */
export interface WallNotice { group: string; kind: DepthRisk; text: string }
/** Success, progress, a standing report and the latest export. Never folded: they sit outside the risk list. */
const outcomes: ReadonlySet<Kind> = new Set(['export', 'report', 'progress', 'transient']);
const staleText = 'Artwork changed since the last generate — regenerate to export.';
/** Of the notices that were out of view, the one Show all goes to: the highest in `priority`, the first of equals. */
export function revealTarget<T extends { kind: Kind }>(unseen: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const notice of unseen) if (!best || priority.indexOf(notice.kind) < priority.indexOf(best.kind)) best = notice;
  return best;
}
/**
 * Where to scroll so that `top`–`bottom` is in a view `room` high: as little past `from`
 * as shows all of it, or its start where it is taller than the view.
 */
export function revealScroll(from: number, top: number, bottom: number, room: number) {
  return Math.min(top, Math.max(from, bottom - room));
}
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
  /** What the preferred corner holds, before the fallbacks below are tried. */
  const room = best.height;
  const collision = room < h;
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
  return { ...best, collision, room };
}

export function createStatusCentre(view: HTMLElement, actions: HTMLElement, more: HTMLElement, goToGroup: (id: string) => void) {
  const centre = document.createElement('section');
  centre.id = 'statusCentre';
  centre.setAttribute('aria-label', 'Feedback');
  centre.hidden = true;
  centre.innerHTML = `<div id="statusItems">
    <div id="statusList" tabindex="0" aria-label="Notices">
      <button id="statusToggle" type="button" aria-controls="statusRisks" aria-expanded="false" hidden></button>
      <div id="statusRisks" role="list"></div>
    </div>
    <div id="statusDone" role="list" aria-label="Results"></div>
  </div>`;
  const list = centre.querySelector<HTMLElement>('#statusList')!;
  const toggle = centre.querySelector<HTMLButtonElement>('#statusToggle')!;
  const risks = centre.querySelector<HTMLElement>('#statusRisks')!;
  const done = centre.querySelector<HTMLElement>('#statusDone')!;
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
  const phone = window.matchMedia('(max-width:599px)');

  const shows = (kind: Kind) => [...notices.values()].some((notice) => notice.kind === kind);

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
      // Overlap and a missing outline are Generate results like any other, with their own rank.
      element.className = fromGenerate(kind) ? `sc-item sc-other sc-${kind}` : `sc-item sc-${kind}`;
      element.setAttribute('role', 'listitem');
      const home = outcomes.has(kind) ? done : risks;
      const next = [...home.children].find(child => priority.indexOf((child as HTMLElement).dataset.kind as Kind) > priority.indexOf(kind));
      element.dataset.kind = kind;
      home.insertBefore(element, next ?? null);
      if (kind === 'export') {
        element.innerHTML = '<details class="sc-export-details"><summary>Latest export</summary><p class="sc-text"></p></details>';
      } else {
        element.innerHTML = '<p class="sc-text"></p>';
      }
      if (action) {
        const button = document.createElement('button');
        button.type = 'button';
        if (kind === 'error' || kind === 'report') {
          button.className = 'sc-dismiss';
          button.setAttribute('aria-label', kind === 'error' ? 'Dismiss error' : 'Dismiss message');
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
  let listHeight = 0, doneHeight = 0, toggleHeight = 0;
  let summary = '';
  /** The button text `toggleHeight` was measured for. */
  let measured = '';
  /** The list height the Generate warnings ask for, and the room they were last fitted to. */
  let wanted = 0, fitted = Infinity;
  const warned = () => shows('overlap') || shows('outline');
  /** Room for the list above the results, clear of the view cube and the artwork's handles. */
  function clearHeight() {
    const width = view.clientWidth, height = view.clientHeight;
    return placement(width, height, Math.min(320, width - 16), height, obstacles, bar, drawer).room - doneHeight;
  }
  function layout() {
    if (centre.hidden) return;
    const width = view.clientWidth, height = view.clientHeight;
    const w = Math.min(320, width - 16);
    const h = listHeight + doneHeight;
    let area = placement(width, height, w, h, obstacles, bar, drawer);
    // On a phone the model comes first: a tall stack waits behind its button. An error does not,
    // nor do the Generate warnings, which `render` has already cut to what fits.
    const crowded = phone.matches && listHeight > height * 0.25 && !shows('error') && !warned();
    // Only the risk list collapses; a success stays in view.
    const compact = !expanded && (area.collision || crowded) && risks.childElementCount > 0;
    // The collapsed button hides every risk, so it names an error and the ones that matter most itself.
    const label = compact ? checkLabel((['error', ...named] as const).filter(shows)) : summary;
    if (toggle.textContent !== label) toggle.textContent = label;
    toggle.hidden = !compact && !summary;
    risks.hidden = compact;
    if (compact) {
      // Three names wrap on a phone, so the button needs its real height, not one line's.
      if (measured !== label) {
        centre.style.width = `${w}px`;
        toggleHeight = toggle.offsetHeight;
        measured = label;
      }
      area = placement(width, height, w, toggleHeight + doneHeight, obstacles, bar, drawer);
    }
    list.style.maxHeight = compact ? '' : `${listHeight}px`;
    centre.style.right = `${width - area.right}px`;
    centre.style.bottom = `${height - area.bottom}px`;
    centre.style.width = `${area.width}px`;
    centre.style.maxHeight = `${area.height}px`;
  }

  /** Success and progress are not counted: with only those left, name the action alone. */
  function toggleLabel(action: string, detail = '') {
    return persistentCount ? `${persistentCount} notice${persistentCount === 1 ? '' : 's'}${detail} — ${action}` : action;
  }

  /** The button's text when it stands for these notices: it names them. */
  function checkLabel(kinds: readonly Kind[]) {
    const check = new Intl.ListFormat('en-GB').format(kinds);
    return `${check && `Check ${check} · `}${toggleLabel('Show all')}`;
  }

  /** How far down the list each shown notice ends. */
  function ends(items: readonly Element[]) {
    const top = list.getBoundingClientRect().top - list.scrollTop;
    return items.map(item => Math.ceil(item.getBoundingClientRect().bottom - top));
  }

  function render() {
    centre.hidden = !notices.size;
    if (centre.hidden) { expanded = false; persistentCount = 0; return; }
    // The folded list shows two notices. Pinned ones are never folded away, so they hold places;
    // an error or the next risk still gets one.
    const room = pinned.some(shows) ? 1 : 2;
    let count = 0, hidden = 0, shortened = false;
    const foldable: HTMLElement[] = [];
    for (const child of risks.children) {
      const item = child as HTMLElement;
      const kind = item.dataset.kind as Kind;
      item.style.removeProperty('--lines');
      const folds = kind !== 'stale' && !isPinned(kind);
      item.hidden = !expanded && folds && ++count > room;
      if (item.hidden) hidden++;
      else if (folds) foldable.push(item);
    }
    persistentCount = risks.childElementCount;
    const parts: string[] = [];
    let errors = 0, atRisk = 0;
    for (const { kind } of notices.values()) {
      if (kind === 'error') errors++;
      if (isPinned(kind) || kind === 'other' || kind === 'slots' || depthRisks.some((risk) => risk === kind)) atRisk++;
    }
    if (errors) parts.push(`${errors} error${errors === 1 ? '' : 's'}`);
    if (notices.has('stale')) parts.push('1 stale');
    if (atRisk) parts.push(`${atRisk} risk${atRisk === 1 ? '' : 's'}`);
    function summarise() {
      const all = hidden ? [...parts, `${hidden} hidden`] : parts;
      const unseen = named.filter(kind => [...notices.values()].some(notice => notice.kind === kind && notice.element.hidden));
      if (unseen.length) summary = checkLabel(unseen);
      else summary = expanded || hidden || shortened ? toggleLabel(expanded ? 'Show less' : 'Show all', `: ${all.join(' · ')}`) : '';
      toggle.hidden = !summary;
      toggle.textContent = summary;
    }
    summarise();
    toggle.setAttribute('aria-expanded', String(expanded));
    risks.hidden = false;
    measured = '';
    centre.style.width = centre.style.maxHeight = list.style.maxHeight = '';
    // Includes the 4 px between the two.
    // Rounded up: a fraction short here would be shaved off the last risk notice.
    doneHeight = done.childElementCount ? Math.ceil(done.getBoundingClientRect().height) + 4 : 0;
    // An error on a phone may not push the Generate warnings out, so they get some more height.
    const limit = view.clientHeight * (phone.matches && warned() && shows('error') ? 0.5 : 0.4);
    // The cap is the risk list's own: a success adds to it rather than squeezing a risk out.
    // A list over it folds one more notice before it scrolls, down to the first. Beside pinned
    // ones that folds too; an error never does. A phone shows other risks only where they leave
    // three quarters of the canvas clear.
    const kept = pinned.some(shows) && !shows('error') ? 0 : 1;
    const small = phone.matches && warned();
    const roomy = small ? view.clientHeight * 0.25 : Math.min(192, limit);
    /** Folds the last of the other notices until the list is no taller than `most`, given how many are left. */
    function foldOthers(most: (left: number) => number) {
      while (foldable.length > kept && list.scrollHeight > most(foldable.length)) {
        foldable.pop()!.hidden = true;
        hidden++;
        summarise();
      }
    }
    if (!expanded) foldOthers(left => small || left > 1 ? roomy : limit);
    fitted = clearHeight();
    wanted = Math.min(limit, list.scrollHeight);
    const space = Math.min(limit, fitted);
    if (!expanded && warned()) {
      foldOthers(() => space);
      fitWarnings(space);
    }
    /**
     * The overlap warning and the outline reason keep their words on screen. What else is left
     * gives way first: the stale notice, which the action bar repeats, then a drawing's and the
     * model's, which the sidebar repeats. Then the outline reason is shortened, then the overlap warning. Only where
     * one line of each is too much does the outline reason leave the overlap warning the space,
     * and only an error leaves neither any.
     */
    function fitWarnings(space: number) {
      fold('stale');
      fold('drawing');
      fold('model');
      shorten('outline');
      shorten('overlap');
      if (shows('overlap')) fold('outline');
      shorten('overlap');
      fold('overlap');

      function fold(kind: Kind) {
        if (list.scrollHeight <= space || !shows(kind)) return;
        for (const notice of notices.values()) {
          if (notice.kind !== kind || notice.element.hidden) continue;
          notice.element.hidden = true;
          hidden++;
        }
        summarise();
      }
      function shorten(kind: Kind) {
        const item = notices.get(kind)?.element;
        if (!item || item.hidden) return;
        item.style.removeProperty('--lines');
        if (list.scrollHeight <= space) return;
        const text = item.querySelector('.sc-text')!;
        const line = parseFloat(getComputedStyle(text).lineHeight);
        const height = text.getBoundingClientRect().height;
        if (height < line * 1.5) return;
        shortened = true;
        summarise();
        // One pixel spare, because the list's own height is rounded.
        const lines = Math.floor((height - (list.scrollHeight - space) - 1) / line);
        item.style.setProperty('--lines', String(Math.max(1, lines)));
      }
    }
    /** Sets the list's height and returns how many shown notices lie wholly below it. */
    function fit() {
      const shown = [...risks.children].filter(item => !(item as HTMLElement).hidden);
      listHeight = list.scrollHeight;
      // Pinned notices may take the cap higher, and it ends on a whole notice rather than mid-line.
      const cap = Math.min(limit, Math.max(192, ...ends(shown.filter(item => isPinned((item as HTMLElement).dataset.kind as Kind)))));
      if (listHeight <= cap) return 0;
      const all = ends(shown);
      // An open list scrolls, so there it takes the whole cap.
      listHeight = (!expanded && all.filter(end => end <= cap).at(-1)) || cap;
      return all.slice(0, -1).filter(end => end >= listHeight).length;
    }
    const below = fit();
    if (!expanded && below) {
      // The button may be new here and take a line, so everything is fitted again beside it.
      hidden += below;
      summarise();
      hidden -= below;
      wanted = Math.max(wanted, Math.min(limit, list.scrollHeight));
      if (warned()) fitWarnings(space);
      hidden += fit();
      summarise();
    }
    layout();
  }

  function expand(next: boolean) {
    // Show all brings the highest-priority notice that was out of view into it, which only the closed list can tell.
    // It starts from what was cut short, if anything was, so that stays in view where both fit.
    const edge = list.getBoundingClientRect().bottom;
    const unseen = next ? [...notices.values()].filter(({ element }) => element.parentElement === risks
      && (risks.hidden || element.hidden || element.getBoundingClientRect().top >= edge)) : [];
    const cut = next && !risks.hidden && [...risks.children].find(item => (item as HTMLElement).style.getPropertyValue('--lines'));
    expanded = next;
    render();
    if (toggle.hidden) list.focus();
    else toggle.focus();
    const start = risks.getBoundingClientRect().top;
    let scroll = cut ? cut.getBoundingClientRect().top - start : 0;
    const target = revealTarget(unseen)?.element.getBoundingClientRect();
    if (target) {
      // The button stays over the top of the list, and the results sit below it, outside.
      const button = start - list.getBoundingClientRect().top + list.scrollTop;
      scroll = revealScroll(scroll, target.top - start, target.bottom - start, list.clientHeight - button);
    }
    list.scrollTop = scroll;
  }
  toggle.onclick = () => expand(!expanded);
  centre.addEventListener('keydown', event => {
    if (event.key === 'Escape' && expanded) {
      event.stopPropagation();
      expand(false);
    }
    if (event.key.startsWith('Arrow')) event.stopPropagation();
  });
  done.addEventListener('toggle', render, true);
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
    /** Show, replace or (with `null`) drop the standing report. */
    setReport(text: string | null) {
      if (text === null) {
        if (remove('report')) render();
        return;
      }
      stopTimer();
      remove('transient');
      put('report', 'report', text, () => {
        remove('report');
        render();
        if (!centre.hidden) (toggle.hidden ? list : toggle).focus();
        else view.querySelector<HTMLElement>('canvas')?.focus();
      });
      render();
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
    /** `full` lifts the two-line cap, for a message that ends in a warning. */
    setTransient(message: string, preview?: 'draft' | 'exact', full = false) {
      if (busy.size) return;
      stopTimer();
      const el = put('transient', 'transient', message);
      if (preview) el.dataset.preview = preview;
      else delete el.dataset.preview;
      el.toggleAttribute('data-full', full);
      remaining = lifetime;
      render();
      // From when it is on screen: drawing a detailed preview can hold that up for longer than it lasts.
      requestAnimationFrame(() => setTimeout(updateTimer));
    },
    setStale() {
      stopTimer();
      remove('transient');
      put('stale', 'stale', staleText);
      for (const [key, notice] of notices) {
        if (notice.kind === 'other' || fromGenerate(notice.kind)) put(key, notice.kind, `Previous generate: ${notice.text}`);
      }
      render();
    },
    /** `outline` says why a band Generate was asked for is missing; empty when none is. */
    setGenerated(found: Map<string, string>, outline: string) {
      remove('stale');
      remove('overlap');
      remove('outline');
      for (const [key, notice] of notices) if (notice.kind === 'other' && !found.has(key)) remove(key);
      for (const [key, text] of found) put(key, 'other', text);
      if (outline) put('outline', 'outline', outline);
      render();
    },
    /** Follows `setGenerated` once the check ends; empty when no artwork bodies share material. */
    setOverlap(text: string) {
      if (!text) return;
      put('overlap', 'overlap', text);
      render();
    },
    setWalls(warnings: readonly WallNotice[]) {
      let changed = false;
      // A group that changes kind gets a new element, so it sorts by its new rank.
      const keyOf = ({ kind, group }: WallNotice) => `${kind}:${group}`;
      const wanted = new Set(warnings.map(keyOf));
      for (const [key, { kind }] of notices) {
        if (depthRisks.some((risk) => risk === kind) && !wanted.has(key)) changed = remove(key);
      }
      for (const warning of warnings) {
        const key = keyOf(warning);
        if (notices.get(key)?.text === warning.text) continue;
        put(key, warning.kind, warning.text, () => goToGroup(warning.group));
        changed = true;
      }
      if (changed) render();
    },
    /** The wall being measured, with a way to stop (spec 0047); null once it is not. */
    setMeasuring(text: string | null, cancel?: () => void) {
      if (text !== null) put('measuring', 'progress', text, cancel, 'Cancel');
      else if (!remove('measuring')) return;
      render();
    },
    /** What to check about the model (spec 0048). They stay until `clearAll` ends the job. */
    setModelNotices(found: readonly ModelNotice[], goToFace: (face: NonNullable<ModelNotice['face']>) => void) {
      for (const [i, { text, face }] of found.entries()) {
        put(`model:${i}`, 'model', text, face && (() => goToFace(face)), face && `Go to ${face.label}`);
      }
      if (found.length) render();
    },
    /** Saved drawings an older reading got wrong (spec 0048), each until it is corrected or gone. */
    setDrawingNotices(found: readonly { drawing: string; text: string; correct: () => void }[]) {
      const keys = new Set(found.map(({ drawing }) => `drawing:${drawing}`));
      let changed = false;
      for (const [key, { kind }] of notices) if (kind === 'drawing' && !keys.has(key)) changed = remove(key);
      for (const { drawing, text, correct } of found) {
        const key = `drawing:${drawing}`;
        if (notices.get(key)?.text === text) continue;
        put(key, 'drawing', text, correct, 'Correct drawing');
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
      // The warnings are cut to the room there is, so they are measured again when it changes.
      const space = !centre.hidden && !expanded && warned() ? clearHeight() : fitted;
      if (space !== fitted && Math.min(space, fitted) < wanted) render();
      else layout();
    },
    clearAll() {
      stopTimer();
      for (const control of busy.keys()) control.removeAttribute('aria-busy');
      busy.clear();
      notices.clear();
      announcements = [];
      polite.textContent = alert.textContent = '';
      risks.replaceChildren();
      done.replaceChildren();
      render();
    },
  };
}
