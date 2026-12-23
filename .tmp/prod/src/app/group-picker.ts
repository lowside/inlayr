/**
 * The click-and-hold group picker (spec 0011).
 *
 * A Fusion-style Select Other: one press that becomes a still hold offers the groups
 * under the pointer, topmost first, so an overlapping group can be chosen by name
 * instead of dug out with repeated clicks. Deliberately not a modal — it sits at the
 * pointer, takes no focus from the canvas and leaves the model visible, because the
 * choice is about what you can see.
 */

import type { Group } from '../core/groups';
import { countText } from '../core/depth-form';
import { depthDisplay } from './depth-display';
import { getPreferences } from './preferences-store';
import { formatSummary, toDisplay, unitSuffix } from '../core/units';

export interface PickerRow {
  group: Group;
  /** Called on hover so the model can outline the candidate. */
  onHover(): void;
}

export interface GroupPicker {
  /**
   * Opens the list at a client point. `groups` is topmost first.
   *
   * `activeId` and `selectedIds` are the face's current ranks, so a row the user
   * already has chosen says so instead of looking like any other candidate: the
   * picker is about changing a choice, and it should name the choice it would
   * change. Exactly one id can be active (the group the handles and the Placement
   * fields edit); every other selected id is one rank below it and reads
   * "Selected", so a multi-selection never presents several rows as primary.
   */
  open(
    groups: Group[],
    anchor: { x: number; y: number },
    onPick: (id: string) => void,
    onHover: (id: string) => void,
    activeId?: string | null,
    selectedIds?: string[],
  ): void;
  close(): void;
  /** Ids currently offered, topmost first; empty when closed. */
  rows(): string[];
  /** True while the list is on screen. */
  isOpen(): boolean;
  /** Moves the highlighted row; used by the keyboard handler. */
  move(delta: number): void;
  /** Picks the highlighted row as if clicked. */
  commit(): void;
}

const ROW_HEIGHT = 26;

