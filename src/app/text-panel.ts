/**
 * The Add text block (spec 0006): the font library, size and spacing, font
 * loading and Add text. The same form edits a placed text (spec 0049).
 *
 * Extracted from `main.ts`. Like the slot editor, it takes everything it needs
 * through `TextPanelContext` rather than reaching into module state.
 */

import bundledFontUrl from '../assets/fonts/AtkinsonHyperlegible-Bold.ttf?url';
import { kernelReady } from '../core/geometry';
import { effectivePlacement } from '../core/groups';
import type { Group } from '../core/groups';
import type { Artwork } from '../core/svg-artwork';
import { BUNDLED_FONT_ID, fontIdOf, loadFont } from '../core/text';
import type { TextAlign, TextFont, TextParams } from '../core/text';
import { convertStep, formatField, formatSummary, toMillimetres, unitSuffix } from '../core/units';
import type { Preferences } from '../core/preferences';
import { addText, editText, snapshot, textOfGroup } from '../core/workspace';
import type { FaceWork, Workspace } from '../core/workspace';
import { getPreferences } from './preferences-store';

export interface TextPanelContext {
  /** Read at the point of use: undo and loading replace the workspace. */
  workspace: () => Workspace;
  face: () => FaceWork | null;
  /** A number field's value, or null when it holds nothing usable. */
  numberField: (id: string) => number | null;
  /** Records `before` as the undo step for text that has already been added or saved. */
  record: (before: Workspace) => void;
  /** True when a group's letters reach past its face. */
  runsOffFace: (face: FaceWork, group: Group) => boolean;
  /** Redraws what lists the face's groups. */
  refresh: () => void;
  queuePreview: () => void;
  progress: (control: HTMLElement, message: string) => () => void;
  success: (operation: string, message: string, full?: boolean) => void;
  statusError: (operation: string, message: string) => void;
}

export interface TextPanel {
  /** Fonts by id: the bundled one, plus any file loaded this session or embedded in an opened project. */
  fonts: ReadonlyMap<string, TextFont>;
  /** Resolves once the bundled font is in the library. */
  ready: Promise<TextFont>;
  /** Adds an opened project's fonts to the library and the picker. */
  addFonts(added: ReadonlyMap<string, TextFont>): void;
  /** Loaded files, which a saved project has to carry with it. */
  embeddedFonts(): { id: string; name: string; bytes: Uint8Array }[];
  /** Artwork belongs to a face, so the controls do nothing without one. */
  setEnabled(enabled: boolean): void;
  /** Shows size and spacing in the preferred unit; `changed` converts what is typed. */
  syncUnits(units: Preferences['units'], changed: boolean): void;
  /** Opens the form on the text a group of the active face holds. */
  edit(groupId: string): void;
  /** Leaves edit mode when the edited text is no longer there; refreshes the size on the face. */
  sync(): void;
}

interface Editing {
  face: FaceWork;
  groupId: string;
  /** The text's letters: their identity survives rescaling, not undo or a save. */
  objects: Artwork[];
  params: TextParams;
  /** An untouched field keeps the stored value exactly. */
  sizeTouched: boolean;
  spacingTouched: boolean;
  /** Puts back what the Add form held before editing. */
  restore: () => void;
}

/** Cap heights under this are unlikely to print as legible inlays at nozzle-sized strokes. */
const SMALL_TEXT_MM = 3;

const find = <T extends Element = HTMLElement>(panel: HTMLElement, id: string) => panel.querySelector<T>(`#${id}`)!;

