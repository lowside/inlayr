/**
 * The Add text block (spec 0006): the font library, size and spacing, font
 * loading and Add text.
 *
 * Extracted from `main.ts`. Like the slot editor, it takes everything it needs
 * through `TextPanelContext` rather than reaching into module state.
 */

import bundledFontUrl from '../assets/fonts/AtkinsonHyperlegible-Bold.ttf?url';
import { kernelReady } from '../core/geometry';
import { BUNDLED_FONT_ID, fontIdOf, loadFont } from '../core/text';
import type { TextAlign, TextFont } from '../core/text';
import { convertStep, formatField, formatSummary, toMillimetres, unitSuffix } from '../core/units';
import type { Preferences } from '../core/preferences';
import { addText, snapshot } from '../core/workspace';
import type { FaceWork, Workspace } from '../core/workspace';
import { getPreferences } from './preferences-store';

export interface TextPanelContext {
  /** Read at the point of use: undo and loading replace the workspace. */
  workspace: () => Workspace;
  face: () => FaceWork | null;
  /** A number field's value, or null when it holds nothing usable. */
  numberField: (id: string) => number | null;
  /** Records `before` as the undo step for text that has already been added. */
  record: (before: Workspace) => void;
  /** Redraws what lists the face's groups. */
  refresh: () => void;
  queuePreview: () => void;
  progress: (control: HTMLElement, message: string) => () => void;
  success: (operation: string, message: string) => void;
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
  const fonts = new Map<string, TextFont>();

  // Held in millimetres: the fields show a rounded conversion.
  let textSizeMm = 8;
  let textSpacingMm = 0;
  for (const input of [sizeInput, spacingInput]) {
    input.addEventListener('input', () => {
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
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const font = loadFont(bytes, await fontIdOf(bytes), true);
      fonts.set(font.id, font);
      renderFontOptions(font.id);
      finish();
      context.success('font', `Loaded font ${font.name} from ${file.name}. It is embedded in saved projects that use it.`);
    } catch (err) {
      context.statusError('font', `${file.name}: ${String(err)}`);
    } finally {
      finish();
    }
  });

  addButton.onclick = async () => {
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
        text: find<HTMLTextAreaElement>(panel, 'textValue').value,
        fontId: font.id,
        size,
        spacing: spacingInput.value === '' ? 0 : textSpacingMm,
        align: find<HTMLSelectElement>(panel, 'textAlign').value as TextAlign,
      });
      // Recorded only once the text rendered, so a rejected one leaves no undo step.
      context.record(before);
      context.refresh();
      await kernelReady;
      context.queuePreview();
      const units = getPreferences().units;
      const small = size < SMALL_TEXT_MM ? ` Text under ${units === 'metric' ? SMALL_TEXT_MM : formatSummary(SMALL_TEXT_MM, units)} ${unitSuffix(units)} tall may not print cleanly.` : '';
      const lost = dropped.length ? ` Left out: ${dropped.join('; ')}.` : '';
      context.success('text', `Added "${group.name}" to ${face.label}: ${group.objects.length} glyphs, ${units === 'metric' ? size : formatField(size, units)} ${unitSuffix(units)} cap height.${small}${lost}`);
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