export function createGroupPicker(host: HTMLElement): GroupPicker {
  const list = document.createElement('div');
  list.className = 'group-picker';
  list.hidden = true;
  // `role="menu"` rather than `listbox`: the rows are commands ("make this group
  // active"), and a menu is the pattern where the widget itself may hold focus
  // while `aria-activedescendant` names the row inside it. A listbox whose element
  // never receives focus carries an inert activedescendant claim in some screen
  // readers, so the role has to match what the widget actually does.
  list.setAttribute('role', 'menu');
  list.setAttribute('aria-label', 'Groups under the pointer');
  // The picker keeps DOM focus so the activedescendant below is a real pointer to
  // the row the arrow keys are on, and so Escape/Enter keep working after a click
  // that moved focus elsewhere. Focus is returned to whatever had it on close.
  list.tabIndex = -1;
  host.appendChild(list);
  let restoreFocusTo: HTMLElement | null = null;

  let pick: ((id: string) => void) | null = null;
  let hover: ((id: string) => void) | null = null;
  let entries: Group[] = [];
  let highlighted = 0;

  const paint = (): void => {
    for (const [index, row] of [...list.children].entries()) {
      const element = row as HTMLElement;
      const current = index === highlighted;
      element.classList.toggle('highlight', current);
      // A menu's items are not selected; the arrow-key row is the "focused" one, so
      // it is named by aria-activedescendant on the focused menu itself. Which group
      // is already active is a different question, carried by `data-current` and the
      // badge in the row.
      if (current) list.setAttribute('aria-activedescendant', element.id);
    }
    if (!list.children.length) list.removeAttribute('aria-activedescendant');
  };

  const choose = (index: number): void => {
    const group = entries[index];
    if (!group || !pick) return;
    const callback = pick;
    close();
    callback(group.id);
  };

  const highlight = (index: number): void => {
    if (!entries.length) return;
    highlighted = ((index % entries.length) + entries.length) % entries.length;
    paint();
    hover?.(entries[highlighted]!.id);
  };

  function close(): void {
    list.hidden = true;
    list.removeAttribute('aria-activedescendant');
    list.replaceChildren();
    entries = [];
    pick = null;
    hover = null;
    // Hand focus back to whatever opened the picker, so closing a menu does not
    // dump the keyboard user on the body.
    const back = restoreFocusTo;
    restoreFocusTo = null;
    if (back && back.isConnected) back.focus();
  }

  // A click inside the list must not reach the canvas and start a drag or a face pick.
  list.addEventListener('pointerdown', (event) => event.stopPropagation());
  list.addEventListener('pointerup', (event) => event.stopPropagation());
  list.addEventListener('wheel', (event) => event.stopPropagation());

  return {
    open(groups, anchor, onPick, onHover, activeId = null, selectedIds = []) {
      close();
      if (!groups.length) return;
      restoreFocusTo = host.ownerDocument.activeElement as HTMLElement | null;
      entries = groups;
      pick = onPick;
      hover = onHover;
      highlighted = 0;
      const chosen = new Set(selectedIds);
      // Everything selected that is not the primary is one rank down, so it cannot
      // borrow the primary's word.
      const secondary = new Set([...chosen].filter((id) => id !== activeId));
      list.replaceChildren(...groups.map((group, index) => {
        // `tabindex="-1"`: the menu holds focus and names the row, so tabbing onto
        // each item would double up the keyboard path the arrow keys already own.
        const row = document.createElement('button');
        row.type = 'button';
        row.tabIndex = -1;
        row.className = 'row';
        row.id = `group-picker-row-${index}`;
        row.setAttribute('role', 'menuitem');
        // Saying which row is already chosen answers "what am I changing?" before
        // the choice is made. Only the primary group is "active"; the rest of a
        // multi-selection is "selected", the same words the cards and the model use.
        const isCurrent = group.id === activeId;
        const isSelected = secondary.has(group.id);
        row.dataset.current = String(isCurrent);
        row.dataset.selected = String(isSelected);
        const swatch = document.createElement('span');
        swatch.className = 'swatch';
        swatch.style.background = group.color;
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = group.name;
        const depth = document.createElement('span');
        depth.className = 'depth';
        const display = depthDisplay(group);
        const units = getPreferences().units;
        const formulation = display.form === 'printer-layers' && group.depth !== 0 ? ` (${countText(group.depth, display.height)} × ${toDisplay(display.height, units)})` : '';
        depth.textContent = `${formatSummary(group.depth, units)} ${unitSuffix(units)}${formulation} ${group.direction}`;
        row.append(swatch, name);
        if (isCurrent || isSelected) {
          const badge = document.createElement('span');
          badge.className = isCurrent ? 'currentBadge' : 'currentBadge selected';
          badge.textContent = isCurrent ? 'active' : 'selected';
          row.append(badge);
        }
        row.append(depth);
        row.addEventListener('pointerenter', () => highlight(index));
        row.addEventListener('click', (event) => { event.stopPropagation(); choose(index); });
        return row;
      }));
      list.hidden = false;
      // Keep the list inside the window: flip left/up when it would overflow. Read
      // the viewport off the list's own document rather than the bare `window`
      // global, so the picker works wherever its host document came from.
      const view = list.ownerDocument.defaultView;
      const innerWidth = view?.innerWidth ?? 0;
      const innerHeight = view?.innerHeight ?? 0;
      const width = 210, height = groups.length * ROW_HEIGHT + 8;
      // Without a view there is no viewport to overflow, so never flip.
      const left = innerWidth && anchor.x + width > innerWidth ? anchor.x - width : anchor.x;
      const top = innerHeight && anchor.y + height > innerHeight ? anchor.y - height : anchor.y;
      list.style.left = `${Math.max(4, left)}px`;
      list.style.top = `${Math.max(4, top)}px`;
      // Focus the menu itself, not a row: the arrow keys keep driving `highlighted`
      // through the window handler, and aria-activedescendant now points at a row
      // inside the focused element rather than at a node the AT cannot reach.
      list.focus({ preventScroll: true });
      paint();
      hover?.(entries[0]!.id);
    },
    close,
    rows: () => entries.map((group) => group.id),
    isOpen: () => !list.hidden,
    move(delta) { highlight(highlighted + delta); },
    commit() { choose(highlighted); },
  };
}