/** Binds the block and starts loading the bundled font; call once. */
export function wireTextPanel(panel: HTMLDetailsElement, context: TextPanelContext): TextPanel {
  const select = find<HTMLSelectElement>(panel, 'textFont');
  const sizeInput = find<HTMLInputElement>(panel, 'textSize');
  const spacingInput = find<HTMLInputElement>(panel, 'textSpacing');
  const addButton = find<HTMLButtonElement>(panel, 'addText');
  const cancelButton = find<HTMLButtonElement>(panel, 'cancelText');
  const textInput = find<HTMLTextAreaElement>(panel, 'textValue');
  const alignSelect = find<HTMLSelectElement>(panel, 'textAlign');
  const note = find(panel, 'textNote');
  const fonts = new Map<string, TextFont>();
  let editing: Editing | null = null;

  // Held in millimetres: the fields show a rounded conversion.
  let textSizeMm = 8;
  let textSpacingMm = 0;
  for (const input of [sizeInput, spacingInput]) {
    input.addEventListener('input', () => {
      if (editing && input === sizeInput) editing.sizeTouched = true;
      else if (editing) editing.spacingTouched = true;
      const value = context.numberField(input.id);
      if (value === null) return;
      if (input === sizeInput) textSizeMm = toMillimetres(value, getPreferences().units);
      else textSpacingMm = toMillimetres(value, getPreferences().units);
    });
  }

  /** Rebuilds the font picker from the library, keeping or switching the selection. */
  function renderFontOptions(selected = select.value): void {
    select.replaceChildren(...[...fonts.values()].map((font) => {
      const option = document.createElement('option');
      option.value = font.id;
      option.textContent = font.bytes ? `${font.name} (loaded)` : font.name;
      return option;
    }));
    if (fonts.has(selected)) select.value = selected;
  }

  const ready: Promise<TextFont> = fetch(bundledFontUrl)
    .then((response) => response.arrayBuffer())
    .then((buffer) => {
      const font = loadFont(new Uint8Array(buffer), BUNDLED_FONT_ID, false);
      fonts.set(font.id, font);
      renderFontOptions(font.id);
      return font;
    });
  ready.catch((err) => context.statusError('bundledFont', `Bundled font failed to load: ${String(err)}`));

  find<HTMLInputElement>(panel, 'fontFile').addEventListener('change', async (event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    const finish = context.progress(input, 'Loading font…');
    const session = editing;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const font = loadFont(bytes, await fontIdOf(bytes), true);
      fonts.set(font.id, font);
      // A font that arrives after the form moved to another text only joins the list.
      renderFontOptions(editing === session ? font.id : select.value);
      finish();
      context.success('font', `Loaded font ${font.name} from ${file.name}. It is embedded in saved projects that use it.`);
    } catch (err) {
      context.statusError('font', `${file.name}: ${String(err)}`);
    } finally {
      finish();
    }
  });

  /** The group's scale on the face, per axis, without the mirror sign. */
  function faceScale(face: FaceWork, group: Group): { x: number; y: number } {
    const { scaleX, scaleY } = effectivePlacement(group.placement, face.shared);
    return { x: Math.abs(scaleX), y: Math.abs(scaleY) };
  }

  /** Fills the untouched size fields with what the text measures on the face now. */
  function showOnFace(session: Editing, group: Group): void {
    const scale = faceScale(session.face, group);
    const units = getPreferences().units;
    if (!session.sizeTouched) {
      textSizeMm = session.params.size * scale.y;
      sizeInput.value = formatField(textSizeMm, units);
    }
    if (!session.spacingTouched) {
      textSpacingMm = session.params.spacing * scale.x;
      spacingInput.value = formatField(textSpacingMm, units);
    }
    const stretched = Math.abs(scale.x / scale.y - 1) > 1e-3;
    note.hidden = !stretched;
    note.textContent = stretched ? `Stretched on the face: letters are ${Math.round((100 * scale.x) / scale.y)}% as wide as normal for this height. Saving keeps the stretch.` : '';
  }

  function showMode(edit: boolean): void {
    find(panel, 'textTitle').textContent = edit ? 'Edit text' : 'Add text';
    addButton.textContent = edit ? 'Save text' : 'Add text';
    cancelButton.hidden = !edit;
  }

  /** Remembers the Add form, so editing leaves it as it was. */
  function rememberForm(): () => void {
    const values = [textInput.value, select.value, alignSelect.value] as const;
    const typed = [sizeInput.value, spacingInput.value] as const;
    const held = [textSizeMm, textSpacingMm] as const;
    const then = getPreferences().units;
    const open = panel.open;
    return () => {
      [textInput.value, select.value, alignSelect.value] = values;
      [textSizeMm, textSpacingMm] = held;
      const units = getPreferences().units;
      // As typed, unless the units changed meanwhile.
      [sizeInput.value, spacingInput.value] = typed.map((value, index) =>
        value === '' || units === then ? value : formatField(held[index], units));
      panel.open = open;
    };
  }

  function close(): void {
    const session = editing;
    if (!session) return;
    editing = null;
    session.restore();
    note.hidden = true;
    showMode(false);
  }

  /** Back to the card the edit started from, wherever the list rebuilt it. */
  const focusCard = (groupId: string) =>
    panel.ownerDocument.querySelector<HTMLElement>(`#groups fieldset[data-id="${CSS.escape(groupId)}"] .editTextButton`)?.focus();

  function cancel(): void {
    const groupId = editing?.groupId;
    close();
    if (groupId) focusCard(groupId);
  }
  cancelButton.onclick = cancel;
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !editing || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });

  /** What was added or saved, for the status line. */
  function describe(lead: string, group: Group, size: number, dropped: string[]): string {
    const units = getPreferences().units;
    const small = size < SMALL_TEXT_MM ? ` Text under ${units === 'metric' ? SMALL_TEXT_MM : formatSummary(SMALL_TEXT_MM, units)} ${unitSuffix(units)} tall may not print cleanly.` : '';
    const lost = dropped.length ? ` Left out: ${dropped.join('; ')}.` : '';
    return `${lead}: ${group.objects.length} glyphs, ${units === 'metric' ? Number(size.toFixed(2)) : formatField(size, units)} ${unitSuffix(units)} cap height.${small}${lost}`;
  }

  async function save(session: Editing): Promise<void> {
    const { face } = session;
    const group = face.groups.find((entry) => entry.id === session.groupId);
    if (face !== context.face() || !group) return close();
    try {
      const scale = faceScale(face, group);
      const params: TextParams = {
        text: textInput.value,
        fontId: select.value,
        size: !session.sizeTouched ? session.params.size : sizeInput.value === '' ? NaN : textSizeMm / scale.y,
        spacing: !session.spacingTouched ? session.params.spacing : spacingInput.value === '' ? 0 : textSpacingMm / scale.x,
        align: alignSelect.value as TextAlign,
      };
      if ((Object.keys(params) as (keyof TextParams)[]).every((key) => params[key] === session.params[key])) return cancel();
      const before = snapshot(context.workspace());
      const saved = editText(face, group.id, (id) => fonts.get(id), params);
      context.record(before);
      close();
      context.refresh();
      focusCard(group.id);
      await kernelReady;
      context.queuePreview();
      const off = context.runsOffFace(face, saved.group)
        ? ` The text no longer fits ${face.label}: it reaches past the edge or into a hole. Move, shrink or shorten it.`
        : '';
      context.success('text', `${describe(`Saved "${saved.group.name}" on ${face.label}`, saved.group, params.size * scale.y, saved.dropped)}${off}`, true);
    } catch (err) {
      context.statusError('text', String(err));
    }
  }

  addButton.onclick = async () => {
    if (editing) return save(editing);
    const face = context.face();
    if (!face) return;
    try {
      await ready;
      if (face !== context.face()) return;
      const font = fonts.get(select.value);
      if (!font) throw new Error('Choose a font first.');
      const size = sizeInput.value === '' ? NaN : textSizeMm;
      const before = snapshot(context.workspace());
      const { group, dropped } = addText(face, font, {
        text: textInput.value,
        fontId: font.id,
        size,
        spacing: spacingInput.value === '' ? 0 : textSpacingMm,
        align: alignSelect.value as TextAlign,
      });
      // Recorded only once the text rendered, so a rejected one leaves no undo step.
      context.record(before);
      context.refresh();
      await kernelReady;
      context.queuePreview();
      context.success('text', describe(`Added "${group.name}" to ${face.label}`, group, size, dropped), true);
      // One text per placement is the common case: fold the block so the next task
      // is visible without scrolling past the same form twice.
      panel.open = false;
    } catch (err) {
      context.statusError('text', String(err));
    }
  };

  return {
    fonts,
    ready,
    addFonts(added) {
      for (const [id, font] of added) fonts.set(id, font);
      renderFontOptions();
    },
    embeddedFonts: () => [...fonts.values()].flatMap((font) => (font.bytes ? [{ id: font.id, name: font.name, bytes: font.bytes }] : [])),
    setEnabled(enabled) {
      for (const id of ['textValue', 'textFont', 'textSize', 'textSpacing', 'textAlign', 'addText']) find<HTMLInputElement>(panel, id).disabled = !enabled;
    },
    edit(groupId) {
      const face = context.face();
      const group = face?.groups.find((entry) => entry.id === groupId);
      const text = face && group && textOfGroup(face, group);
      if (!face || !group || !text || typeof text === 'string') return;
      if (!fonts.has(text.params.fontId)) {
        context.statusError('text', 'The font this text was set in is not loaded, so it cannot be edited. Load that font file and try again.');
        return;
      }
      // Moving from one edit to another keeps the Add form's own values.
      const restore = editing?.restore ?? rememberForm();
      const session: Editing = { face, groupId, objects: text.objects, params: text.params, sizeTouched: false, spacingTouched: false, restore };
      editing = session;
      textInput.value = text.params.text;
      select.value = text.params.fontId;
      alignSelect.value = text.params.align;
      showOnFace(session, group);
      showMode(true);
      panel.open = true;
      // The words come first: on a short sidebar the bottom of the form can wait.
      panel.scrollIntoView({ block: 'start' });
      textInput.focus({ preventScroll: true });
    },
    sync() {
      if (!editing) return;
      const face = context.face();
      const group = face === editing.face ? face.groups.find((entry) => entry.id === editing!.groupId) : undefined;
      const text = group && textOfGroup(editing.face, group);
      if (!text || typeof text === 'string' || text.objects !== editing.objects) close();
      else showOnFace(editing, group!);
    },
    syncUnits(units, changed) {
      if (changed) {
        if (sizeInput.value !== '') sizeInput.value = formatField(textSizeMm, units);
        if (spacingInput.value !== '') spacingInput.value = formatField(textSpacingMm, units);
      }
      find(panel, 'textSizeLabel').textContent = `Size (${unitSuffix(units)})`;
      find(panel, 'textSpacingLabel').textContent = `Spacing (${unitSuffix(units)})`;
      sizeInput.step = String(convertStep(0.5, units));
      spacingInput.step = String(convertStep(0.1, units));
      sizeInput.min = String(convertStep(0.1, units));
    },
  };
}
