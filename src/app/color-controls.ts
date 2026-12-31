import { artworkAt, nearestColorName } from '../core/groups';
import type { Group } from '../core/groups';
import { applyColor, colorTargets, extendOutlines, MODEL_BODY, paletteOf, replaceColor, SLOTS_FULL, slotWarnings } from '../core/group-colors';
import type { ColorTarget, Palette } from '../core/group-colors';
import { activeFace } from '../core/workspace';
import type { FaceWork, Workspace } from '../core/workspace';

type Choose = (color: string) => void;
type OpenPalette = (button: HTMLButtonElement, choose: Choose) => void;

interface ColorContext {
  workspace(): Workspace;
  clusters(face: FaceWork): Group[][];
  checkpoint(): void;
  seal(): void;
  refresh(): void;
  showPlacement(): void;
  pointAt(x: number, y: number): { u: number; v: number } | null;
  status(message: string): void;
  statusError(operation: string, message: string): void;
  clearError(operation: string): void;
}

/** Keep the native swatch mounted throughout a drag; discrete picks have no drag key. */
export function bindSwatch(
  input: HTMLInputElement, choose: ((color: string, continuous: boolean) => void) | null,
  controls?: Pick<ColorControls, 'open' | 'seal' | 'close'>,
): () => void {
  const label = input.parentElement!;
  const field = document.createElement('div');
  field.className = 'colorField';
  label.replaceWith(field);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'colorName';
  button.setAttribute('aria-expanded', 'false');
  field.append(label, button);
  const sync = () => {
    button.textContent = nearestColorName(input.value);
    button.title = `Palette · ${input.value}`;
    button.setAttribute('aria-label', `Palette: ${button.textContent}, ${input.value}`);
  };
  const pick = (color: string) => {
    input.value = color;
    sync();
    choose?.(input.value, false);
  };
  button.onclick = () => controls?.open(button, pick);
  input.onclick = () => {
    if (button.getAttribute('aria-expanded') !== 'true') controls?.open(button, pick);
  };
  input.oninput = input.onchange = (event) => {
    controls?.close();
    sync();
    choose?.(input.value, true);
    if (event.type === 'change') controls?.seal();
  };
  sync();
  return sync;
}

export function colorChip(color: string, detail: string, choose: Choose): HTMLButtonElement {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'colorChip';
  chip.dataset.color = color;
  chip.style.backgroundColor = color;
  chip.title = `${nearestColorName(color)} · ${color} · ${detail}`;
  chip.setAttribute('aria-label', chip.title);
  chip.onclick = () => choose(color);
  return chip;
}

export interface ColorControls {
  open: OpenPalette;
  close(): void;
  seal(): void;
  cancel(): boolean;
}

/** One palette shared by the toolbar and all cards; derive its contents only on open. */
export function createColorControls(toolbar: HTMLElement, view: HTMLElement, context: ColorContext): ColorControls {
  const palette = document.createElement('div');
  palette.className = 'colorPalette';
  palette.addEventListener('click', (event) => event.stopPropagation());
  let opener: HTMLButtonElement | null = null;
  const overlay = document.createElement('div');
  overlay.className = 'artworkPick';
  overlay.innerHTML = '<button type="button">Click artwork to pick its colour · Cancel (Esc)</button>';
  const close = () => {
    opener?.setAttribute('aria-expanded', 'false');
    opener = null;
    palette.remove();
    palette.replaceChildren();
    overlay.remove();
    overlay.onclick = null;
  };
  overlay.querySelector('button')!.onclick = (event) => { event.stopPropagation(); close(); };
  const cancel = () => {
    if (!opener) return false;
    opener.focus();
    close();
    return true;
  };
  document.addEventListener('click', (event) => {
    const target = event.target as Node;
    if (opener && !overlay.contains(target) && !palette.contains(target) && !opener.parentElement?.contains(target)) close();
  }, true);

  const open: OpenPalette = (button, choose) => {
    const toggleOff = opener === button;
    close();
    if (toggleOff) return;
    const workspace = context.workspace();
    const face = activeFace(workspace);
    if (!face) return;
    let colors: Palette;
    try { colors = paletteOf(workspace, workspace.slots[workspace.sourceSlot - 1].color); }
    catch (error) { context.statusError('palette', `Palette: ${String(error)}`); return; }
    context.clearError('palette');
    opener = button;
    button.setAttribute('aria-expanded', 'true');
    palette.innerHTML = `<div class="usedColors">In use</div><div class="unusedColors">Artwork</div>
      <button type="button" class="pickArtwork">Pick from artwork</button>`;
    button.parentElement!.parentElement!.append(palette);
    const pick = (color: string) => { close(); choose(color); };
    const used = palette.querySelector<HTMLElement>('.usedColors')!;
    const unused = palette.querySelector<HTMLElement>('.unusedColors')!;
    for (const [hex, names] of colors.used) {
      const pair = document.createElement('span');
      pair.append(colorChip(hex, names.join(', '), pick));
      const count = names.filter((name) => name !== MODEL_BODY).length;
      if (count) {
        const menu = document.createElement('button');
        menu.type = 'button';
        menu.className = 'replaceMenu';
        menu.textContent = '…';
        menu.title = `Replace everywhere… ${hex}`;
        menu.setAttribute('aria-label', menu.title);
        menu.onclick = () => {
          palette.querySelector('form')?.remove();
          const form = document.createElement('form');
          form.innerHTML = `<label>Replace ${hex} with <input type="color" value="${hex}"></label>
            <button type="submit">Replace everywhere…</button><button type="button">Cancel</button>
            <p class="hint">All faces, including hidden groups. Model colour stays unchanged. To use fewer filaments, merge slots in Settings.</p>`;
          const input = form.querySelector('input')!;
          form.querySelector<HTMLButtonElement>('button[type=button]')!.onclick = () => { form.remove(); menu.focus(); };
          form.onsubmit = (event) => {
            event.preventDefault();
            close();
            const { touched, changed, full } = replaceColor(workspace, hex, input.value, context.checkpoint);
            if (full) context.status(SLOTS_FULL);
            if (!changed) return;
            const clusters = workspace.faces.flatMap((entry) => entry.groups.some((group) => touched.has(group)) ? context.clusters(entry) : []);
            context.refresh();
            context.status([`Replaced ${hex} with ${input.value} on ${count} ${count === 1 ? 'body' : 'bodies'}.`, ...slotWarnings(touched, clusters, workspace.slots)].join(' '));
          };
          palette.append(form);
          input.focus();
        };
        pair.append(menu);
      }
      used.append(pair);
    }
    if (!colors.artwork.size) unused.remove();
    for (const color of colors.artwork) unused.append(colorChip(color, 'Unused artwork colour', pick));
    palette.querySelector<HTMLButtonElement>('.pickArtwork')!.onclick = () => {
      context.showPlacement();
      view.after(overlay);
      overlay.onclick = (event) => {
        const at = context.pointAt(event.clientX, event.clientY);
        const object = at && artworkAt(face.groups, face.shared, at.u, at.v);
        if (object) pick(object.color);
      };
      overlay.querySelector('button')!.focus();
    };
    if ('EyeDropper' in window) {
      const EyeDropper = window.EyeDropper as new () => { open(): Promise<{ sRGBHex: string }> };
      const screen = document.createElement('button');
      screen.type = 'button';
      screen.className = 'pickScreen';
      screen.textContent = 'Pick from screen';
      screen.title = 'Approximate: lighting changes screen pixels. Pick from artwork for the exact colour.';
      screen.onclick = async () => {
        try {
          const sample = await new EyeDropper().open();
          context.clearError('screen');
          if (opener === button && screen.isConnected) pick(sample.sRGBHex);
        } catch (error) {
          if (!(error instanceof DOMException && error.name === 'AbortError')) context.statusError('screen', `Screen picker: ${String(error)}`);
        }
      };
      palette.append(screen);
    }
  };

  toolbar.innerHTML = `<label>Colour <input type="color" id="bulkColor"></label>
    <select id="bulkTarget" aria-label="Colour target"></select><button id="applyColor" type="button">Apply</button>`;
  const swatch = toolbar.querySelector('input')!;
  const target = toolbar.querySelector('select')!;
  for (const [value, label] of Object.entries(colorTargets)) target.add(new Option(label, value));
  const controls = { open, close, seal: context.seal };
  bindSwatch(swatch, null, controls);
  toolbar.querySelector<HTMLButtonElement>('#applyColor')!.onclick = () => {
    const face = activeFace(context.workspace());
    if (!face) return;
    const kind = target.value as ColorTarget;
    const clusters = context.clusters(face);
    const selected = face.groups.filter((group) => face.selectedGroupIds.includes(group.id));
    const names = (groups: Group[]) => groups.map((group) => group.name).join(', ');
    const groups = kind === 'outline' ? extendOutlines(selected, clusters, (members, others) =>
      window.confirm(`Apply to ${names(others)} as well? They are one shape with ${names(members)}. Cancel applies only to the selection.`)) : selected;
    const { applied, skipped, changed, full } = applyColor(context.workspace(), groups, kind, swatch.value, context.checkpoint);
    if (full) { context.status(SLOTS_FULL); return; }
    if (changed) context.refresh();
    const messages = applied.length ? [`Applied to ${names(applied)}.`] : [];
    for (const group of skipped) messages.push(`${group.name} has no ${colorTargets[kind].toLowerCase()}.`);
    context.status([...messages, ...slotWarnings(new Set(applied), clusters, context.workspace().slots)].join(' '));
  };
  return { ...controls, cancel };
}
