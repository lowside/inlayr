// Build-time constants injected by Vite define (see vite.config.ts).
declare const __APP_VERSION__: string;
declare const __GIT_SHA__: string;
declare const __BUILD_DATE__: string;
/** When true, a "Source" link to the repo appears in the More drawer (AGPL §13, spec 0019). */
declare const SHOW_SOURCE_LINK: boolean;

import { checkFeatures, readBrowserEnv } from './feature-detect';
import { parseStl, type StlOptions } from '../core/stl';
import { read3mf, mergeMeshes } from '../core/threemf';
import type { LeftOutPart } from '../core/threemf';
import { selectFace } from '../core/faces';
import { edgeCounts, groupRisk, kernelModuleReady, kernelReady, manifoldKernel, outlineClusters, outlineErases, planOutlines, previewArtwork, solidFromMesh, wallFootprint } from '../core/geometry';
import type { Artwork, StrokeMode } from '../core/svg-artwork';
import { PROJECT_VERSION, parse as parseProject, serialize as serializeProject, sha256 } from '../core/project';
import { fileStem, safeStem } from '../core/file-name';
import { BUNDLED_FONT_ID, fontIdOf, loadFont } from '../core/text';
import type { TextAlign, TextFont } from '../core/text';
import bundledFontUrl from '../assets/fonts/AtkinsonHyperlegible-Bold.ttf?url';
import lockupRaw from '../assets/images/logo-lockup.svg?raw';
import appIconUrl from '../assets/images/app-icon.svg?url';
import type { Band, ExportGroup, Group, Outline, OutlineEdges, Placement } from '../core/groups';
import {
  bandShapeId, bandsOf, contoursBounds, createGroup, defaultOutline, defaultPlacement, deleteGroup, effectivePlacement,
  toLayerUnits, directionOf, exportsGroup, fitScaleInBox, flattenGroups, groupsAt, groupsByColor, hasOutline, inDrawingOrder, localBounds,
  mergeGroups, placeContour, placedBounds, relativePlacement, stackDepth,
} from '../core/groups';
import { createGroupPicker } from './group-picker';
import { createColorControls } from './color-controls';
import { History } from '../core/history';
import {
  activeFace, addArtwork, addFace, addText, captureLayout, faceAt, faceTarget, generateBodies, importArtwork, pasteLayout,
  prepareArtworkCopy, regroupObjects, removeArtwork, removeFace, resetGroupPlacement, restoreWorkspace, snapshot,
} from '../core/workspace';
import type { CopiedLayout, FaceWork, Generated, Workspace } from '../core/workspace';
import { sourceBodies } from '../core/mesh';
import { assignSlots, MAX_SLOTS, paintColor, sourcePalette, printSlot, removeSlot, visitPaints } from '../core/filaments';
import type { MeshData } from '../core/mesh';
import type { Manifold as Solid, Vec2 } from 'manifold-3d';
import * as THREE from 'three';
import { Viewport } from './viewport';
import { depthStatus, focusGroupDepth, nameGroup, renderGroupRows, transformSummary, wallWarning } from './group-rows';
import type { GroupRowContext } from './group-rows';
import { download, overlapWarning, wireExportButtons } from './export';
import { hasUnsavedChanges } from './dirty-state';
import { createAutosave, findOffer, jobKey, openRecovery, recoveryExists } from './recovery';
import type { Autosave, Draft, DraftSource, DraftStore } from './recovery';
import { getPreferences, onPreferencesChange, setPreference } from './preferences-store';
import { createDepthEntry } from './depth-entry';
import { depthDisplay, layerText, setDepthForm, setGroupDepth } from './depth-display';
import { sameDepth, snapToLayers, type DepthForm } from '../core/depth-form';
import { convertStep, formatField, formatSummary, toMillimetres, unitSuffix } from '../core/units';
import { artworkDimensions, centerGroups, centerPlacement, fitAndCenter, fitGroups, groupsBox, heightToScale, sizeGroups, widthToScale } from '../core/dimensions';
import { createPlacementSizeControl } from './placement-size';
import type { PlacementSizeControl, PlacementSizeState } from './placement-size';
import { DEFAULT_SOURCE_COLOR } from '../core/preferences';
import { colorsNear } from '../core/color';
import type { TransformHandles } from './viewport';
import { createStatusCentre } from './status-centre';
import { importError, leftOutSentence, notesPointer, plural, renderImportNotes } from './import-notes';
import './style.css';

/**
 * Renders the full-page runtime-problem panel shared by the startup feature
 * check, WebGL context loss and WASM init failure.
 *
 * No inline event handlers or style attributes: the page CSP has neither
 * `unsafe-inline` nor `unsafe-hashes`, so both would be blocked.
 */
function renderSupportPanel(title: string, detail: string, diagnostics: string): void {
  document.body.innerHTML = `
<div id="support-panel" role="alert">
  <svg class="sp-mark" width="56" height="56" viewBox="0 0 120 120" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="120" rx="40" fill="#18191C"/><polygon points="60,18 102,96 18,96" fill="#B8F200" opacity=".15"/><text x="60" y="88" text-anchor="middle" font-size="56" fill="#B8F200">⚠</text></svg>
  <h1>${title}</h1>
  <p class="sp-detail">${detail}</p>
  <details class="sp-details"><summary>Diagnostics</summary>
    <pre id="supportDiagnostics">${diagnostics}</pre>
    <button type="button" id="supportCopy" class="sp-secondary">Copy diagnostics</button>
  </details>
  <button type="button" id="supportRetry" class="sp-primary">Retry</button>
</div>`;
  getById('supportCopy').addEventListener('click', () => {
    void navigator.clipboard?.writeText(getById('supportDiagnostics').textContent ?? '');
  });
  getById('supportRetry').addEventListener('click', () => location.reload());
}

/** Minimal id lookup for the pre-app panels, which render before `get` exists. */
function getById(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node;
}

/* ---- browser support panel (Commit 4) ---- */
(function checkBrowserSupport() {
  const env = readBrowserEnv();
  const result = checkFeatures(env);
  if (result.ok) return;
  renderSupportPanel(
    'Your browser cannot run inlayr',
    `inlayr needs <strong>${result.missing.join(', ')}</strong>. Open it in a current version of Chrome, Edge, Firefox, or Safari on a desktop computer.`,
    [
      `WebAssembly: ${env.hasWasm}`,
      `WebGL2: ${env.hasWebGL2}`,
      `Fetch: ${env.hasFetch}`,
      `User agent: ${navigator.userAgent}`,
    ].join('\n'),
  );
  throw new Error('Browser not supported');
})();

/* ---- small viewport notice (Commit 4) ---- */
(function checkViewport() {
  const narrow = window.innerWidth < 1000;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  if ((!narrow && !coarse) || sessionStorage.getItem('vpNoticeShown')) return;
  const bar = document.createElement('div');
  bar.id = 'viewport-notice';
  bar.setAttribute('role', 'alert');
  const text = document.createElement('span');
  text.textContent = 'inlayr works best on a desktop-sized screen.';
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Dismiss');
  dismiss.textContent = '✕';
  dismiss.addEventListener('click', () => {
    sessionStorage.setItem('vpNoticeShown', '1');
    bar.remove();
  });
  bar.append(text, dismiss);
  // Insert AFTER the skip link (first child of #app) so skipToActions stays
  // the first Tab stop. The notice is position:fixed so its DOM position
  // doesn't affect visual layout.
  const appRoot = document.querySelector<HTMLDivElement>('#app');
  if (appRoot && appRoot.children.length > 1) {
    appRoot.insertBefore(bar, appRoot.children[1]);
  } else {
    document.body.prepend(bar);
  }
})();

/* ---- version string (Commit 2) ---- */
const appVersion = `v${__APP_VERSION__} (${__GIT_SHA__}, ${__BUILD_DATE__})`;
const REPO_URL = 'https://github.com/lowside/inlayr';
const sourceLink = SHOW_SOURCE_LINK
  ? `<a href="${REPO_URL}" target="_blank" rel="noopener">Source</a>`
  : '';

const root = document.querySelector<HTMLDivElement>('#app')!;
root.innerHTML = `
<a href="#generate" class="skip-link" id="skipToActions">Skip to actions</a>
<div id="pane">
<aside id="sidebar">
  <div id="sidebarContent">
    <div class="sidebar-header">
      <h1 class="app-logo" aria-label="inlayr">${lockupRaw}</h1>
      <button type="button" id="sidebarHelp" class="sidebar-help-btn" aria-label="Help" title="Help">?</button>
    </div>
    <div class="compact-source model-source">
      <span class="source-label">Model</span>
      <span class="loaded" id="modelLoaded">None loaded</span>
      <button type="button" class="source-action empty" id="replaceModelBtn" aria-label="Load model (STL or 3MF)">Load model</button>
      <input id="model" type="file" accept=".stl,.3mf" class="hidden-picker" tabindex="-1" aria-hidden="true">
    </div>
    <div class="compact-source svg-source" id="svgSource">
      <span class="source-label" id="svgFaceCount" hidden></span>
      <span class="loaded reason inline-notice notice-warning" id="svgLoaded"></span>
      <button type="button" class="source-action" id="addSvgBtn" disabled>Add SVG</button>
      <input id="svg" type="file" accept=".svg" multiple disabled class="hidden-picker" tabindex="-1" aria-hidden="true">
    </div>
    <details id="filesSection" class="sidebar-section" open>
      <summary>Files <span id="filesCount" class="section-count"></span></summary>
      <p id="filesHint" class="hint">SVGs you add to the active face are listed here.</p>
      <div id="artworkList" class="artwork-list"></div>
    </details>
    <div class="toolbar history">
      <button id="undo" type="button" title="Undo (⌘/Ctrl+Z)" disabled>Undo</button>
      <button id="redo" type="button" title="Redo (⌘/Ctrl+⇧+Z)" disabled>Redo</button>
    </div>
    <label>Units <select id="units" aria-label="Units"><option value="metric">Millimetres (mm)</option><option value="imperial">Inches (in)</option></select></label>
    <details id="facesSection" class="sidebar-section">
      <summary>Faces <span id="facesCount" class="section-count"></span> <span id="facesHint" class="section-hint"></span></summary>
      <div id="faces"></div>
    </details>
    <details id="textSection" class="text sidebar-section" aria-label="Text">
      <summary>Add text <span class="loaded" id="textLoaded"></span> <span id="textHint" class="section-hint"></span></summary>
      <label>Text for the active face <textarea id="textValue" rows="2" placeholder="Name or number" disabled></textarea></label>
      <div class="grid">
        <label class="wide">Font <select id="textFont" disabled></select></label>
        <label><span id="textSizeLabel">Size (mm)</span><input id="textSize" type="number" min="0.1" step="0.5" value="8" title="Cap height: the height of a capital H" disabled></label>
        <label><span id="textSpacingLabel">Spacing (mm)</span><input id="textSpacing" type="number" step="0.1" value="0" title="Extra space between letters" disabled></label>
        <label>Align<select id="textAlign" disabled>
          <option value="left">Left</option>
          <option value="center" selected>Centre</option>
          <option value="right">Right</option>
        </select></label>
      </div>
      <label>Load a font (.ttf, .otf) <span class="picker"><input id="fontFile" type="file" accept=".ttf,.otf"></span></label>
      <button id="addText" type="button" disabled>Add text</button>
    </details>
    <details id="transform" class="transform sidebar-section">
      <summary>Placement <span id="transformFor"></span> <span id="placementUnlockHint" class="section-hint"></span></summary>
      <div class="transform-content">
        <div class="scope" role="group" aria-label="Transform scope">
          <label><input type="radio" name="scope" value="all" checked> All groups</label>
          <label><input type="radio" name="scope" value="group"> Active group</label>
        </div>
        <p id="placementHint" class="hint" hidden>Select a group to edit.</p>
        <div id="placementControls">
          <div class="grid">
            <label><span id="xLabel">X (mm)</span> <span class="scopeTag" id="xScope"></span><input id="x" type="number" step="0.1"></label>
            <label><span id="yLabel">Y (mm)</span> <span class="scopeTag" id="yScope"></span><input id="y" type="number" step="0.1"></label>
            <label>Rotation (°) <span class="scopeTag" id="rotationScope"></span><input id="rotation" type="number" step="1"></label>
            <label>Scale X (%) <span class="scopeTag" id="scaleXScope"></span><input id="scaleX" type="number" min="0.1" step="1"></label>
            <label>Scale Y (%) <span class="scopeTag" id="scaleYScope"></span><input id="scaleY" type="number" min="0.1" step="1"></label>
            <div class="placementDepthRow">Depth <span class="scopeTag" id="depthScope"></span><div id="placementDepth"></div></div>
            <p class="hint inline-notice">Negative depth cuts inward; positive raises the artwork.</p>
          </div>
          <label class="toggle draft inline-notice notice-warning"><input id="draft" type="checkbox" checked> Draft preview (faster; shapes are not trimmed to the part)</label>
          <button id="reset" type="button">Reset placement</button>
        </div>
      </div>
    </details>
    <details id="groupsSection" class="sidebar-section">
      <summary>Groups <span id="groupsCount" class="section-count"></span> <span id="groupsHint" class="section-hint"></span></summary>
      <div class="toolbar">
        <button id="byColor" type="button">By fill colour</button>
        <button id="byObject" type="button">One per object</button>
        <button id="merge" type="button">From selection</button>
        <span id="selectionHint" class="hint" hidden>Select a group to edit.</span>
        <div id="bulkColors" hidden></div>
      </div>
      <p class="hint inline-notice">Click a row to select; ⇧-click (or ⇧+Enter on a focused row) adds a group to the selection. The active group has a solid outline and a filled disc; also-selected groups are dashed. Drag a row onto another to move its objects there.</p>
      <div id="groups"></div>
    </details>
    <details id="settingsSection" class="sidebar-section">
      <summary>Settings</summary>
      <label>Model colour for new projects <input id="sourceColor" type="color"></label>
      <button id="resetSourceColor" type="button">Reset model colour</button>
      <label>Default depth form <select id="depthForm"><option value="distance">Distance</option><option value="printer-layers">Printer layers</option></select></label>
      <label><span id="layerHeightLabel">Default layer height (mm)</span><input id="layerHeight" type="number" min="0.001" step="0.01"></label>
      <fieldset class="outlinePreset">
        <legend>Default outline</legend>
        <p class="hint inline-notice">These outline settings are a preset. Apply them to a chosen group with <strong>Use default</strong>.</p>
        <label class="toggle"><input id="presetOn" type="checkbox"> Default outline</label>
        <div class="grid presetFields">
          <label title="Distance into the band, measured from the shape's edge"><span id="presetWidthLabel">Width (mm)</span> <input id="presetWidth" type="number" min="0.01" step="0.05"></label>
          <label title="Which edges the band follows">Edges <select id="presetEdges"><option value="outer">Outer only</option><option value="inner">Inner only</option><option value="both">Both sides</option></select></label>
          <label>Outline colour <input id="presetColor" type="color"></label>
          <label>Outline material <input id="presetMaterial" type="text" placeholder="optional"></label>
        </div>
      </fieldset>
      <fieldset id="slotsEditor">
        <legend>Filament slots <span id="slotsCount" class="section-count"></span></legend>
        <p class="hint inline-notice">Print colours belong to this project. Change a slot to recolour every body on it. To recolour one group, use its card.</p>
        <label>Source slot <select id="sourceSlot"></select></label>
        <div id="slotsList"></div>
        <div class="toolbar">
          <button id="addSlot" type="button">+ Add slot</button>
        </div>
        <p id="slotsWarning" class="hint inline-notice notice-warning" hidden></p>
      </fieldset>
    </details>
    <nav class="compact-footer-links" aria-label="Quick links">
      <button type="button" id="openHelpCompact">Help</button>
      <button type="button" id="openFeedbackCompact">Feedback</button>
      <button type="button" id="openPrivacyCompact">Privacy</button>
      <a href="/licenses/" target="_blank" rel="noopener">Licenses</a>
    </nav>
  </div>
</aside>
<div id="actionBar">
  <div id="moreDrawer" hidden aria-label="More actions">
    <div class="drawer-header">
      <span class="drawer-title" aria-hidden="true">More actions</span>
      <button type="button" id="moreClose" aria-label="Close more actions">✕</button>
    </div>
    <div class="drawer-body">
      <section class="drawer-section">
        <h3 class="drawer-heading">Project</h3>
        <div class="drawer-row">
          <button id="save" type="button">Save project…</button>
          <button id="open" type="button">Open project…</button>
        </div>
        <input id="projectFile" type="file" accept=".inlayr,.json" hidden>
        <p class="loaded" id="projectLoaded"></p>
        <div id="recovery" class="recovery" hidden>
          <p class="loaded" id="recoveryText" role="status"></p>
          <div class="toolbar history">
            <button type="button" id="recoveryRestore">Restore draft</button>
            <button type="button" id="recoveryDiscard">Discard draft</button>
          </div>
        </div>
      </section>
      <section class="drawer-section">
        <h3 class="drawer-heading">Export</h3>
        <label class="toggle"><input id="rawExport" type="checkbox"> Export without cutting pockets</label>
        <p class="hint">Inward inserts overlap the uncut model; subtract them in your slicer.</p>
      </section>
      <section class="drawer-section">
        <h3 class="drawer-heading">Support</h3>
        <div class="drawer-row">
          <button type="button" id="moreHelp">Help</button>
          <button type="button" id="moreFeedback">Feedback</button>
          <button type="button" id="morePrivacy">Privacy</button>
          <a href="/licenses/" target="_blank" rel="noopener">Licenses</a>
          ${sourceLink}
        </div>
        <div class="drawer-support-meta">
          <span class="beta-badge">Beta</span>
          <span class="footer-version" title="${appVersion}">${appVersion}</span>
        </div>
      </section>
    </div>
  </div>
  <div id="actionRow">
    <button id="generate" type="button" class="action-primary">Generate bodies</button>
    <button id="export3mf" type="button" disabled>Export 3MF</button>
    <span id="uncutBadge" class="uncut-badge" hidden>Uncut on</span>
    <button id="moreBtn" type="button" aria-expanded="false" aria-controls="moreDrawer" aria-label="More actions">More</button>
  </div>
  <div id="stateLine" class="state-line" aria-live="polite">No model loaded</div>
  <p class="loaded reason" id="autosaveOff" hidden></p>
</div>
</div>
<main id="view">
  <button id="sidebarToggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button>
  <button id="viewResult" class="result-chip" hidden aria-label="View result">View result</button>
  <div id="holdHint" class="hold-hint" hidden aria-live="polite" aria-atomic="true"></div>
</main>
<dialog id="help" aria-modal="true" aria-label="inlayr Help">
  <div class="dialog-header">
    <h2>Help</h2>
    <button type="button" class="dialog-close" aria-label="Close help" id="closeHelp">✕</button>
  </div>
  <div class="dialog-body">
    <section>
      <h3>Quick start</h3>
      <ol>
        <li><strong>Load a model</strong> — click <strong>Load model</strong> at the top of the sidebar and pick an STL or 3MF, drop the file anywhere on the page, or try a bundled example: <button type="button" class="example-btn-inline" id="helpExample">▶ Logo inlay</button> or <button type="button" class="example-btn-inline" id="helpIntro">▶ Simple intro</button></li>
        <li><strong>Click a flat face</strong> on the 3D model to add it. Spin the view by dragging the background.</li>
        <li><strong>Add artwork</strong> — click <strong>Add SVG</strong>, available once you have added a face, or drop the file on the page to add an SVG to the active face (additive; use the Remove button in the artwork list to remove one). Each SVG is sized to fit the face on its own. Select several SVGs to assign each to a different existing face; those assignments replace the first artwork on each face. You can also type text in the Add text section.</li>
        <li><strong>Place and size</strong> the artwork using the handles on screen, the arrow keys, or the X/Y/Rotation/Scale/Depth fields. Drag inside the bounding box to move the artwork; corner and edge squares scale it, the centre dot moves it, and the ring rotates it. Depth (<span class="helpUnit">mm</span>) controls how deep the inlay cuts or how proud it stands: negative = inward pocket, positive = proud of surface.</li>
        <li><strong>Generate bodies</strong>, then <strong>Export 3MF</strong>. Each colour group becomes a separate body in the file. After generating, the viewport shows the generated bodies. A <strong>Generated result · Edit placement</strong> chip appears in the top-left corner of the view — click it (or press Enter/Space) to return to editing; any depth or placement edit returns automatically. Project files (Save project… / Open project…) and other options are in <strong>More</strong>.</li>
      </ol>
    </section>
    <section>
      <h3>Saving your work</h3>
      <p><strong>Save project…</strong> writes one <code>.inlayr</code> file: the model (embedded), each face's SVG or typed text, groups, placements, depths and clearances. <strong>Open project…</strong> restores all of it, so a job can be finished weeks later. Nothing leaves your browser.</p>
      <p><strong>Unsaved changes</strong> means your edits are not in a project file yet. Exporting a 3MF is not a project save. Before replacing unsaved work, choose Cancel to keep it, then save. Your browser may also warn before a reload or close.</p>
      <p>Recovery is a backup, not a save. After you pause editing for 800 ms, inlayr tries to store a local draft. If you reload or close before it finishes, recent edits may be missing or there may be no draft. Cancel the browser warning and use <strong>Save project…</strong> to keep your latest changes.</p>
    </section>
    <section>
      <h3>Key concepts</h3>
      <dl>
        <dt>Faces</dt><dd>A flat region of your model that you click to add. Each face holds its own artwork, groups, and placement.</dd>
        <dt>Clip to owning body</dt><dd>New faces clip artwork and cut pockets only on the connected body you clicked. Uncheck this on a face to let inward artwork span bodies. Older projects open with it off. Touching STL parts can weld into one body. Pocketed 3MF files list each source body separately; raw export keeps one untouched source.</dd>
        <dt>Colour groups</dt><dd>Regions from your SVG grouped by &lt;g&gt; elements (or by fill colour). Each group exports as one body with one colour.</dd>
        <dt>Change colour</dt><dd>Use a swatch for a new colour or its name for the job palette. The colour you choose is the colour that prints, and other groups keep theirs. ≈ means the nearest name. Moving objects keeps the destination colour; merging keeps the first selection’s colour. A group prints in one colour: if its artwork has several, <strong>By fill colour</strong> regroups the face so each prints in its own. <strong>Use artwork colour</strong> restores the most common original fill without changing the SVG.</dd>
        <dt>Print slots</dt><dd>Each artwork colour gets its own filament slot, on import and with <strong>By fill colour</strong>. Choosing a colour uses the slot that has it, or adds one, up to 16. You can also choose a print slot on each group, base and outline. Change slot names, colours and the source slot in Settings. When you remove a slot, later slots renumber; a slot still named “Filament” plus its own number takes the new one, and any other name stays. Model colour seeds new projects only. Preview and 3MF use the assigned slots. Standard 3MF carries names, colours and a legend, not guaranteed slicer or AMS assignments. Check similar colours in your slicer.</dd>
        <dt>Apply to selection</dt><dd>⇧-click groups, choose a fill, base layer or outline, then Apply. Missing layers and outlines are skipped. For outlines you can include the other groups in the shape; conflicting settings leave the border out.</dd>
        <dt>Pick and replace</dt><dd><strong>Pick from artwork</strong> takes the exact original colour of the next object you click. Escape cancels. Where available, <strong>Pick from screen</strong> samples a pixel, so lighting can change the colour. Use … beside a palette chip to replace that exact colour on every face in one undo step. The model colour stays in Settings.</dd>
        <dt>Depth — inward / outward</dt><dd>Negative depth (e.g. −<span class="helpHalf">0.5</span> <span class="helpUnit">mm</span>) carves a pocket. Positive depth stands proud of the surface. In layers, enter a signed whole count: −5 cuts inward, 5 raises the artwork. Underprint base counts must be positive. Set the printer layer height in Settings or per group; inlayr cannot read your slicer's settings. Enter or Tab commits a depth edit; Escape cancels.</dd>
        <dt>New group</dt><dd>Choose New group… under Move objects to…, or select several groups and use From selection. Artwork moved to a new group keeps its size; moved to an existing group, it takes that group's scale. Name the destination and choose Create group. Cancel or Escape leaves the groups unchanged.</dd>
        <dt>Clearance</dt><dd>An optional per-group offset in <span class="helpUnit">mm</span>. Positive grows the insert for a looser fit; negative shrinks it for a tighter one.</dd>
        <dt>Outline</dt><dd>A solid border of a width you choose, in the chosen units, around the <strong>whole shape</strong> a group belongs to: groups whose regions touch or overlap are one shape and get one border, so the seam between two adjacent colours stays a seam and never grows a second band. Groups in one shape must agree on width, colour, edges and depth, or the border is left out and the message says so. The width does not scale with the artwork.</dd>
        <dt>One body per group</dt><dd>All objects inside a group are unioned into one body. Use separate groups for separate colours in the slicer. All model bodies use the project’s source slot.</dd>
        <dt>Overlapping artwork</dt><dd>Generate and export name each pair of artwork bodies that share volume and which one prints on top, five pairs at most, then count the rest. Bodies are listed in drawing order, because slicers print the later one where two overlap. Check the shared areas in the slicer. The file still downloads, and neither body is trimmed against the other.</dd>
        <dt>Underprint</dt><dd>One or two base-colour layers stacked past a group's depth, so a translucent insert prints over white instead of the part's own material. Each layer is its own body with its own colour, and the pocket is cut to the whole stack — the group card states the total depth.</dd>
      </dl>
    </section>
    <section>
      <h3>What is selected on the model</h3>
      <dl>
        <dt><span class="strokeKey solid"></span>Solid outline</dt><dd>The <strong>active group</strong>: the one the handles, the Placement fields and <strong>Active group</strong> scope edit. Its card carries a filled disc and the words "Active group".</dd>
        <dt><span class="strokeKey dashed"></span>Dashed outline</dt><dd><strong>Also selected</strong>: extra groups you added with ⇧-click or ⇧+Enter, which "From selection" merges. They never take the handles.</dd>
        <dt><span class="strokeKey dotted"></span>Fine dotted outline</dt><dd>The <strong>group under the pointer</strong> or the <strong>picker row the arrow keys are on</strong>. It is a preview of what a press or Enter would act on, not a selection, so it never changes what the fields edit.</dd>
        <dt>Hidden or excluded</dt><dd>Visible off hides the artwork without changing depth. Turn off Include in export or enter zero distance to exclude it. All groups depth edits skip both hidden and excluded groups. Include restores the saved signed depth, form and layer height without changing visibility. With no saved depth, enter a nonzero distance or signed layer count and choose Include, or press Escape to cancel.</dd>
      </dl>
      <p class="hint">The same three ranks appear in the group list, so the model and the list never disagree. Cards are reachable with Tab; Enter selects a card and ⇧+Enter adds it to the selection.</p>
    </section>
    <section>
      <h3>Apply artwork to another face</h3>
      <p>Open <strong>Layout actions</strong> on the active face. Choose another face with at least one group, then apply as-is, mirrored left to right (X) or top to bottom (Y). This replaces its SVG list and grouping, keeping its own colours, print assignments and typed text. The two faces stay independent. Undo restores the previous artwork.</p>
      <p>Use <strong>Copy layout</strong> and <strong>Paste layout</strong> instead to keep the other SVG and match groups by name. If several share a name, each takes the settings from the same SVG.</p>
    </section>
    <section>
      <h3>Supported inputs</h3>
      <ul>
        <li><strong>Models:</strong> STL (binary and ASCII, assumed millimetres), 3MF (uses the file's own unit). A text (ASCII) STL with negative exponents or damaged numbers is not loaded; export it as a binary STL.</li>
        <li><strong>Artwork:</strong> SVG (paths, shapes, nested groups). Text as SVG requires conversion to paths first, or use the built-in Add text section.</li>
        <li><strong>Fonts:</strong> Atkinson Hyperlegible Bold is bundled; you can also load a local <code>.ttf</code> or <code>.otf</code>.</li>
      </ul>
    </section>
    <section>
      <h3>Limitations</h3>
      <ul>
        <li><strong>What an SVG import changes:</strong> open the amber list under the SVG’s name. It says what was left out (text, pictures, links to other files, the outline of a filled shape), what changed (outlines made solid, gradients and patterns turned white, clips and masks ignored) and which shapes your file does not show but that were imported.</li>
        <li><strong>Not in that list:</strong> partial opacity, filters, dash patterns, markers, percentage sizes, nested &lt;svg&gt; positions, embedded HTML, and CSS rules other than a single class or id. An SVG with no list can still differ from your drawing.</li>
        <li>An SVG whose root uses <code>slice</code> or a percentage width or height is not added. Straight and curved strokes import as outlines; a closed stroke imports as a solid unless you choose Extrude outline.</li>
        <li><strong>vectorizer.ai "Fill gaps":</strong> disable this option before exporting from vectorizer.ai. It produces overlapping regions between adjacent colour groups, causing incorrect blending and wrong bodies on export.</li>
        <li>Text layout: horizontal left-to-right only; one font per text block.</li>
        <li>One colour per group — mixed fills use the group's dominant fill unless you change it.</li>
        <li>Nested groups: an object belongs to its innermost group, and a parent group exports only the objects it owns directly.</li>
        <li>When exporting without cutting pockets, inward bodies overlap the model; designate them as negative parts in the slicer.</li>
      </ul>
    </section>
    <section>
      <h3>Keyboard shortcuts</h3>
      <table class="shortcuts">
        <tbody>
          <tr><td>⌘/Ctrl+S</td><td>Save project</td></tr>
          <tr><td>⌘/Ctrl+O</td><td>Open project</td></tr>
          <tr><td>⌘/Ctrl+Z</td><td>Undo</td></tr>
          <tr><td>⌘/Ctrl+⇧+Z&nbsp;/ Ctrl+Y</td><td>Redo</td></tr>
          <tr><td>Arrow keys</td><td id="nudgeHelp">Nudge artwork 0.1 mm (hold ⇧ for 1 mm)</td></tr>
          <tr><td>R</td><td>Reset placement</td></tr>
          <tr><td>1 – 9, 0</td><td>Toggle group visibility by its card number: <kbd>1</kbd> is the first group, <kbd>2</kbd> the second, … <kbd>9</kbd> the ninth, <kbd>0</kbd> the tenth</td></tr>
          <tr><td>⌘/Ctrl+⇧+C</td><td>Copy face layout</td></tr>
          <tr><td>⌘/Ctrl+⇧+V</td><td>Paste face layout</td></tr>
          <tr><td>⌘/Ctrl+⇧+M</td><td>Paste + Mirror X</td></tr>
          <tr><td>⌘/Ctrl+⇧+Y</td><td>Apply artwork + Mirror Y to the chosen face in open Layout actions</td></tr>
          <tr><td>⇧ (while dragging)</td><td>Constrain the move, or snap rotation to 15°</td></tr>
          <tr><td>Alt (edge square)</td><td>Stretch that axis alone</td></tr>
          <tr><td>Esc</td><td>Clear the group selection (when no dialog, drawer or text field has focus)</td></tr>
          <tr><td>Esc / ↑ / ↓ / Enter</td><td>Close the group picker / previous / next / choose</td></tr>
          <tr><td>Esc (on status centre)</td><td>Collapse the feedback area if it is expanded</td></tr>
        </tbody>
      </table>
      <p class="hint">Shortcuts are ignored while you are typing in a field, except Save (⌘/Ctrl+S) and Open (⌘/Ctrl+O). Text fields keep their own undo and redo.</p>
      <h3>Feedback</h3>
      <p>Use <strong>Edit placement</strong> and <strong>View result</strong> on the canvas to inspect a generated job without losing Export. Editing artwork or switching faces makes it stale. Generate again to export.</p>
      <p>Look at the bottom of the 3D view for progress, errors and warnings. Choose <strong>Show all</strong> and scroll for more warnings; progress, success and Latest export always show below them. Errors stay until dismissed or successfully retried. <strong>Go to group</strong> opens the right face and focuses its depth or layer count. Wall warnings follow edits; <strong>Previous generate</strong> refers to the old result.</p>
      <p>If artwork bodies overlap, Generate names which one prints on top. Open <strong>Latest export</strong> for pocket splits, overlaps, body names and filament colours. Check assignments in your slicer, especially similar colours.</p>
      <p>Press and hold overlapping artwork to choose a group. The first press shows a hint. Escape dismisses the hint or picker. Enter or Space activates the result and feedback buttons.</p>
    </section>
    <section class="dialog-footer-links">
      <button type="button" id="helpToFeedback">Send feedback</button>
      <button type="button" id="helpToPrivacy">Privacy</button>
      <a href="/licenses/" target="_blank" rel="noopener">Licenses</a>
      ${sourceLink}
    </section>
    <div class="dialog-support-meta">
      <span class="beta-badge">Beta</span>
      <span class="footer-version" title="${appVersion}">${appVersion}</span>
    </div>
  </div>
</dialog>
<dialog id="privacy" aria-modal="true" aria-label="Privacy">
  <div class="dialog-header">
    <h2>Privacy</h2>
    <button type="button" class="dialog-close" aria-label="Close privacy dialog" id="closePrivacy">✕</button>
  </div>
  <div class="dialog-body">
    <p>inlayr is a tool that runs entirely in your browser. Here is what happens with your data.</p>
    <dl>
      <dt>Your files stay on your device</dt>
      <dd>STL, 3MF, and SVG files are opened and processed locally. Your files are never uploaded to any server. The exported 3MF is downloaded directly to your device.</dd>
      <dt>No accounts or sign-in</dt>
      <dd>inlayr has no user accounts and requires no sign-in of any kind.</dd>
      <dt>No cookies</dt>
      <dd>inlayr does not set cookies.</dd>
      <dt>Local storage</dt>
      <dd>Your browser remembers if you dismiss the small-screen notice until you close this tab. It also remembers your units, model colour, depth settings, default outline and underprint layers when you change them, and if you choose not to show Welcome again. These settings persist across visits.</dd>
      <dt>Recovery drafts</dt>
      <dd>After 800 ms without edits, inlayr tries to store a draft in this browser's local database (IndexedDB). A reload, close or crash can interrupt it. The last completed draft may not include your latest edits. It holds the same project data a saved file would and never leaves your device. Only the three most recent jobs keep a draft. A draft is never opened on its own: inlayr offers Restore or Discard when you return. Normally, saving the project as a file, discarding the draft, confirming replacement of unsaved work or exceeding the three-job limit removes it. Clearing this site's data deletes drafts too.</dd>
      <dt>Analytics</dt>
      <dd>When enabled, Cloudflare Web Analytics collects aggregate page-view counts without cookies and does not track individuals.</dd>
      <dt>Feedback CAPTCHA</dt>
      <dd>When enabled, Cloudflare Turnstile checks that a person is sending the feedback form. It sets no cookie.</dd>
      <dt>Feedback</dt>
      <dd>If you use the Send feedback form, your message, category, and any diagnostics you choose to include are sent to the site operator. The diagnostics contain your browser version, viewport size, and a summary of what model and artwork you have loaded — never the files themselves.</dd>
    </dl>
    <p class="hint">Questions? Use the <button type="button" class="link-button" id="privacyToFeedback">feedback form</button>.</p>
  </div>
</dialog>
<dialog id="feedback" aria-modal="true" aria-label="Send feedback">
  <div class="dialog-header">
    <h2>Send feedback</h2>
    <button type="button" class="dialog-close" aria-label="Close feedback dialog" id="closeFeedback">✕</button>
  </div>
  <div class="dialog-body">
    <form id="feedbackForm" novalidate>
      <fieldset>
        <legend>Category</legend>
        <label><input type="radio" name="category" value="bug" required> 🐛 Bug</label>
        <label><input type="radio" name="category" value="idea"> 💡 Idea</label>
        <label><input type="radio" name="category" value="question"> ❓ Question</label>
      </fieldset>
      <label>Message <span class="req">*</span>
        <textarea id="feedbackMessage" name="message" rows="5" maxlength="4000" required placeholder="Describe the bug, idea, or question…"></textarea>
        <span class="char-count"><span id="feedbackCount">0</span>/4000</span>
      </label>
      <label>Contact (optional)
        <input type="text" id="feedbackContact" name="contact" maxlength="200" placeholder="Email or GitHub username — we'll only use it to follow up">
      </label>
      <label class="toggle">
        <input type="checkbox" id="feedbackDiag" checked> Include diagnostics
        <span class="hint">(browser, viewport, version, model summary — no file contents)</span>
      </label>
      <input type="text" name="website" id="feedbackHoneypot" autocomplete="off" tabindex="-1" aria-hidden="true" class="honeypot">
      <div id="turnstileWidget"></div>
      <div class="feedback-actions">
        <button type="submit" id="feedbackSubmit">Send feedback</button>
        <button type="button" id="feedbackCopy">Copy report</button>
      </div>
      <p id="feedbackStatus" role="status"></p>
    </form>
  </div>
</dialog>
<dialog id="welcome" aria-modal="true" aria-label="Welcome to inlayr">
  <div class="dialog-header welcome-header">
    <div class="welcome-title">
      <img class="welcome-mark" src="${appIconUrl}" alt="" width="44" height="44">
      <h2>Welcome to inlayr</h2>
    </div>
    <button type="button" class="dialog-close" aria-label="Close welcome dialog" id="closeWelcome">✕</button>
  </div>
  <div class="dialog-body welcome-body">
    <p class="welcome-intro">inlayr cuts SVG artwork into the flat face of a 3D model and exports separate, coloured inlay bodies ready to slice.</p>
    <ol class="welcome-steps">
      <li>Load an STL or 3MF model, or try an example below.</li>
      <li>Click a face, then place and size your SVG artwork on it.</li>
      <li>Set the depth and Generate bodies, then export a 3MF.</li>
    </ol>
    <div class="welcome-example">
      <button type="button" class="example-btn" id="welcomeExample">▶ Logo inlay</button>
      <p class="hint">A slab with the inlayr logo inlay — six colour groups, pocketed, so you can try every step straight away.</p>
      <button type="button" class="example-btn" id="welcomeIntro">▶ Simple intro</button>
      <p class="hint">A ring and disc on a slab — two colour groups, a good first inlay project.</p>
    </div>
    <div class="welcome-footer">
      <label class="toggle"><input type="checkbox" id="welcomeDismiss"> Do not show this again</label>
      <p class="hint">New here? <button type="button" class="link-button" id="welcomeHelp">Learn more</button></p>
    </div>
  </div>
</dialog>`;

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const sidebarToggle = get<HTMLButtonElement>('sidebarToggle');

const sc = createStatusCentre(get('view'), get('actionBar'), get('moreDrawer'), goToGroup);

/** Opens the More slide-out drawer and focuses the appropriate control. */
function openMoreDrawer(): void {
  const drawer = get('moreDrawer');
  drawer.hidden = false;
  get<HTMLButtonElement>('moreBtn').setAttribute('aria-expanded', 'true');
  // Recovery offer: focus Restore (or Discard if newer draft), else focus Close.
  const hasRecovery = !get('recovery').hidden;
  const firstFocus = hasRecovery
    ? (get<HTMLButtonElement>('recoveryRestore').hidden ? get<HTMLButtonElement>('recoveryDiscard') : get<HTMLButtonElement>('recoveryRestore'))
    : get<HTMLButtonElement>('moreClose');
  firstFocus.focus();
}

/** Closes the More drawer without changing focus (caller decides where focus goes). */
function closeMoreDrawer(): void {
  get('moreDrawer').hidden = true;
  get<HTMLButtonElement>('moreBtn').setAttribute('aria-expanded', 'false');
}

/** Saved sidebar scrollTop so Hide/Show restores it (spec 0041 C, AC11). */
let savedSidebarScroll = 0;
function setSidebarCollapsed(collapsed: boolean): void {
  closeMoreDrawer();
  if (root.classList.contains('sidebar-collapsed') === collapsed) return;
  if (collapsed) savedSidebarScroll = get('sidebarContent').scrollTop;
  root.classList.toggle('sidebar-collapsed', collapsed);
  get('sidebar').inert = collapsed;
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  sidebarToggle.textContent = collapsed ? 'Show sidebar' : 'Hide sidebar';
  // Restore before any explicit navigation (Go to group) scrolls to its target.
  if (!collapsed) get('sidebarContent').scrollTop = savedSidebarScroll;
}
sidebarToggle.onclick = () => setSidebarCollapsed(!root.classList.contains('sidebar-collapsed'));
// The stacked phone layout hides the toggle, so it cannot inherit an inert sidebar.
window.matchMedia('(max-width: 599px)').addEventListener('change', ({ matches }) => {
  if (matches) setSidebarCollapsed(false);
});

/** Navigation only: mount the owning face without selecting the group or recording an edit. */
function goToGroup(groupId: string): void {
  const face = state.faces.find(entry => entry.groups.some(group => group.id === groupId));
  if (!face) return;
  setSidebarCollapsed(false);
  if (current() !== face) activateFace(face.id);
  get<HTMLDetailsElement>('groupsSection').open = true;
  focusGroupDepth(get('groups'), groupId);
}

/** True while the hold hint is showing or was shown this browser session. */
let holdHintTimer: number | undefined;

/**
 * Shows the one-time per-session hold-to-pick hint near the pointer (spec 0041 D).
 * No-ops after the first call per session.
 */
function showHoldHint(anchor: { x: number; y: number }): void {
  if (sessionStorage.getItem('holdHintShown')) return;
  sessionStorage.setItem('holdHintShown', '1');
  const hint = get('holdHint');
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const text = coarse
    ? 'Press and hold to choose a group.'
    : 'Hold still for 350 ms to choose an overlapping group.';
  hint.textContent = '';
  const msg = document.createElement('span');
  msg.textContent = text;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'hold-hint-dismiss';
  btn.setAttribute('aria-label', 'Dismiss');
  btn.textContent = '✕';
  btn.addEventListener('click', hideHoldHint);
  hint.append(msg, btn);
  // Position near the pointer within the canvas; never off-screen.
  const viewRect = get('view').getBoundingClientRect();
  hint.hidden = false;
  hint.style.left = `${Math.max(8, Math.min(anchor.x - viewRect.left, viewRect.width - hint.offsetWidth - 8))}px`;
  hint.style.top = `${Math.max(8, anchor.y - viewRect.top - hint.offsetHeight - 12)}px`;
  holdHintTimer = window.setTimeout(hideHoldHint, 6000);
}

/** Hides the hold hint (on ✕, Escape, picker open, drag start, or timer). */
function hideHoldHint(): void {
  clearTimeout(holdHintTimer);
  holdHintTimer = undefined;
  get('holdHint').hidden = true;
}

/** Last error message shown by statusError; exposed to the feedback diagnostics builder. */
let lastError = '';

function statusError(operation: string, message: string): void {
  lastError = message;
  sc.setError(operation, message);
}

function success(operation: string, message: string): void {
  sc.clearError(operation);
  sc.setTransient(message);
}

const { setTransient: status } = sc;


const DEG = 180 / Math.PI;

let source: MeshData | null = null;
let sourceSolid: Solid | null = null;
/** Only the active target needs a live WASM solid during placement. */
let previewSource: MeshData | null = null;
/** Every selected face with its artwork; the UI edits the active one. */
function newWorkspace(): Workspace {
  return { faces: [], activeFaceId: null, ...sourcePalette(getPreferences().sourceColor) };
}
let state = newWorkspace();
let savedState: Workspace | null = snapshot(state);
/** Bodies from the last generate, across every face. */
let result: Generated | null = null;
/** True while `result` still matches the authoring state; any edit clears it. */
let generated = false;
/** True when a successful generate was subsequently invalidated by an edit. */
let resultIsStale = false;
/** Checkpoints precede mutation; sample the final placement once per painted frame. */
let wallFrame = 0;
function refreshWallWarnings(): void {
  if (wallFrame) return;
  wallFrame = requestAnimationFrame(() => {
    wallFrame = 0;
    sc.setWalls(wallWarnings());
  });
}
/**
 * Which view the viewport shows.
 * - `placement`: the draft/clipped preview while editing artwork placement (default).
 * - `result`: the exact generated bodies from the last Generate, across all faces.
 *
 * The mode is set to `result` automatically after a successful Generate and returns
 * to `placement` on any authoring edit (via `invalidate`) or a manual toggle.
 */
let viewMode: 'placement' | 'result' = 'placement';
/** "all" transforms every group together (the default), "group" only the active one. */
let groupScope: 'all' | 'group' = 'all';
/** Whether the width/height aspect-lock checkbox is on; starts on (spec 0036). */
let aspectLocked = true;
/** Handle for the physical-size control; assigned after the DOM is ready. */
let sizeControl: PlacementSizeControl | undefined;
/**
 * Session clipboard for copy / paste / paste+mirror (spec 0014).
 * Not persisted: cleared on page load, not affected by undo.
 */
let layoutClipboard: CopiedLayout | null = null;
/** Undo covers authoring state only; generated bodies are cheap to re-derive. */
const history = new History<Workspace>(50);
/**
 * The recovery autosave, assigned once its collaborators exist further down.
 * `invalidate()` runs during module setup, before that, and must not touch a
 * store that has not been built yet.
 */
let autosave: Autosave | null = null;
/**
 * Bumped by every authoring edit, so an async generate can tell whether the state
 * it started from still exists when it finishes.
 */
let editSerial = 0;

/**
 * Drops the generated bodies without touching the history: everything that can
 * change what an export would contain goes through here, so an in-flight generate
 * cannot write its result back over newer artwork.
 */
function invalidate(): void {
  const wasGenerated = generated;
  generated = false;
  result = null;
  editSerial++;
  queueMicrotask(syncDirtyState);
  if (viewMode === 'result') {
    exitResultView();
    queuePreview();
  } else if (wasGenerated) syncViewModeButton();
  if (wasGenerated) resultIsStale = true;
  syncExportButtons();
  if (wasGenerated) sc.setStale();
  refreshWallWarnings();
}

/** The face the preview, handles, inputs and shortcuts act on. */
function current(): FaceWork | null {
  return activeFace(state);
}

/**
 * Records the state before an authoring edit. Edits sharing a `key` (one drag,
 * one field being typed into) coalesce into one undo entry until sealed.
 */
function checkpoint(key: string | null = null): void {
  history.record(() => snapshot(state), key);
  invalidate();
  syncHistoryButtons();
}

/**
 * Export needs generated bodies. Disabling the buttons while they are stale is
 * clearer than letting the click fail with an error.
 *
 * Accent follows the next required step (spec 0043):
 *   - No artwork on the active face → source action carries it (.source-action.empty).
 *   - Artwork exists, result stale → Generate is primary.
 *   - Fresh result → Export is primary.
 * Generate stays enabled at all times so the keyboard skip route works (0041 AC16).
 */
function syncExportButtons(): void {
  const stale = !generated;
  const face = current();
  const hasArtwork = (face?.groups.length ?? 0) > 0;
  const exportBtn = get<HTMLButtonElement>('export3mf');
  exportBtn.disabled = stale;
  exportBtn.title = stale ? 'Generate bodies first' : '';
  // Generate is accented only while stale AND artwork exists on the active face.
  get<HTMLButtonElement>('generate').classList.toggle('action-primary', stale && hasArtwork);
  exportBtn.classList.toggle('action-primary', !stale);
  // Add SVG carries the accent when the active face has no artwork, unless Export has it.
  get<HTMLButtonElement>('addSvgBtn').classList.toggle('empty', stale && Boolean(source) && Boolean(face) && !hasArtwork);
  syncStateLine();
}

/**
 * Updates the view-result toggle button to match the current view mode and
 * whether generated bodies exist. Hidden when there is nothing to view.
 */
function syncViewModeButton(): void {
  const btn = get<HTMLButtonElement>('viewResult');
  btn.hidden = !generated;
  const inspecting = viewMode === 'result';
  btn.innerHTML = inspecting ? '<span>Generated result · </span>Edit placement' : 'View result';
  btn.setAttribute('aria-label', inspecting ? 'Generated result · Edit placement' : 'View result');
}

/**
 * Switches the viewport to show the exact generated bodies (spec 0013).
 *
 * Called after a successful Generate. Hides the transform handles and face
 * highlight by calling setFace(null); the generated body meshes replace the
 * placement preview. The camera and orbit controls are unchanged.
 */
function enterResultView(): void {
  if (!result) return;
  viewMode = 'result';
  syncViewModeButton();
  viewport.setFace(null);
  viewport.setHandles(null);
  const shapes = result.bodies.map((body, index) => ({
    id: `result-${index}`,
    color: body.color,
    mesh: body.mesh,
    outside: { vertProperties: new Float32Array(0), triVerts: new Uint32Array(0) },
  }));
  viewport.setPreview(shapes, null);
  viewport.setHighlightVisible(false);
}

/**
 * Returns the viewport to placement mode (spec 0013).
 *
 * Restores the active face plane (so handles and dragging work) and queues a
 * placement preview rebuild. No-op when already in placement mode.
 */
function exitResultView(): void {
  if (viewMode !== 'result') return;
  viewMode = 'placement';
  syncViewModeButton();
  const face = current();
  if (face && source) viewport.setFace(face, source);
}

/**
 * Groups whose inward depth reaches the material behind the face.
 *
 * The part is ruined if a pocket punches through, and the export only reports a
 * piece count afterwards; say it before you print.
 */
function wallWarnings(): Map<string, string> {
  const warnings = new Map<string, string>();
  if (!source) return warnings;
  for (const face of state.faces) {
    const target = faceTarget(source, face);
    for (const group of face.groups) {
      if (!exportsGroup(group) || group.depth >= 0) continue;
      const placed = flattenGroups([group], face.shared)[0];
      if (!placed) continue;
      // The total, not the insert's depth: a stack spends the depth budget too.
      const total = stackDepth(group);
      const risk = groupRisk(target.mesh, face.frame, wallFootprint(placed), total, placed.direction);
      if (risk) warnings.set(group.id, wallWarning(face.label, group, total, risk.wall));
    }
  }
  return warnings;
}


/** Closes a continuous edit, so the next one is a separate undo step. */
function seal(): void {
  history.seal();
}

function syncHistoryButtons(): void {
  get<HTMLButtonElement>('undo').disabled = !history.canUndo;
  get<HTMLButtonElement>('redo').disabled = !history.canRedo;
}

let pending = false;
/** A frame that must subtract the model; drag frames only clip to the face. */
let wantExact = true;
/**
 * Placement each preview mesh was built with, so a pure movement drag can
 * rigidly move the cached geometry instead of re-running the clipper.
 */
const previewPlacement = new Map<string, Placement>();
/** Last time the drag re-clipped, to bound how often exact geometry refreshes. */
let lastClip = 0;
const CLIP_INTERVAL = 120;
/** Resizing changes magnitude, not a mirror or a text group's compensating sign. */
function resizedScale(previous: number, requested: number): number {
  const size = Math.max(0.001, Math.abs(requested));
  return previous < 0 ? -size : size;
}

/** Scale drags accumulate relative to the previous frame, reset on release. */
let lastScaleFactor = 1;
/**
 * Draft mode: draw the raw extrusion and skip all clipping while the artwork is
 * being positioned. Placing large SVGs is the expensive part of the workflow, so
 * this is on by default; turning it off shows the real clipped result.
 */
let draft = true;
document.body.classList.toggle('draft', draft);
/** Model bytes and name, kept so a project can embed the model. */
let modelBytes: Uint8Array | null = null;
let modelName = 'model.stl';
/**
 * The opened project's file name without its extension; null when the work did
 * not come from a project file. Loading a model on its own closes the project.
 */
let projectName: string | null = null;

type GuidedStep = 'empty' | 'model' | 'face' | 'artwork';
let guidedStep: GuidedStep | undefined;
const manualSections = new Set<string>();
for (const section of document.querySelectorAll<HTMLDetailsElement>('#sidebarContent details.sidebar-section')) {
  const summary = section.querySelector<HTMLElement>(':scope > summary')!;
  summary.setAttribute('aria-expanded', String(section.open));
  summary.addEventListener('click', () => manualSections.add(section.id));
  section.addEventListener('toggle', () => summary.setAttribute('aria-expanded', String(section.open)));
}

/** View-only workflow defaults; a manual choice and focused controls always win. */
function syncGuidedSections(): void {
  const face = current();
  const step: GuidedStep = !source ? 'empty' : face?.groups.length ? 'artwork' : face ? 'face' : 'model';
  get('facesHint').textContent = source ? '' : 'Available after a model is loaded';
  get('textHint').textContent = face ? '' : 'Pick a face first';
  get('placementUnlockHint').textContent = face?.groups.length ? '' : 'Add artwork first';
  get('groupsHint').textContent = face?.groups.length ? '' : 'Add artwork first';
  get<HTMLElement>('transform').querySelector<HTMLElement>('.transform-content')!.hidden = !face?.groups.length;
  get('filesCount').textContent = face?.artworks.length ? `(${face.artworks.length})` : '';
  get('filesHint').hidden = Boolean(face?.artworks.length);
  if (step !== guidedStep) {
    guidedStep = step;
    const defaults: Record<string, boolean> = {
      filesSection: step !== 'artwork',
      facesSection: step === 'model' || step === 'face',
      textSection: false,
      transform: step === 'artwork',
      groupsSection: step === 'artwork',
    };
    const scroll = get('sidebarContent').scrollTop;
    for (const [id, desired] of Object.entries(defaults)) {
      const section = get<HTMLDetailsElement>(id);
      if (manualSections.has(id) || (!desired && section.contains(document.activeElement))) continue;
      section.open = desired;
      section.querySelector('summary')!.setAttribute('aria-expanded', String(desired));
    }
    get('sidebarContent').scrollTop = scroll;
  }
  // An import that differs from its file warns under its row, so Files stays open for it (spec 0039 AC11).
  if (!manualSections.has('filesSection') && face?.artworks.some((artwork) => artwork.affected)) {
    get<HTMLDetailsElement>('filesSection').open = true;
  }
}

/** Why an SVG cannot be added yet; empty once it can. */
function artworkBlocked(): string {
  if (!source) return 'Load a model first';
  return current() ? '' : 'Click a flat face on the model first';
}

/**
 * Names beside the pickers and in the page title, so a returning user can see what
 * is open: a native file input says "No file chosen" after a project open, and the
 * status line that named the file is overwritten by the next action.
 */
function syncOpenState(): void {
  // Model source: compact label shows just the filename; "None loaded" before a file.
  const modelLoaded = get('modelLoaded');
  modelLoaded.textContent = source ? modelName : 'None loaded';
  modelLoaded.title = source ? modelName : '';
  const modelBtn = get<HTMLButtonElement>('replaceModelBtn');
  modelBtn.textContent = source ? 'Replace' : 'Load model';
  modelBtn.setAttribute('aria-label', source ? 'Replace model' : 'Load model (STL or 3MF)');
  modelBtn.classList.toggle('empty', !source);
  const face = current();
  const reason = artworkBlocked();
  // Add SVG stays visible in every state. Beside it is either the active face's
  // artwork count or the reason the button is disabled.
  const artCount = face?.artworks.length ?? 0;
  const faceCount = get('svgFaceCount');
  faceCount.textContent = reason ? '' : `Artwork on ${face!.label}: ${artCount === 0 ? 'none' : `${artCount} SVG${artCount === 1 ? '' : 's'}`}`;
  faceCount.hidden = Boolean(reason);
  // Without a reason the count and the artwork list already say what is loaded.
  const svgLoaded = get('svgLoaded');
  svgLoaded.textContent = reason || (artCount === 0 ? 'None loaded' : artCount === 1 ? face!.artworks[0].name : `${artCount} artworks`);
  svgLoaded.hidden = !reason;
  for (const control of [get<HTMLButtonElement>('addSvgBtn'), get<HTMLInputElement>('svg')]) {
    control.disabled = Boolean(reason);
    control.title = reason;
  }
  // The Text block's summary says what it adds to.
  get('textLoaded').textContent = reason ? '' : face ? `onto ${face.label}` : '';
  get('filesCount').textContent = face?.artworks.length ? `(${face.artworks.length})` : '';
  document.title = projectName ? `${projectName} — inlayr` : 'inlayr';
}

function warnBeforeLeaving(event: BeforeUnloadEvent): void {
  event.preventDefault();
  event.returnValue = 'Unsaved changes';
}

/** Whether autosave has been permanently disabled this session. */
let autosaveIsOff = false;
/** Whether a recovery draft is currently being offered (drawer open, not yet acted on). */
let draftIsOffered = false;

/**
 * Updates the thin state line below the action row with brief project cues.
 * Segments in display order: Unsaved, Changed — generate again to export,
 * Recovery off, Draft available. The row clips its end, so the cue comes before the
 * two that are also explained elsewhere, and the title holds the whole line.
 * Neutral fallback: "No model loaded" before a model; "No unsaved changes" once clean.
 */
function syncStateLine(): void {
  const parts: string[] = [];
  const dirty = !savedState || hasUnsavedChanges(state, savedState);
  if (dirty) parts.push('Unsaved');
  if (resultIsStale) parts.push('Changed — generate again to export');
  if (autosaveIsOff) parts.push('Recovery off');
  if (draftIsOffered) parts.push('Draft available');
  const line = get('stateLine');
  line.textContent = parts.length ? parts.join(' · ') : (source ? 'No unsaved changes' : 'No model loaded');
  line.title = line.textContent;
}

/** Keep clean jobs eligible for browser back/forward caching. */
function syncDirtyState(): void {
  const dirty = !savedState || hasUnsavedChanges(state, savedState);
  if (dirty) window.addEventListener('beforeunload', warnBeforeLeaving);
  else window.removeEventListener('beforeunload', warnBeforeLeaving);
  const label = get('projectLoaded');
  const name = projectName ? `Project: ${projectName}` : 'No project open';
  const text = dirty ? `Unsaved changes · ${name}` : name;
  if (label.textContent !== text) label.textContent = text;
  syncStateLine();
  // Every transition this guard sees is also a transition worth a draft, or the
  // end of one: a face switch persists, and a clean job must leave nothing behind.
  autosave?.schedule(draftSource);
}

/** Download name stem: the open project, else the model. */
const downloadStem = (): string => safeStem(projectName ?? fileStem(modelName));

/**
 * Pocketed export cuts each inward insert out of the source, so the 3MF prints
 * without a CAD boolean. Raw leaves the source untouched for slicers that prefer
 * negative parts.
 */
let exportMode: 'pocketed' | 'raw' = 'pocketed';


/** Coalesces preview work to one render per animation frame. */
function queuePreview({ exact = true }: { exact?: boolean } = {}): void {
  if (!current() || !source) return;
  wantExact ||= exact;
  syncHoverGroups();
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    if (viewMode === 'result') return;
    const runExact = wantExact;
    wantExact = false;
    // Draft mode never clips: one cached extrusion moved by a matrix per frame.
    if (draft) {
      if (draftPreview()) return;
      renderPreview(false);
      return;
    }
    if (!runExact) {
      // Cheap path first: rigidly move the cached meshes. Rotation and
      // translation are exact this way; a scale change needs a fresh clip.
      if (transformPreview()) return;
      const now = performance.now();
      if (now - lastClip < CLIP_INTERVAL) return;
      lastClip = now;
    }
    renderPreview(runExact);
    if (!runExact) lastClip = performance.now();
  });
}

/**
 * Draft frames: the cached extrusion of each group, moved by one affine matrix.
 *
 * No manifold call at all, and unlike the clipped path it tolerates scaling, so
 * initial sizing and placement stay at full frame rate.
 */
function draftPreview(): boolean {
  const face = current();
  if (!face || !sourceSolid || !draftMeshes.size) return false;
  // A cluster band is a boolean over several groups, so it cannot be a cached
  // extrusion moved by one matrix: an outlined face takes the clipped path, where
  // the band is rebuilt from the current cluster (spec 0026).
  if (face.groups.some((group) => exportsGroup(group) && hasOutline(group.outline))) return false;
  let visible = 0;
  // Walk the groups' own bands rather than a flattened list: this runs on every
  // drag frame, and placing every contour just to read a cache key is the cost
  // draft mode exists to avoid.
  for (const group of face.groups) {
    if (!exportsGroup(group)) continue;
    const placement = effectivePlacement(group.placement, face.shared);
    for (const band of bandsOf(group)) {
      visible++;
      const id = bandShapeId(group.id, band.layer);
      // Any band whose geometry inputs changed needs a real re-extrusion.
      if (draftShape.get(id) !== bandKey(group, band)) return false;
      const base = draftMeshes.get(id);
      if (!base) return false;
      viewport.setPreviewTransform(id, previewMatrix(base, placement));
    }
  }
  // Removed bands (including the last outline) must not survive a cache hit.
  if (visible !== draftMeshes.size) return false;
  // Handles must follow the artwork they belong to; without this they freeze at
  // the position they had when the extrusions were built.
  viewport.setHandles(handlesFor(activeGroup()));
  return true;
}

/**
 * World matrix placing a cached extrusion (built at `base`) at `placement`.
 *
 * The exact linear part is R(θp) · diag(su, sv) · R(−θb): the base's own rotation
 * has to unwind before the per-axis factors apply, or a stretch after a rotation
 * shears the cached mesh instead of stretching it.
 */
function previewMatrix(base: Placement, placement: Placement): THREE.Matrix4 | null {
  const plane = viewport.planeToWorld();
  const su = placement.scaleX / base.scaleX, sv = placement.scaleY / base.scaleY;
  if (!(su > 0) || !(sv > 0) || !Number.isFinite(su) || !Number.isFinite(sv)) return null;
  const rb = (base.rotation * Math.PI) / 180, rp = (placement.rotation * Math.PI) / 180;
  const cb = Math.cos(rb), sb = Math.sin(rb), cp = Math.cos(rp), sp = Math.sin(rp);
  // The 2×2 of R(θp) · diag(su, sv) · R(−θb).
  const m00 = su * cp * cb + sv * sp * sb;
  const m01 = su * cp * sb - sv * sp * cb;
  const m10 = su * sp * cb - sv * cp * sb;
  const m11 = su * sp * sb + sv * cp * cb;
  const local = new THREE.Matrix4().set(
    m00, m01, 0, placement.x - (base.x * m00 + base.y * m01),
    m10, m11, 0, placement.y - (base.x * m10 + base.y * m11),
    0, 0, 1, 0,
    0, 0, 0, 1,
  );
  // The cached mesh is already in world space (extruded through the face frame),
  // so the plane basis has to cancel on both sides, not wrap it.
  return plane.clone().multiply(local).multiply(plane.clone().invert());
}

/**
 * Moves cached preview meshes when a group changed only by translation, rotation
 * or uniform scale in the face plane: the clipped geometry is then rigidly
 * transformed, which is exact and costs no manifold work. Returns false when the
 * preview needs a real re-clip (no cache yet, or geometry changed).
 */
function transformPreview(): boolean {
  const face = current();
  if (!face || !sourceSolid) return false;
  // Moving one member of a cluster moves the edge the band follows, so a rigid
  // move of the cached meshes would leave the band behind (spec 0026).
  if (face.groups.some((group) => exportsGroup(group) && hasOutline(group.outline))) return false;
  const exported = face.groups.filter(exportsGroup);
  // One cached mesh per band (spec 0025), so the count is bands, not groups.
  const bands = exported.reduce((total, group) => total + (group.underprint ?? []).length + 1, 0);
  if (previewPlacement.size !== bands) return false;
  const plane = viewport.planeToWorld();
  const moved = new THREE.Matrix4();
  for (const group of exported) {
    const cached = previewPlacement.get(group.id);
    if (!cached) return false;
    const next = effectivePlacement(group.placement, face.shared);
    const delta = placementDelta(cached, next);
    if (!delta) return false;
    moved.copy(plane).multiply(delta).multiply(plane.clone().invert());
    // Every band of the group moves with it; they are rigidly placed together.
    for (let layer = 0; layer <= (group.underprint ?? []).length; layer++) {
      const id = bandShapeId(group.id, layer);
      viewport.setPreviewTransform(id, moved.clone());
      previewPlacement.set(id, next);
    }
  }
  viewport.setHandles(handlesFor(activeGroup()));
  return true;
}

/**
 * Face-plane matrix turning `from` into `to`, or null when the preview must be
 * re-clipped. Only rigid moves qualify: a scale change alters the clipped shape.
 */
function placementDelta(from: Placement, to: Placement): THREE.Matrix4 | null {
  if (Math.abs(to.scaleX / from.scaleX - 1) > 1e-9 || Math.abs(to.scaleY / from.scaleY - 1) > 1e-9) return null;
  const radians = ((to.rotation - from.rotation) * Math.PI) / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  return new THREE.Matrix4().set(
    cos, -sin, 0, to.x - (from.x * cos - from.y * sin),
    sin, cos, 0, to.y - (from.x * sin + from.y * cos),
    0, 0, 1, 0,
    0, 0, 0, 1,
  );
}

/** Group whose handles and numeric inputs are active; the first selected one. */
function activeGroup(): Group | null {
  const face = current();
  if (!face) return null;
  return face.groups.find((group) => group.id === face.selectedGroupIds[0]) ?? null;
}

/** The placement the handles and numeric inputs currently edit; null without artwork. */
function activePlacement(): Placement | null {
  const face = current();
  if (!face) return null;
  return groupScope === 'all' ? (face.groups.length ? face.shared : null) : activeGroup()?.placement ?? null;
}

/**
 * The edited placement as it lands on the face. X and Y are typed and shown in
 * face millimetres in both scopes; a group stores them in the shared layer's units.
 */
function onFace(placement: Placement): Placement {
  return groupScope === 'all' ? placement : effectivePlacement(placement, current()!.shared);
}

/**
 * Objects for the placement-size Width/Height display and Fit action (spec 0036).
 *
 * All-groups scope: exported groups only, matching the canvas frame (finding 7 owner
 * decision). Using excluded groups would make the Width/Height numbers disagree with
 * what the frame outlines. Single-group scope: the active group's objects as before.
 */
function scopeObjects(): Pick<Artwork, 'bounds'>[] {
  const face = current();
  if (!face) return [];
  if (groupScope === 'all') return groupsBox(face.groups.filter(exportsGroup), face.shared);
  return activeGroup()?.objects ?? [];
}

/**
 * State for the placement-size control (spec 0036).
 *
 * All-groups scope: shared placement + all objects.
 * Active-group scope: effective placement (shared × group) + group objects.
 */
function readSizeState(): PlacementSizeState {
  const face = current();
  const group = activeGroup();
  if (!face || (groupScope === 'group' && !group)) return { dimensions: { width: 0, height: 0 }, locked: aspectLocked };
  const placement = groupScope === 'all'
    ? face.shared
    : effectivePlacement(group!.placement, face.shared);
  return { dimensions: artworkDimensions(placement, scopeObjects()), locked: aspectLocked };
}

let wheelSeal: ReturnType<typeof setTimeout> | undefined;

/**
 * The click-and-hold group picker. Anchored to the page, not the canvas, so a list
 * near the edge is not clipped.
 */
const picker = createGroupPicker(document.body, (group) => paintColor(state.slots, group));

const viewport = new Viewport(get('view'), {
  onObstacles: sc.setObstacles,
  placement: () => activePlacement(),
  // One hit test for hover, press and the picker (spec 0011, ADR-0020).
  groupsAt: (u, v) => {
    const face = current();
    return face ? groupsAt(face.groups, face.shared, u, v) : [];
  },
  // A click on artwork selects the topmost group; the picker reaches the ones below.
  onSelectGroup: (id, additive) => {
    const face = current();
    if (!face) return;
    const current_ = face.selectedGroupIds;
    applySelection(additive
      ? (current_.includes(id) ? current_.filter((other) => other !== id) : [...current_, id])
      : [id]);
  },
  // In Active-group scope a move-press on artwork makes the pressed group active
  // before the drag is built, so the drag moves what was pressed (spec 0011 AC6).
  // No checkpoint: a press that ends as a click or picker changes nothing, and a
  // drag records its own undo step.
  onPressGroup: (id) => {
    if (groupScope !== 'group') return;
    const face = current();
    if (!face || face.selectedGroupIds[0] === id) return;
    applySelection([id]);
  },
  // First multi-group press: show the one-time discoverable hold hint (spec 0041 D).
  onMultiHit: (_ids, anchor) => { showHoldHint(anchor); },
  // A still press on overlapping artwork offers the groups under it.
  onHold: (ids, anchor) => {
    hideHoldHint();  // hint dismissed when picker opens (spec 0041 D).
    const face = current();
    if (!face) return;
    const rows = ids
      .map((id) => face.groups.find((group) => group.id === id))
      .filter((group): group is Group => Boolean(group));
    if (rows.length < 2) return;
    picker.open(
      rows,
      anchor,
      (id) => applySelection([id]),
      // Hovering a row only outlines it; it must not select, or Escape would leave
      // the selection changed by a menu the user cancelled.
      (id) => viewport.setHoverOutline(id),
      // The current ranks, so a row the user already has chosen can say so. The
      // active id comes from `activeGroup()`, the same source the handles and the
      // Placement fields read, so the menu cannot disagree with the model about
      // which group is primary.
      activeGroup()?.id ?? null,
      face.selectedGroupIds,
    );
  },
  onFacePicked: (faceIndex, claimed) => pickFace(faceIndex, claimed),
  onClickEmptyFace: () => clearSelection(),
  onDrag: (delta) => {
    hideHoldHint();  // drag starts: dismiss hint (spec 0041 D).
    const placement = activePlacement();
    if (!placement) return;
    checkpoint('drag');
    if (delta.handle === 'scale') {
      const factor = delta.scaleFactor / lastScaleFactor;
      lastScaleFactor = delta.scaleFactor;
      if (factor > 0 && Number.isFinite(factor)) {
        // Scale about the handle's centre so the artwork grows in place instead
        // of sliding toward the SVG origin. A corner scales both axes; Alt on an
        // edge stretches only the axis the edge runs along (spec 0008).
        const face = current();
        const shared = face?.shared ?? defaultPlacement();
        const layer = groupScope === 'all' ? 'shared' : 'group';
        const centre = handlesFor(activeGroup())?.center;
        if (delta.axis !== 'y') placement.scaleX = resizedScale(placement.scaleX, placement.scaleX * factor);
        if (delta.axis !== 'x') placement.scaleY = resizedScale(placement.scaleY, placement.scaleY * factor);
        const moved = handlesFor(activeGroup())?.center;
        if (centre && moved) {
          // Keep the artwork's centre still while it grows, in the layer's units.
          const [dx, dy] = toLayerUnits(shared, layer, centre[0] - moved[0], centre[1] - moved[1]);
          placement.x += dx;
          placement.y += dy;
        }
      }
    } else if (delta.drot) {
      placement.rotation += delta.drot * DEG;
    } else if (delta.du || delta.dv) {
      // Pointer deltas are face-plane millimetres; the edited layer may not be.
      const face = current();
      const [dx, dy] = toLayerUnits(face?.shared ?? defaultPlacement(), groupScope === 'all' ? 'shared' : 'group', delta.du, delta.dv);
      placement.x += dx;
      placement.y += dy;
    }
    syncTransformInputs();
    updateHandleSummary();
    queuePreview({ exact: false });
  },
  onDragEnd: () => { lastScaleFactor = 1; seal(); queuePreview(); },
  onScale: (factor) => {
    const placement = activePlacement();
    if (!placement) return;
    // A wheel gesture is many events; it becomes one undo step once it pauses.
    checkpoint('wheel');
    clearTimeout(wheelSeal);
    wheelSeal = setTimeout(seal, 400);
    placement.scaleX = resizedScale(placement.scaleX, placement.scaleX * factor);
    placement.scaleY = resizedScale(placement.scaleY, placement.scaleY * factor);
    syncTransformInputs();
    updateHandleSummary();
    queuePreview({ exact: false });
  },
});

// A press always starts a new edit: a drag too short to count as one still must
// not merge into the next.
get('view').addEventListener('pointerdown', seal);

/**
 * Extrusions cached for draft mode, keyed by band id (a group's insert or one of
 * its underprint layers), with the placement they were built at so a frame only
 * needs one matrix multiply.
 */
const draftMeshes = new Map<string, Placement>();
/**
 * The geometry each cached draft mesh was extruded with: its depth, clearance,
 * offset and direction.
 *
 * A draft mesh is only reusable while those match: the placement matrix can move
 * it, but depth, offset and direction change the geometry, so a stale cache drew an
 * inward group as the outward block it used to be — or a layer where the insert is.
 */
const draftShape = new Map<string, string>();
const shapeKey = (art: ExportGroup): string =>
  `${art.depth}:${art.clearance}:${art.offset}:${art.direction}:${state.slots[printSlot(art) - 1].color}`;
/** The same key from a group's own band, so a draft frame needs no flattening pass. */
const bandKey = (group: Group, band: Band): string =>
  `${band.length}:${group.clearance}:${band.offset}:${directionOf(group.depth)}:${state.slots[(band.layer ? group.underprint[band.layer - 1] : group).slot! - 1].color}`;

/** How many preview rebuilds have run. Hover and selection must not move it. */
let previewBuilds = 0;

function renderPreview(exact: boolean): void {
  const face = current();
  if (!face || !source) return;
  previewBuilds++;
  // One entry per band (spec 0025): a layered group draws its insert and each
  // base layer in its own colour, so the stack is judged before Generate.
  const flat = flattenGroups(face.groups, face.shared);
  let planned: typeof flat;
  const errors: string[] = [];
  try {
    // One band per cluster of touching groups, planned in the face plane before
    // any clip, so a band and the bodies it wraps share one edge (spec 0026).
    planned = planOutlines(flat).bodies;
  } catch (err) {
    errors.push(`Outline: ${String(err)}`);
    planned = flat;
  }
  draftMeshes.clear();
  draftShape.clear();
  const target = faceTarget(source, face);
  const shapes = planned.map((art) => {
    try {
      const shape = previewArtwork(manifoldKernel(), sourceSolid!, face.frame, target.contours, art, {
        exact, draft, owningBody: target.body !== undefined,
      });
      if (!shape) return null;
      if (draft) {
        draftMeshes.set(art.id, effectivePlacement(art.group.placement, face.shared));
        draftShape.set(art.id, shapeKey(art));
      }
      return { id: art.id, owner: art.group.id, color: state.slots[printSlot(art) - 1].color, mesh: shape.mesh, outside: shape.outside };
    } catch (err) {
      errors.push(`${art.name}: ${String(err)}`);
      return null;
    }
  }).filter((shape): shape is NonNullable<typeof shape> => shape !== null);
  if (errors.length) statusError('preview', errors.join(' '));
  else sc.clearError('preview');
  viewport.setPreview(shapes, activeGroup()?.id ?? null);
  previewPlacement.clear();
  for (const art of flat) previewPlacement.set(art.id, effectivePlacement(art.group.placement, face.shared));
  viewport.setHighlightVisible(!shapes.length);
  viewport.setHandles(handlesFor(activeGroup()));
  syncHoverGroups();
}

/**
 * Corner/centre/ring geometry for a group, in face-plane millimetres.
 *
 * Scope "all" draws one box around every group, so the whole artwork can be
 * moved, rotated or scaled together; scope "group" boxes only the active group.
 */
function handlesFor(group: Group | null): TransformHandles | null {
  if (viewMode === 'result') return null;
  const face = current();
  if (!face) return null;
  if (groupScope === 'all') {
    const exported = face.groups.filter(exportsGroup);
    if (!exported.length) return null;
    const { min, max } = placedBounds(exported, face.shared);
    if (!Number.isFinite(min[0])) return null;
    const corners: [number, number][] = [min, [max[0], min[1]], max, [min[0], max[1]]];
    const center: [number, number] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
    return { id: 'all', color: paintColor(state.slots, group ?? exported[0]), center, corners };
  }
  if (!group || !exportsGroup(group)) return null;
  const { min, max } = localBounds(group);
  if (!Number.isFinite(min[0])) return null;
  const placement = effectivePlacement(group.placement, face.shared);
  const place = (point: Vec2) => placeContour([point], placement)[0];
  const corners = [place(min), place([max[0], min[1]]), place(max), place([min[0], max[1]])];
  const center = place([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]);
  return { id: group.id, color: paintColor(state.slots, group), center, corners };
}

/* ---------- numeric transform inputs ---------- */

/** Exclusion takes precedence: a hidden zero is one skipped target, not two. */
function depthScopeText(groups: Group[], result = false): string {
  let excluded = 0, hidden = 0;
  const skipped: string[] = [];
  for (const group of groups) {
    if (group.depth === 0) excluded++;
    else if (!group.visible) hidden++;
    else continue;
    if (result) skipped.push(`${group.name} (${group.depth === 0 ? 'excluded' : 'hidden'})`);
  }
  const breakdown = [excluded && `${excluded} excluded`, hidden && `${hidden} hidden`].filter(Boolean).join(', ');
  const targets = `${groups.length - excluded - hidden} of ${groups.length}`;
  return targets + (result ? ` group${groups.length === 1 ? '' : 's'}` : '')
    + (breakdown ? ` · ${breakdown}` : '') + (skipped.length ? `. Skipped: ${skipped.join(', ')}` : '');
}

function syncTransformInputs(): void {
  const label = get('transformFor');
  const face = current();
  const noSelection = face !== null && face.groups.length > 0 && face.selectedGroupIds.length === 0;
  const needsSelection = noSelection && groupScope === 'group';
  get('placementHint').hidden = !needsSelection;
  // Draft preview stays usable without a selection; only the group's own fields go.
  get('placementControls').classList.toggle('needs-selection', needsSelection);
  get<HTMLButtonElement>('reset').disabled = needsSelection;
  // Placement shows the same line in Active-group scope, so say it once.
  get('selectionHint').hidden = !noSelection || needsSelection;
  const group = activeGroup();
  const placement = activePlacement();
  if (!placement || (groupScope === 'group' && !group)) {
    label.textContent = '';
    for (const id of ['x', 'y', 'rotation', 'scaleX', 'scaleY', 'depth']) get<HTMLInputElement>(id).value = '';
    for (const id of ['xScope', 'yScope', 'rotationScope', 'scaleXScope', 'scaleYScope', 'depthScope']) get(id).textContent = '';
    sizeControl?.sync(readSizeState());
    return;
  }
  label.textContent = groupScope === 'all' ? '· all groups' : `· ${group!.name}`;
  const groups = current()!.groups;
  const totalGroups = groups.length;
  get('depthScope').textContent = groupScope === 'all' ? depthScopeText(groups) : group!.name;
  // Transform fields show the same scope tag (all vs single-group).
  const xyScopeTag = groupScope !== 'all' ? group!.name : totalGroups > 1 ? `all ${totalGroups}` : '';
  for (const id of ['xScope', 'yScope', 'rotationScope', 'scaleXScope', 'scaleYScope']) get(id).textContent = xyScopeTag;
  const at = onFace(placement);
  for (const axis of ['x', 'y'] as const) {
    // Converting to the stored units and back leaves noise that would read -0.00.
    get<HTMLInputElement>(axis).value = formatField(Math.abs(at[axis]) < 1e-4 ? 0 : at[axis], getPreferences().units);
  }
  get<HTMLInputElement>('rotation').value = placement.rotation.toFixed(1);
  get<HTMLInputElement>('scaleX').value = (placement.scaleX * 100).toFixed(1);
  get<HTMLInputElement>('scaleY').value = (placement.scaleY * 100).toFixed(1);
  placementDepthEntry.sync();
  sizeControl?.sync(readSizeState());
}

/**
 * Reads a numeric field, returning null when it holds nothing usable: blank (the
 * user cleared it to type a new number) or a value the field cannot take. A null
 * leaves the state alone, so clearing a field never silently zeroes the group.
 */
function numberField(id: string, { positive = false, min }: { positive?: boolean; min?: number } = {}): number | null {
  const raw = get<HTMLInputElement>(id).value.trim();
  if (raw === '') return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || (positive && value <= 0) || (min !== undefined && value < min)) return null;
  return value;
}

function applyTransformInputs(field: string): void {
  const placement = activePlacement();
  if (!placement) return;
  const value = numberField(field, { positive: field === 'scaleX' || field === 'scaleY' });
  if (value === null) return;
  if (field === 'x' || field === 'y') {
    const at = onFace(placement);
    const next = toMillimetres(value, getPreferences().units);
    if (at[field] === next) return;
    checkpoint(`field:${field}`);
    if (groupScope === 'all') placement[field] = next;
    else {
      // A turned shared layer mixes the axes, so both stored offsets change.
      const { x, y } = relativePlacement({ ...at, [field]: next }, current()!.shared);
      placement.x = x;
      placement.y = y;
    }
  } else {
    const next = field === 'scaleX' || field === 'scaleY' ? resizedScale(placement[field], value / 100) : value;
    const key = field as keyof Placement;
    if (placement[key] === next) return;
    checkpoint(`field:${field}`);
    placement[key] = next;
  }
  updateHandleSummary();
  renderGroups();
  queuePreview();
}

/** Form changes persist with the group but don't change meshes or consume a
 * geometry undo step. A snapshot restores the form in effect at that edit. */
function chooseDepthForm(group: Group, form: DepthForm): void {
  if (depthDisplay(group).form === form) return;
  setDepthForm(group, form);
  syncDirtyState();
  syncTransformInputs();
  renderGroups();
  refreshWallWarnings();
}

/**
 * The group whose depth, form and layer height the Placement panel shows and edits:
 * the first exported group in All groups, otherwise the active group (finding 7).
 */
function panelDepthGroup(): Group | null {
  const exported = groupScope === 'all' ? current()?.groups.find(exportsGroup) : undefined;
  return exported ?? activeGroup();
}

const placementDepthEntry = createDepthEntry(
  () => {
    const { layerHeight, units } = getPreferences();
    const group = panelDepthGroup();
    if (!group) return { display: { form: 'distance', height: layerHeight }, depth: 0, distanceText: '' };
    const display = depthDisplay(group);
    // Exported groups that differ have no one depth to show.
    if (groupScope === 'all' && current()!.groups.some((other) => exportsGroup(other) && !sameDepth(other.depth, group.depth))) {
      return { display, depth: 0, distanceText: '', placeholder: 'Mixed' };
    }
    return { display, depth: group.depth, distanceText: formatField(group.depth, units) };
  },
  {
    onForm: (form) => {
      const group = panelDepthGroup();
      if (group) chooseDepthForm(group, form);
    },
    onHeight: (height) => {
      const group = panelDepthGroup();
      if (!group || depthDisplay(group).height === height) return;
      checkpoint();
      group.depthForm = 'printer-layers';
      group.layerHeight = height;
      renderGroups();
      refreshWallWarnings();
    },
    // Count is signed: negative = inward, positive = outward (spec 0042 §2).
    onCount: (count) => {
      const group = panelDepthGroup();
      if (group) setPanelDepth(count * depthDisplay(group).height);
    },
    onDistance: (depth) => setPanelDepth(depth),
    onSnap: () => {
      const group = panelDepthGroup();
      if (group) setPanelDepth(snapToLayers(group.depth, depthDisplay(group).height));
    },
  },
  { depth: 'depth', height: 'depthHeight', count: 'depthCount' },
  { allowNegativeCount: true },
);
get('placementDepth').append(placementDepthEntry.element);
placementDepthEntry.sync();

/* ---------- physical size control (spec 0036) ---------- */

sizeControl = createPlacementSizeControl(readSizeState, {
  onWidth(mm: number): void {
    const face = current();
    const group = activeGroup();
    if (!face || (groupScope === 'group' && !group)) return;
    const placement = groupScope === 'all' ? face.shared : effectivePlacement(group!.placement, face.shared);
    const r = groupScope === 'all'
      ? sizeGroups(placement, face.groups.filter(exportsGroup), 0, mm, aspectLocked)
      : widthToScale(group!.objects, mm, placement.scaleX, placement.scaleY, aspectLocked);
    if (!r || (r.scaleX === placement.scaleX && r.scaleY === placement.scaleY)) return;
    checkpoint('field:width');
    if (groupScope === 'all') {
      face.shared.scaleX = r.scaleX;
      face.shared.scaleY = r.scaleY;
    } else {
      const eff = relativePlacement({ ...placement, scaleX: r.scaleX, scaleY: r.scaleY }, face.shared);
      group!.placement.scaleX = eff.scaleX;
      group!.placement.scaleY = eff.scaleY;
    }
    syncTransformInputs();
    updateHandleSummary();
    renderGroups();
    queuePreview();
  },
  onHeight(mm: number): void {
    const face = current();
    const group = activeGroup();
    if (!face || (groupScope === 'group' && !group)) return;
    const placement = groupScope === 'all' ? face.shared : effectivePlacement(group!.placement, face.shared);
    const r = groupScope === 'all'
      ? sizeGroups(placement, face.groups.filter(exportsGroup), 1, mm, aspectLocked)
      : heightToScale(group!.objects, mm, placement.scaleX, placement.scaleY, aspectLocked);
    if (!r || (r.scaleX === placement.scaleX && r.scaleY === placement.scaleY)) return;
    checkpoint('field:height');
    if (groupScope === 'all') {
      face.shared.scaleX = r.scaleX;
      face.shared.scaleY = r.scaleY;
    } else {
      const eff = relativePlacement({ ...placement, scaleX: r.scaleX, scaleY: r.scaleY }, face.shared);
      group!.placement.scaleX = eff.scaleX;
      group!.placement.scaleY = eff.scaleY;
    }
    syncTransformInputs();
    updateHandleSummary();
    renderGroups();
    queuePreview();
  },
  onLockChange(locked: boolean): void {
    aspectLocked = locked;
  },
  onFit(): void {
    const face = current();
    const group = activeGroup();
    if (!face || (groupScope === 'group' && !group)) return;
    const faceContours = contoursBounds(face.contours);
    const fb = { width: faceContours.max[0] - faceContours.min[0], height: faceContours.max[1] - faceContours.min[1] };
    if (groupScope === 'all') {
      const next = fitGroups(face.shared, face.groups.filter(exportsGroup), fb);
      if (next === face.shared) return;
      checkpoint('fit');
      face.shared.scaleX = next.scaleX; face.shared.scaleY = next.scaleY;
      face.shared.x = next.x; face.shared.y = next.y;
    } else {
      const effective = effectivePlacement(group!.placement, face.shared);
      const next = fitAndCenter(effective, scopeObjects(), fb);
      if (next === effective) return;
      checkpoint('fit');
      const rel = relativePlacement(next, face.shared);
      group!.placement.x = rel.x; group!.placement.y = rel.y;
      group!.placement.scaleX = rel.scaleX; group!.placement.scaleY = rel.scaleY;
    }
    syncTransformInputs();
    updateHandleSummary();
    renderGroups();
    queuePreview();
  },
  onCenter(): void {
    const face = current();
    const group = activeGroup();
    if (!face || (groupScope === 'group' && !group)) return;
    if (groupScope === 'all') {
      const next = centerGroups(face.shared, face.groups.filter(exportsGroup));
      // Six decimals is what a project stores: nothing to do after Fit, even reopened.
      if (Math.abs(next.x - face.shared.x) < 1e-6 && Math.abs(next.y - face.shared.y) < 1e-6) return;
      checkpoint('centre');
      face.shared.x = next.x; face.shared.y = next.y;
    } else {
      const effective = effectivePlacement(group!.placement, face.shared);
      if (effective.x === 0 && effective.y === 0) return;
      checkpoint('centre');
      const rel = relativePlacement(centerPlacement(effective), face.shared);
      group!.placement.x = rel.x; group!.placement.y = rel.y;
    }
    syncTransformInputs();
    updateHandleSummary();
    renderGroups();
    queuePreview();
  },
});
get('placementControls').append(sizeControl.element);

function setPanelDepth(depth: number): void {
  const group = activeGroup();
  const face = current();
  if (!face || Math.abs(depth) > 100) return;
  if (groupScope === 'all') {
    // Describe eligibility before zeroing; repaint the live tag afterwards.
    const targets = face.groups.filter(exportsGroup);
    const result = depthScopeText(face.groups, true);
    if (!targets.length) {
      status(`Depth unchanged for ${result}.`);
      return;
    }
    const display = depthDisplay(targets[0]);
    const byCount = display.form === 'printer-layers';
    const units = getPreferences().units;
    const layers = byCount ? `${layerText(depth, display.height)} ${unitSuffix(units)} = ` : '';
    // A count authors the same ruler on each target. A distance doesn't
    // replace their rulers, and zero snapshots each target's own form.
    if (targets.every((target) => target.depth === depth && (!byCount
      || (target.depthForm === display.form && target.layerHeight === display.height)))) return;
    checkpoint();
    for (const target of targets) setGroupDepth(target, depth, byCount ? display : undefined);
    status(`Depth ${layers}${formatField(depth, units)} ${unitSuffix(units)} for ${result}.`);
  } else {
    if (!group || group.depth === depth) return;
    checkpoint();
    setGroupDepth(group, depth);
    status(`${group.name}: ${depth === 0 ? 'excluded from export' : depthStatus(group)}.`);
  }
  refreshWallWarnings();
  syncTransformInputs();
  renderGroups();
  queuePreview();
}

for (const id of ['x', 'y', 'rotation', 'scaleX', 'scaleY']) {
  get<HTMLInputElement>(id).addEventListener('input', () => applyTransformInputs(id));
  get<HTMLInputElement>(id).addEventListener('change', () => {
    seal();
    // A rejected or half-typed value is still in the box; show what the depth
    // actually holds rather than a number nothing accepted. An empty box is the
    // user clearing it to type, not a depth of zero.
    syncTransformInputs();
  });
}

/** Live copy of the active transform in its group row, so rows read at a glance. */
function updateHandleSummary(): void {
  const group = activeGroup();
  if (!group) return;
  const row = get('groups').querySelector<HTMLElement>(`[data-id="${group.id}"] .summaryText`);
  if (row) row.textContent = transformSummary(group, current()!.shared);
}

/**
 * Applies a selection change without rebuilding any geometry.
 *
 * A row click or a pick on the model only changes which group is active, so the
 * handles, the ghost and the tint move and nothing is re-clipped. Routing this
 * through queuePreview re-ran previewArtwork per group, a manifold clip when draft
 * preview is off, just to move a box (spec 0011).
 */
function applySelection(ids: string[]): void {
  const face = current();
  if (!face) return;
  face.selectedGroupIds = ids;
  // The overlays read the same answer the rows and the handles do, so the model and
  // the list can never disagree about which group is active and which are merely
  // also selected.
  syncSelection();
  renderGroups();
  syncTransformInputs();
  updateHandleSummary();
  const explicit = activeGroup();
  viewport.setHandles(handlesFor(explicit));
  viewport.setGhost(explicit?.id ?? null);
  // A selection from a row click or the picker ends that UI's hover; the canvas
  // pointer re-resolves on its next move. Selection is not a geometry change, so
  // nothing is re-clipped here (spec 0011 AC3).
  if (!picker.isOpen()) viewport.setHoverOutline(null);
  syncHoverGroups();
}

/**
 * Clears the group selection on the active face without recording an undo step or
 * marking the project unsaved (Escape or click-on-empty-canvas pattern).
 *
 * The active face remains selected. Project content and generated geometry are unchanged.
 */
function clearSelection(): void {
  const face = current();
  if (!face || !face.selectedGroupIds.length) return;
  applySelection([]);
}

/**
 * Hands the viewport the active face's groups and shared placement, so hover can
 * draw an outlined group's placed footprint without rebuilding any geometry
 * (spec 0011). Called wherever the face, its groups or its scope can change.
 */
function syncHoverGroups(): void {
  const face = current();
  // In All-groups scope a drag moves every group, so hover tints them all and
  // the outline marks the one a click would select (spec 0011).
  if (face && source) viewport.setHoverGroups(face.groups, face.shared, groupScope === 'all');
  syncSelection();
}

/**
 * Hands the viewport the current selection in the two ranks it draws.
 *
 * When nothing is selected no active outline is drawn.
 */
function syncSelection(): void {
  const face = current();
  const active = face && face.selectedGroupIds.length ? activeGroup() : null;
  viewport.setSelection(active?.id ?? null, face ? face.selectedGroupIds.filter((id) => id !== active?.id) : []);
}

/* ---------- faces UI ---------- */

/**
 * Copies the layout from the named face into the session clipboard (spec 0014).
 * Non-destructive: no undo step, clipboard persists across undos.
 */
function copyLayout(faceId: string): void {
  const face = state.faces.find((f) => f.id === faceId);
  if (!face || !face.groups.length) {
    statusError('copy', 'Copy layout: no groups on this face.');
    return;
  }
  layoutClipboard = captureLayout(face);
  renderFaces();
  success('copy', `Copied layout from ${face.label} (${face.groups.length} group${face.groups.length === 1 ? '' : 's'}).`);
}

/**
 * Pastes the clipboard layout onto the named face, optionally mirrored (spec 0014).
 * Records one undo step.
 */
function applyLayout(faceId: string, mirror?: 'x' | 'y'): void {
  if (!layoutClipboard) { statusError('paste', 'Paste layout: copy a layout first.'); return; }
  const face = state.faces.find((f) => f.id === faceId);
  if (!face) return;
  if (!face.groups.length) {
    statusError('paste', `${face.label} has no groups to paste onto.`);
    return;
  }
  checkpoint();
  const matched = pasteLayout(face, layoutClipboard, mirror);
  const unmatched = layoutClipboard.groups
    .map((entry) => entry.name)
    .filter((name) => !face.groups.some((group) => group.name === name));
  const mirrorNote = mirror ? ` Layout mirrored on ${mirror.toUpperCase()}.` : '';
  const unmatchedNote = unmatched.length ? ` Not found on ${face.label}: ${unmatched.join(', ')}.` : '';
  success('paste', `Pasted layout onto ${face.label}: ${matched} of ${layoutClipboard.groups.length} groups matched by name.${mirrorNote}${unmatchedNote}`);
  if (face.id === state.activeFaceId) showActiveFace({ frame: false });
  else renderFaces();
  queuePreview();
}

function bodyLabel(face: FaceWork): string {
  const { byTriangle, meshes } = sourceBodies(source!);
  return `Body ${byTriangle[face.triangles[0]] + 1} of ${meshes.length}`;
}

/** Every SVG on a face, as a phrase: "a.svg, b.svg and c.svg". */
function artworkNames(face: FaceWork): string {
  return new Intl.ListFormat('en-GB').format(face.artworks.map((artwork) => artwork.name));
}

function applyArtwork(targetId: string, mirror?: 'x' | 'y'): void {
  let copy;
  try {
    copy = prepareArtworkCopy(state, targetId, mirror);
  } catch (error) {
    statusError('apply', error instanceof Error ? error.message : String(error));
    return;
  }
  const { target, replacement, count, recoloured } = copy;
  // Capture what will be replaced before mutating the target (0044 F12/F13).
  const replacedArtwork = artworkNames(target);
  const src = current()!;
  const sourceArtwork = src.artworks.length === 1 ? src.artworks[0].name : `${src.artworks.length} SVGs`;
  checkpoint();
  Object.assign(target, replacement);
  showActiveFace({ frame: false });
  const mirrorNote = mirror ? `, layout mirrored on ${mirror.toUpperCase()}` : '';
  let msg: string;
  if (replacedArtwork) {
    msg = `Replaced ${replacedArtwork} on ${target.label} with ${sourceArtwork}${mirrorNote}.`;
    for (const name of recoloured) msg += ` "${name}" keeps ${target.label}'s colour.`;
    msg += ' Undo to restore.';
  } else {
    msg = `Applied artwork to ${target.label}: ${count} group${count === 1 ? '' : 's'}${mirrorNote}. Undo to restore.`;
  }
  success('apply', msg);
}

function renderFaces(): void {
  const list = get('faces');
  const count = state.faces.length;
  get('facesCount').textContent = count > 0 ? `(${count})` : '';
  list.replaceChildren();
  if (!state.faces.length) {
    // The picker already names the missing model; do not repeat it in a closed Faces section.
    list.innerHTML = source ? '<p class="hint inline-notice">Click a flat face on the model to add it.</p>' : '';
    return;
  }
  // AC6, AC7 (spec 0045): show SVG object count, hide body row for single-body models.
  const multiBody = source ? sourceBodies(source).meshes.length > 1 : false;
  for (const face of state.faces) {
    const active = face.id === state.activeFaceId;
    const row = document.createElement('div');
    row.className = `face${active ? ' active' : ''}`;
    row.dataset.id = face.id;
    row.tabIndex = -1;
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', face.label);
    const hasGroups = face.groups.length > 0;
    const canPaste = layoutClipboard !== null;
    const faceObjs = face.groups.reduce((sum, g) => sum + g.objects.length, 0);
    row.innerHTML = `
      <input class="label" type="text" aria-label="Face label">
      <span class="count">${faceObjs} object${faceObjs === 1 ? '' : 's'}</span>
      <button class="activate" type="button"${active ? ' disabled' : ''}>${active ? 'Active' : 'Edit'}</button>
      <button class="delete" type="button" title="Delete face and its artwork">Delete</button>
      ${multiBody ? `<label class="toggle body-scope"><input type="checkbox"> Clip to owning body <span class="count">${bodyLabel(face)}</span></label>` : ''}
      <details class="layout-row">
        <summary>Layout actions</summary>
        <div>
          <button class="copy-layout" type="button" title="Copy layout from this face (Ctrl/⌘+Shift+C on the active face)"${hasGroups ? '' : ' disabled'}>Copy layout</button>
          <button class="paste-layout" type="button" title="${canPaste ? 'Paste layout onto this face (Ctrl/⌘+Shift+V on the active face)' : 'Copy a layout first'}"${canPaste ? '' : ' disabled'}>Paste layout</button>
          <button class="paste-mirror" type="button" title="${canPaste ? 'Paste layout mirrored on X (Ctrl/⌘+Shift+M on the active face)' : 'Copy a layout first'}"${canPaste ? '' : ' disabled'}>Paste + Mirror X</button>
          <button class="paste-mirror-y" type="button" title="${canPaste ? 'Paste layout mirrored on Y' : 'Copy a layout first'}"${canPaste ? '' : ' disabled'}>Paste + Mirror Y</button>
        </div>
      </details>`;
    const scope = row.querySelector<HTMLInputElement>('.body-scope input');
    if (scope) {
      scope.checked = face.scope === 'owning-body';
      scope.onchange = () => {
        checkpoint();
        face.scope = scope.checked ? 'owning-body' : 'whole-source';
        showActiveFace({ frame: false });
        refreshWallWarnings();
        status(`${face.label}: clipping to ${scope.checked ? bodyLabel(face) : 'the whole source'}. Generate bodies to export.`);
      };
    }
    // Apply artwork to another face (spec 0033): visible when active face has artwork and there are other faces.
    if (active && face.artworks.length > 0 && state.faces.length > 1) {
      const actions = row.querySelector('.layout-row')!;
      actions.insertAdjacentHTML('beforeend', `
        <label>Apply artwork to
          <select class="artwork-target"><option value="">Choose another face</option></select>
        </label>
        <div>
          <button type="button" class="apply-artwork" disabled>Apply as-is</button>
          <button type="button" class="apply-mirror-x" disabled>Apply + Mirror X</button>
          <button type="button" class="apply-mirror-y" title="Apply artwork mirrored on Y (Ctrl/⌘+Shift+Y)" disabled>Apply + Mirror Y</button>
        </div>
        <p class="apply-artwork-hint hint">Replaces the other face's SVGs and groups. Keeps its colours and typed text.</p>`);
      const artTarget = actions.querySelector<HTMLSelectElement>('.artwork-target')!;
      const applyHint = actions.querySelector<HTMLElement>('.apply-artwork-hint')!;
      for (const other of state.faces) {
        if (other !== face) artTarget.add(new Option(`${other.label} (${other.groups.length} group${other.groups.length === 1 ? '' : 's'})`, other.id));
      }
      const applyPlain = actions.querySelector<HTMLButtonElement>('.apply-artwork')!;
      const applyX = actions.querySelector<HTMLButtonElement>('.apply-mirror-x')!;
      const applyY = actions.querySelector<HTMLButtonElement>('.apply-mirror-y')!;
      artTarget.onchange = () => {
        applyPlain.disabled = applyX.disabled = applyY.disabled = !artTarget.value;
        // 0044 F12/F13: once a target is chosen, name what will be replaced.
        if (!artTarget.value) {
          applyHint.textContent = "Replaces the other face's SVGs and groups. Keeps its colours and typed text.";
        } else {
          const targetFace = state.faces.find((f) => f.id === artTarget.value)!;
          // Apply refuses an empty face. Any other face without an SVG holds only typed text, which Apply keeps.
          applyHint.textContent = !targetFace.groups.length
            ? `${targetFace.label} is empty. Add artwork or text to it before you apply.`
            : targetFace.artworks.length > 0
            ? `Replaces ${artworkNames(targetFace)} on ${targetFace.label}. Keeps ${targetFace.label} colours${targetFace.texts.length > 0 ? ' and typed text' : ''}.`
            : `Adds this artwork to ${targetFace.label}. Keeps ${targetFace.label} typed text.`;
        }
      };
      applyPlain.onclick = () => applyArtwork(artTarget.value);
      applyX.onclick = () => applyArtwork(artTarget.value, 'x');
      applyY.onclick = () => applyArtwork(artTarget.value, 'y');
    }
    const label = row.querySelector<HTMLInputElement>('.label')!;
    label.value = face.label;
    label.onchange = () => {
      const next = label.value.trim();
      if (!next || next === face.label) { label.value = face.label; return; }
      checkpoint();
      face.label = next;
      renderFaces();
      syncOpenState(); // update svgFaceCount with new face label
    };
    row.querySelector<HTMLButtonElement>('.activate')!.onclick = () => {
      activateFace(face.id);
      // Edit was replaced by a disabled button. Keep focus on its row rather
      // than entering rename mode and swallowing Undo or layout shortcuts.
      list.querySelector<HTMLElement>('.face.active')?.focus({ preventScroll: true });
    };
    row.querySelector<HTMLButtonElement>('.copy-layout')!.onclick = () => copyLayout(face.id);
    row.querySelector<HTMLButtonElement>('.paste-layout')!.onclick = () => applyLayout(face.id);
    row.querySelector<HTMLButtonElement>('.paste-mirror')!.onclick = () => applyLayout(face.id, 'x');
    row.querySelector<HTMLButtonElement>('.paste-mirror-y')!.onclick = () => applyLayout(face.id, 'y');
    row.querySelector<HTMLButtonElement>('.delete')!.onclick = () => {
      checkpoint();
      removeFace(state, face.id);
      showActiveFace();

      status(`Deleted ${face.label}${face.groups.length ? ` and its ${face.groups.length} group${face.groups.length === 1 ? '' : 's'}` : ''}.`);
    };
    list.appendChild(row);
  }
}

/** Switches the preview, handles, inputs and group list to another listed face. */
function activateFace(id: string): void {
  if (id === state.activeFaceId && viewMode !== 'result') {
    // Picking the face you are already editing is a no-op, but silence reads as
    // a broken click; say where you already are.
    const face = current();
    if (face) status(`${face.label} is already active (${bodyLabel(face)}): ${face.groups.length ? `${face.groups.length} groups from ${face.artworks.map((a) => a.name).join(', ') || 'artwork'}` : 'load artwork for it'}.`);
    return;
  }
  state.activeFaceId = id;
  invalidate();
  showActiveFace();

  const face = current()!;
  status(`${face.label} active (${bodyLabel(face)}): ${face.groups.length ? `${face.groups.length} groups from ${face.artworks.map((a) => a.name).join(', ') || 'artwork'}` : 'load artwork for it'}.`);
}

/**
 * Redraws everything that depends on which face is active: the highlighted face,
 * the camera, the cached previews (they belong to the previous face), inputs and
 * lists. Also the full refresh after an undo or a project open.
 */
function showActiveFace({ frame = true }: { frame?: boolean } = {}): void {
  // A face switch always returns to placement mode (spec 0013): result bodies
  // belong to a previous generate and are stale the moment the authoring context
  // changes. exitResultView() is a no-op when already in placement mode.
  exitResultView();
  const face = current();
  const mesh = face && source ? faceTarget(source, face).mesh : null;
  if (mesh !== previewSource) {
    sourceSolid?.delete();
    sourceSolid = mesh && kernelModuleReady() ? solidFromMesh(manifoldKernel(), mesh) : null;
    previewSource = mesh;
  }
  draftMeshes.clear(); draftShape.clear();
  previewPlacement.clear();
  viewport.setFace(face, source ?? undefined);
  syncHoverGroups();
  // With a face, the next preview frame replaces the shapes; without one nothing would.
  if (!face) viewport.setPreview([]);
  if (face && frame) viewport.frameFace(face);
  get<HTMLInputElement>('svg').disabled = !face;
  // Artwork belongs to a face, typed or imported.
  for (const id of ['textValue', 'textFont', 'textSize', 'textSpacing', 'textAlign', 'addText']) get<HTMLInputElement>(id).disabled = !face;
  // Before the lists are redrawn: that drops the focused button, and a section holding focus must not fold.
  syncGuidedSections();
  renderArtworkList();
  syncTransformInputs();
  syncOpenState();
  renderFaces();
  renderGroups();
  queuePreview();
}

/* ---------- groups UI ---------- */

/**
 * The active face's clusters, for the group cards: an outline edits the whole
 * shape it belongs to, so a card must say which groups share one (spec 0026).
 *
 * Returns an empty array until the boolean kernel is ready, which happens once
 * per session; the rows re-render after it is, and the preview already waits.
 */
function clustersOf(face: FaceWork): Group[][] {
  if (!kernelModuleReady()) return [];
  // Inserts only: an underprint layer has its group's footprint, so it adds
  // nothing to a shape (spec 0025's ADR-0026).
  const inserts = flattenGroups(face.groups, face.shared).filter((art) => art.layer === 0);
  try {
    return outlineClusters(inserts).map((cluster) => cluster.map((art) => art.group));
  } catch {
    // A degenerate clearance is reported by the preview; the cards then name no neighbours.
    return [];
  }
}

const colors = createColorControls(get('bulkColors'), get('view'), {
  workspace: () => state, clusters: clustersOf, checkpoint, status, statusError, clearError: sc.clearError,
  // The slot lists wait for the end of a swatch drag.
  seal: () => { seal(); renderGroups(); },
  pointAt: (x, y) => viewport.facePointAt(x, y),
  showPlacement: () => {
    picker.close();
    if (viewMode === 'result') { exitResultView(); queuePreview(); }
  },
  refresh: () => { renderGroups(); syncTransformInputs(); queuePreview(); },
});

function syncBulk(): void {
  const face = current();
  const selected = face?.selectedGroupIds.length ?? 0;
  // A single outlined group can still apply to the rest of its shape.
  get('bulkColors').hidden = selected < 2 && !(selected === 1 && hasOutline(activeGroup()?.outline));
}

/** Everything the group-row builder needs from this module, injected explicitly. */
function groupRowContext(): GroupRowContext {
  const face = current();
  if (!face) throw new Error('No active face');
  const clusterShapes = clustersOf(face);
  return {
    face, colors, syncBulk, clusters: () => clustersOf(face),
    checkpoint: (key = null) => checkpoint(key),
    renderFaces,
    renderGroups,
    queuePreview: () => queuePreview(),
    syncTransformInputs,
    chooseDepthForm,
    updateHandleSummary,
    scope: groupScope,
    // In All groups scope the list is an overview: cards fold to a summary line and
    // open on demand, so the export block stays in view (spec 0012).
    // Folds are preserved in both scope directions (spec 0042 §1, AC1):
    // cards stay foldable regardless of scope when there is more than one group.
    summaryOnly: face.groups.length > 1,
    status,
    outlineStatus: (id, message, failed) => {
      const operation = `outline:${id}`;
      if (failed) statusError(operation, message);
      else success(operation, message);
    },
    activeGroup,
    applySelection,
    // Row hover outlines the group on the model (spec 0011 AC8).
    onHoverGroup: (id) => viewport.setHoverOutline(id),
    deleteGroup,
    refreshWallWarnings,
    /** Names of the groups that share a shape with the group: itself first, then the rest in card order. */
    shapeOf: (id: string) => {
      const own = face.groups.find((group) => group.id === id)?.name ?? id;
      const cluster = clusterShapes.find((entries) => entries.some((entry) => entry.id === id)) ?? [];
      // The group itself first, so `A + B` and "One shape with B" read from its card.
      return [own, ...cluster.filter((entry) => entry.id !== id).map((entry) => entry.name)];
    },
    outlinePreset: () => getPreferences().outlinePreset,
    outlineErases: (group, next) => {
      if (!kernelModuleReady()) return false;
      try {
        return outlineErases(flattenGroups(face.groups, face.shared), group.id, next);
      } catch {
        // A degenerate clearance already reports itself; the outline edit stands.
        return false;
      }
    },
    underprintPreset: () => getPreferences().underprintPreset,
    saveUnderprintPreset: (layers) => setPreference('underprintPreset', layers),
    slots: () => state.slots,
    filaments: () => state,
  };
}

function renderGroups(): void {
  assignSlots(state);
  colors.close();
  syncBulk();
  const face = current();
  const count = face?.groups.length ?? 0;
  get('groupsCount').textContent = count > 0 ? `(${count})` : '';
  syncGuidedSections();
  // The accent moves between Add SVG and Generate with the first and last group.
  syncExportButtons();
  if (!face) {
    get('groups').innerHTML = '<p class="hint inline-notice">Select a face to see its groups.</p>';
    renderSlots();
    return;
  }
  renderGroupRows(get('groups'), groupRowContext());
  renderSlots();
}

/* ---------- model & SVG loading ---------- */

interface PreparedJob {
  mesh: MeshData;
  bytes: Uint8Array;
  name: string;
  workspace: Workspace;
  projectName?: string;
  embeddedFonts?: Map<string, TextFont>;
  /** A restored draft is already persisted but has no saved-file baseline. */
  restoredKey?: string;
  message: string;
}

let pendingLoad: (() => void) | null = null;
let saveSerial = 0;

function cancelLoad(): void {
  if (!pendingLoad) return;
  pendingLoad();
  pendingLoad = null;
  status('Cancelled. Your current work is unchanged.');
}

  get<HTMLInputElement>('model').addEventListener('cancel', () => { cancelLoad(); get<HTMLButtonElement>('replaceModelBtn').focus(); });
  get<HTMLInputElement>('projectFile').addEventListener('cancel', () => { cancelLoad(); get<HTMLButtonElement>('open').focus(); });
  get<HTMLInputElement>('svg').addEventListener('cancel', () => { cancelLoad(); get<HTMLButtonElement>('addSvgBtn').focus(); });

/**
 * Only the latest replacement can commit. Finish parsing, restoring artwork and
 * constructing the solid off to the side; ask about the *current* work after
 * the last await, so even an edit during a slow read is protected.
 */
async function replaceJob(control: string, loading: string, action: string, prepare: () => Promise<PreparedJob>, errorPrefix = '', afterSuccess?: () => void): Promise<void> {
  pendingLoad?.();
  const request = sc.progress(get(control), loading);
  pendingLoad = request;
  try {
    const next = await prepare();
    await kernelReady;
    if (request !== pendingLoad) return;
    sourceBodies(next.mesh);
    assignSlots(next.workspace);
    const face = activeFace(next.workspace);
    const target = face ? faceTarget(next.mesh, face).mesh : next.mesh;
    const solid = solidFromMesh(manifoldKernel(), target);
    // A label or material field may have received focus during the read.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    if ((!savedState || hasUnsavedChanges(state, savedState)) && !window.confirm(`Discard unsaved changes and ${action}? Cancel to keep working.`)) {
      solid.delete();
      cancelLoad();
      return;
    }

    // A previous job's faces index a different mesh. Its history, generated
    // output and pending saves must not cross the swap.
    saveSerial++;
    autosave?.replace(next.restoredKey);
    invalidate();
    sourceSolid?.delete();
    sourceSolid = solid;
    previewSource = target;
    source = next.mesh;
    modelBytes = next.bytes;
    modelName = next.name;
    projectName = next.projectName ?? null;
    state = next.workspace;
    // A restored draft has no saved baseline, even if it contains only a palette.
    savedState = next.restoredKey ? null : snapshot(state);
    result = null;
    sc.clearAll();
    resultIsStale = false;
    lastError = '';
    hideHoldHint();
    history.clear();
    if (next.embeddedFonts?.size) {
      for (const [id, font] of next.embeddedFonts) fonts.set(id, font);
      renderFontOptions();
    }
    syncHistoryButtons();
    viewport.setModel(next.mesh);
    showActiveFace();
    refreshWallWarnings();
    // A job the user chose replaces the old one; a leftover offer would describe a
    // draft of something that is no longer on screen.
    hideRecovery();
    // `invalidate()` queued a comparison that ran before the baseline was set.
    syncDirtyState();
    status(next.message);
    afterSuccess?.();
  } catch (err) {
    if (request === pendingLoad) statusError(control, errorPrefix + String(err));
  } finally {
    request();
    if (request === pendingLoad) pendingLoad = null;
  }
}

function readModelFile(name: string, buffer: ArrayBuffer, stl?: StlOptions): { mesh: MeshData; leftOut: LeftOutPart[] } {
  if (name.toLowerCase().endsWith('.stl')) return { mesh: parseStl(buffer, stl), leftOut: [] };
  const { bodies, leftOut } = read3mf(buffer);
  return { mesh: mergeMeshes(bodies.map((body) => body.mesh)), leftOut };
}

/** Replaces the job with a model file, chosen or dropped. */
function loadModelFile(file: File, afterSuccess?: () => void): void {
  void replaceJob('model', 'Loading model…', 'load this model', async () => {
    const buffer = await file.arrayBuffer();
    const { mesh, leftOut } = readModelFile(file.name, buffer, { refuseMisread: true });
    if (!mesh.triVerts.length) throw new Error('No model triangles found');
    return {
      mesh, bytes: new Uint8Array(buffer), name: file.name, workspace: newWorkspace(),
      message: `Loaded ${file.name}. Click a flat face to add it.${leftOutSentence(leftOut)}`,
    };
  }, '', afterSuccess);
}

get<HTMLInputElement>('model').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return cancelLoad();
  input.value = '';
  loadModelFile(file, () => { get<HTMLButtonElement>('replaceModelBtn').focus(); });
});

/** A click on the model adds that face, or activates it when it is already listed. */
function pickFace(triangle: number, claimed: boolean): void {
  if (!source) return;
  const existing = faceAt(state, triangle);
  if (existing) {
    // Clicking the already-active face outside artwork clears the group selection;
    // activateFace shows a "already active" status which is noise here.
    if (existing.id === state.activeFaceId) { if (!claimed) clearSelection(); return; }
    activateFace(existing.id);
    return;
  }
  try {
    const selection = selectFace(source, triangle);
    checkpoint();
    const face = addFace(state, selection);
    showActiveFace();

    success('face', `Added ${face.label} (${bodyLabel(face)}). Load an SVG or type text for it.`);
  } catch (err) {
    statusError('face', String(err));
  }
}

let artworkIntent = 0;
let assignmentDialog: HTMLDialogElement | null = null;

get<HTMLInputElement>('svg').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  void addSvgFiles(files);
});

/** Adds one SVG to the active face, or asks which face each of several goes on. */
async function addSvgFiles(files: File[]): Promise<void> {
  const face = current();
  if (!files.length || !face) return;
  const intent = ++artworkIntent;
  assignmentDialog?.close();
  if (files.length === 1) {
    const serial = editSerial;
    const isCurrent = () => intent === artworkIntent && serial === editSerial && current() === face;
    const finish = sc.progress(get('svg'), 'Loading artwork…');
    try {
      const text = await files[0].text();
      finish();
      if (isCurrent()) addArtworkToFace(face, text, files[0].name);
    } catch {
      if (isCurrent()) statusError('svg', `${files[0].name} was not added: it could not be opened. Choose the file again.`);
    } finally {
      finish();
    }
    return;
  }
  assignArtwork(files, face.id, intent);
}

/** Stage every import on a snapshot so a failed file cannot partially replace artwork. */
function assignArtwork(files: File[], activeId: string, intent: number): void {
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const serial = editSerial;
  const original = state;
  const faces = state.faces;
  const start = faces.findIndex((face) => face.id === activeId);
  const ordered = [...faces.slice(start), ...faces.slice(0, start)];
  // 0044 F14: warn up-front when there are more files than faces.
  const tooFew = files.length > faces.length;
  const need = files.length - faces.length;
  const anyHasArtwork = faces.some((f) => f.artworks.length > 0);
  const tooFewMsg = tooFew
    ? `<p class="assignment-info" role="status">${files.length} file${files.length !== 1 ? 's' : ''} need${files.length === 1 ? 's' : ''} ${files.length} face${files.length !== 1 ? 's' : ''}; you have ${faces.length}. Cancel, add ${need === 1 ? 'a face' : `${need} faces`}, then select the files again.</p>`
    : '';
  const replaceHint = !tooFew && anyHasArtwork
    ? ' Only the first SVG on each assigned face will be replaced.'
    : '';
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'assignArtworkTitle');
  dialog.innerHTML = `<div class="dialog-header"><h2 id="assignArtworkTitle">Assign SVG files to faces</h2></div>
    <form class="dialog-body">
      ${tooFewMsg}
      ${!tooFew ? `<p>Choose a different face for each file.${replaceHint}</p>` : ''}
      <div class="artwork-assignments"></div>
      <p class="assignment-error" role="alert"></p>
      <div class="dialog-footer-links"><button type="submit"${tooFew ? ' disabled' : ''}>Import artwork</button><button type="button">Cancel</button></div>
    </form>`;
  const list = dialog.querySelector<HTMLDivElement>('.artwork-assignments')!;
  const error = dialog.querySelector<HTMLElement>('.assignment-error')!;
  const selects = files.map((file, index) => {
    const label = document.createElement('label');
    label.textContent = file.name;
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Face for ${file.name}`);
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = 'Choose a face';
    select.append(blank);
    for (const face of ordered) {
      const option = document.createElement('option');
      option.value = face.id;
      option.textContent = `${face.label}${face.artworks.length > 0 ? ` (replaces ${face.artworks[0].name})` : ''}`;
      select.append(option);
    }
    select.value = ordered[index]?.id ?? '';
    label.append(select);
    list.append(label);
    return select;
  });
  document.body.append(dialog);
  assignmentDialog = dialog;
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('keyup', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => {
    if (assignmentDialog === dialog) assignmentDialog = null;
    dialog.remove();
  });
  dialog.querySelector<HTMLButtonElement>('button[type=button]')!.onclick = () => dialog.close();
  dialog.querySelector<HTMLFormElement>('form')!.onsubmit = async (event) => {
    event.preventDefault();
    const ids = selects.map((select) => select.value);
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
      error.textContent = 'Choose a different face for every file. Add more faces first if needed.';
      return;
    }
    const submit = dialog.querySelector<HTMLButtonElement>('button[type=submit]')!;
    submit.disabled = true;
    const finish = sc.progress(submit, `Loading ${files.length} SVG files…`);
    dialog.addEventListener('close', finish, { once: true });
    for (const select of selects) select.disabled = true;
    try {
      const texts = await Promise.all(files.map((file) => file.text()));
      if (!dialog.open || intent !== artworkIntent) return;
      if (state !== original || editSerial !== serial) throw new Error('The project changed. Cancel and select the files again.');
      const staged = snapshot(state);
      const warnings: string[] = [];
      files.forEach((file, index) => {
        const target = staged.faces.find((face) => face.id === ids[index])!;
        try {
          const strokeMode = target.artworks[0]?.strokeMode ?? 'fill';
          importArtwork(target, texts[index], file.name, strokeMode);
          const pointer = notesPointer(target.artworks[0]);
          if (pointer) warnings.push(`${file.name} on ${target.label}: ${pointer}`);
        } catch (err) {
          throw new Error(importError(file.name, err));
        }
      });
      history.record(() => original);
      state = staged;
      invalidate();
      syncHistoryButtons();
      dialog.close();
      showActiveFace({ frame: false });
      finish();
      success('svg', `Loaded ${files.length} SVG files onto ${files.length} faces.${warnings.length ? ` ${warnings.join(' ')}` : ''}`);
    } catch (err) {
      if (dialog.open) error.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      finish();
      dialog.removeEventListener('close', finish);
      submit.disabled = false;
      for (const select of selects) select.disabled = false;
    }
  };
  dialog.showModal();
}

/**
 * Adds an SVG to the active face additively. Recorded as one undo step.
 * Used by the single-file picker (C2: additive import).
 */
function addArtworkToFace(face: FaceWork, text: string, name: string): void {
  const before = snapshot(state);
  const groupsBefore = face.groups.length;
  let parsed;
  try {
    parsed = addArtwork(face, text, name, 'fill');
  } catch (err) {
    statusError('svg', importError(name, err));
    return;
  }
  history.record(() => before);
  invalidate();
  syncHistoryButtons();
  showActiveFace({ frame: false });
  const added = `${plural(parsed.objects.length, 'shape')} in ${plural(face.groups.length - groupsBefore, 'group')}`;
  const next = notesPointer({ name, affected: parsed.affected }) || 'Place the artwork, then Generate bodies.';
  success('svg', `Loaded ${name} onto ${face.label}: ${added}. ${next}`);
}

/**
 * Reloads artwork at a slot with a new stroke mode. Recorded as one undo step.
 * Called from the per-artwork stroke-mode selector in the artwork list.
 */
function reloadArtworkStrokeMode(face: FaceWork, artworkIndex: number, strokeMode: StrokeMode): void {
  const artwork = face.artworks[artworkIndex];
  try {
    const before = snapshot(state);
    importArtwork(face, artwork.text, artwork.name, strokeMode, { parser: artwork.parser }, artworkIndex);
    history.record(() => before);
    invalidate();
    syncHistoryButtons();
    showActiveFace({ frame: false });
    success('stroke', `Stroke mode updated for ${artwork.name} on ${face.label}.`);
  } catch (err) {
    renderArtworkList();
    statusError('stroke', String(err));
  }
}

/**
 * Renders the artwork list for the active face into `#artworkList`.
 * Each entry shows the artwork name, object count, stroke-mode selector (when
 * the artwork has stroke paths), a Remove button, and what the import changed.
 */
function renderArtworkList(): void {
  const list = get('artworkList');
  const face = current();
  if (!face || face.artworks.length === 0) { list.innerHTML = ''; return; }
  list.replaceChildren();
  for (const [index, artwork] of face.artworks.entries()) {
    const row = document.createElement('div');
    row.className = 'artwork-entry';
    row.innerHTML = `<span class="artwork-name"></span><span class="artwork-count">${artwork.objectCount} obj</span>
      <button class="remove-artwork" type="button" title="Remove artwork">Remove</button>`;
    const name = row.querySelector<HTMLElement>('.artwork-name')!;
    name.title = name.textContent = artwork.name;
    if (artwork.strokeObjects) {
      const select = document.createElement('select');
      select.className = 'artwork-stroke';
      select.setAttribute('aria-label', `Stroke mode for ${artwork.name}`);
      select.add(new Option('Fill silhouette', 'fill'));
      select.add(new Option('Extrude outline', 'stroke'));
      select.value = artwork.strokeMode;
      select.onchange = () => reloadArtworkStrokeMode(face, index, select.value as StrokeMode);
      row.append(select);
    }
    const notes = renderImportNotes(artwork);
    if (notes) row.append(notes);
    row.querySelector('button')!.onclick = () => {
      checkpoint();
      removeArtwork(face, index);
      showActiveFace({ frame: false });
      status(`Removed ${artwork.name} from ${face.label}.`);
    };
    list.append(row);
  }
}

/* ---------- example loader (Commit 1) ---------- */

/**
 * Sizes the example artwork to the face's own rectangle.
 *
 * `importArtwork` fits to `faceExtent`, the radius of the face's contour extremes,
 * which suits artwork whose aspect ratio is close to the face's. A 2.9 : 1 lockup
 * on a 2.4 : 1 slab is instead limited by the short side and lands at about half
 * the slab's width, so the demo's own loader re-fits its bounding box. A user's
 * own artwork keeps the import fit.
 */
function fitExampleToFace(face: FaceWork): void {
  const exported = face.groups.filter(exportsGroup);
  const objects: Artwork[] = (exported.length ? exported : face.groups).flatMap((group) => group.objects);
  if (!objects.length) return;
  const faceBox = contoursBounds(face.contours);
  const scale = fitScaleInBox(objects, {
    width: faceBox.max[0] - faceBox.min[0],
    height: faceBox.max[1] - faceBox.min[1],
  });
  face.shared.scaleX = scale;
  face.shared.scaleY = scale;
}

/**
 * Returns the triangle index of the upward-facing face with the highest Z normal.
 * Used to auto-pick the top face of the example slab.
 */
function findTopFaceTri(mesh: MeshData): number {
  const p = mesh.vertProperties, t = mesh.triVerts;
  let best = 0, bestNz = -Infinity;
  for (let i = 0; i < t.length / 3; i++) {
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3;
    const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1];
    const fx = p[c] - p[a], fy = p[c + 1] - p[a + 1];
    const nz = ex * fy - ey * fx; // z-component of cross product (unnormalised)
    if (nz > bestNz) { bestNz = nz; best = i; }
  }
  return best;
}

async function loadExample(control: string): Promise<void> {
  await replaceJob(control, 'Loading example…', 'load the example', async () => {
    const [stlResponse, svgResponse] = await Promise.all([
      fetch('/examples/slab.stl'),
      fetch('/examples/inlayr-lockup.svg'),
    ]);
    if (!stlResponse.ok || !svgResponse.ok) throw new Error('Example files not found');
    const stlBuffer = await stlResponse.arrayBuffer();
    const svgText = await svgResponse.text();
    const mesh = parseStl(stlBuffer);
    if (!mesh.triVerts.length) throw new Error('Example model has no triangles');
    const workspace = newWorkspace();
    const face = addFace(workspace, selectFace(mesh, findTopFaceTri(mesh)));
    importArtwork(face, svgText, 'inlayr-lockup.svg', 'fill');
    fitExampleToFace(face);
    return {
      mesh, bytes: new Uint8Array(stlBuffer), name: 'example-slab.stl', workspace,
      message: 'Example loaded. Depths are already set. Generate bodies, or change them under Placement.',
    };
  }, 'Example: ');
}

/**
 * Loads the simple intro example: a ring and disc on the bundled slab.
 * Two colour groups (ring, disc) — good for a first inlay project.
 * Routes through replaceJob so unsaved-work guard fires identically to any
 * other replacement (spec 0018, req 4).
 */
async function loadIntro(control: string): Promise<void> {
  await replaceJob(control, 'Loading intro example…', 'load the intro example', async () => {
    const [stlResponse, svgResponse] = await Promise.all([
      fetch('/examples/slab.stl'),
      fetch('/examples/intro.svg'),
    ]);
    if (!stlResponse.ok || !svgResponse.ok) throw new Error('Example files not found');
    const stlBuffer = await stlResponse.arrayBuffer();
    const svgText = await svgResponse.text();
    const mesh = parseStl(stlBuffer);
    if (!mesh.triVerts.length) throw new Error('Example model has no triangles');
    const workspace = newWorkspace();
    const face = addFace(workspace, selectFace(mesh, findTopFaceTri(mesh)));
    importArtwork(face, svgText, 'intro.svg', 'fill');
    fitExampleToFace(face);
    return {
      mesh, bytes: new Uint8Array(stlBuffer), name: 'example-slab.stl', workspace,
      message: 'Intro example loaded. Depths are already set. Generate bodies, or change them under Placement.',
    };
  }, 'Intro: ');
}

/* ---------- dialogs (Commits 2, 3, 5, 6) ---------- */

/** Opens a <dialog> as a modal; Esc closes it natively. Returns focus to trigger on close. */
function openDialog(id: string, trigger?: HTMLElement): void {
  const dialog = get<HTMLDialogElement>(id);
  dialog.showModal();
  dialog.addEventListener('close', () => { trigger?.focus(); }, { once: true });
}

/** Click handlers for compact phone links and Help-body cross-links. */
const dialogTriggers: [string, string][] = [
  // Compact phone-width links (inside sidebarContent, only visible at ≤599 px).
  // Desktop links live in the More drawer (moreHelp / moreFeedback / morePrivacy).
  ['openHelpCompact', 'help'],
  ['openPrivacyCompact', 'privacy'],
  ['openFeedbackCompact', 'feedback'],
];

function wireDialogOpener(buttonId: string, dialogId: string, before?: () => void): void {
  get<HTMLButtonElement>(buttonId).addEventListener('click', (event) => {
    before?.();
    openDialog(dialogId, event.currentTarget as HTMLElement);
  });
}

for (const [buttonId, dialogId] of dialogTriggers) {
  wireDialogOpener(buttonId, dialogId, dialogId === 'feedback' ? resetFeedbackForm : undefined);
}

// More drawer: open/close, Escape handling, and drawer-contained dialog triggers.
get<HTMLButtonElement>('moreBtn').addEventListener('click', () => {
  if (!get<HTMLElement>('moreDrawer').hidden) {
    closeMoreDrawer();
    get<HTMLButtonElement>('moreBtn').focus();
  } else {
    openMoreDrawer();
  }
});
get<HTMLButtonElement>('moreClose').addEventListener('click', () => {
  closeMoreDrawer();
  get<HTMLButtonElement>('moreBtn').focus();
});
// More drawer Support section wires to the same dialogs as the footer triggers.
wireDialogOpener('sidebarHelp', 'help', undefined);
wireDialogOpener('moreHelp', 'help', undefined);
wireDialogOpener('moreFeedback', 'feedback', resetFeedbackForm);
wireDialogOpener('morePrivacy', 'privacy', undefined);

// Compact model source: Load model / Replace triggers the hidden file input.
get<HTMLButtonElement>('replaceModelBtn').addEventListener('click', () => {
  get<HTMLInputElement>('model').click();
});
// Add SVG button triggers the hidden file input (only when a face exists).
get<HTMLButtonElement>('addSvgBtn').addEventListener('click', () => {
  if (!get<HTMLInputElement>('svg').disabled) get<HTMLInputElement>('svg').click();
});

/* ---------- files dropped on the page (spec 0012 AC9) ---------- */

/**
 * Whether the browser would open or download this drag if it were dropped here.
 * The font picker and text fields take drops of their own, and a group card being
 * reordered carries plain text only.
 */
function wouldLeaveApp(event: DragEvent): boolean {
  const types = event.dataTransfer?.types ?? [];
  const target = event.target instanceof Element ? event.target : null;
  if (types.includes('Files')) return !target?.matches('input[type=file]:enabled');
  return types.includes('text/uri-list') && !target?.matches(':read-write');
}

/** Opens dropped files the way Load model and Add SVG do, or says why it cannot. */
function openDropped(files: File[]): void {
  get<HTMLDialogElement>('welcome').close();
  if (document.querySelector('dialog[open]')) {
    statusError('drop', 'Close the open dialog, then drop the file again.');
    return;
  }
  sc.clearError('drop');
  const names = files.map((file) => file.name.toLowerCase());
  if (names.length === 1 && /\.(stl|3mf)$/.test(names[0])) {
    loadModelFile(files[0]);
  } else if (names.length && names.every((name) => name.endsWith('.svg'))) {
    const reason = artworkBlocked();
    // Filed under the face pick, so adding a face or loading a model clears it.
    if (reason) statusError('face', `${reason}, then drop the SVG again.`);
    else void addSvgFiles(files);
  } else {
    const what = files.length > 1 ? 'those files together' : `${files[0]?.name ?? 'that'} here`;
    statusError('drop', `Cannot open ${what}. Drop one STL or 3MF model, or SVG artwork only. Open projects from More.`);
  }
}

window.addEventListener('dragover', (event) => { if (wouldLeaveApp(event)) event.preventDefault(); });
window.addEventListener('drop', (event) => {
  if (!wouldLeaveApp(event)) return;
  event.preventDefault();
  openDropped(Array.from(event.dataTransfer!.files));
});

// Cross-links: close the open dialog, then open the linked one.
function closeThenOpen(sourceDialog: string, buttonId: string, targetDialog: string): void {
  get<HTMLButtonElement>(buttonId).addEventListener('click', (event) => {
    const target = event.currentTarget as HTMLElement;
    get<HTMLDialogElement>(sourceDialog).close();
    openDialog(targetDialog, target);
  });
}
closeThenOpen('help', 'helpToPrivacy', 'privacy');
closeThenOpen('help', 'helpToFeedback', 'feedback');
closeThenOpen('privacy', 'privacyToFeedback', 'feedback');

get<HTMLButtonElement>('closeHelp').addEventListener('click', () => get<HTMLDialogElement>('help').close());
get<HTMLButtonElement>('closePrivacy').addEventListener('click', () => get<HTMLDialogElement>('privacy').close());
get<HTMLButtonElement>('closeFeedback').addEventListener('click', () => get<HTMLDialogElement>('feedback').close());
get<HTMLButtonElement>('closeWelcome').addEventListener('click', () => get<HTMLDialogElement>('welcome').close());

/* ---------- skip link ---------- */

let pointerLast = false;
for (const type of ['pointerdown', 'drop']) window.addEventListener(type, () => { pointerLast = true; }, true);
window.addEventListener('keydown', () => { pointerLast = false; }, true);

/**
 * Puts focus on the skip link once a dialog or the draft offer is gone (spec 0041 AC16).
 * Deferred, because the browser restores focus of its own after a dialog closes. Only the
 * keyboard draws the link (finding 4): a button that was focused for the user counts as
 * keyboard focus even when it is clicked, and that would carry over to the link.
 */
function focusSkipLink(): void {
  requestAnimationFrame(() => { get<HTMLElement>('skipToActions').focus(pointerLast ? { focusVisible: false } : undefined); });
}

/* ---------- welcome dialog (first run) ---------- */

/**
 * Persistent opt-out of the welcome dialog: one field of the preferences object
 * (spec 0022). Esc and the ✕ both end as a `close` event, so the checkbox alone
 * decides persistence; reading never writes, so a visitor who ticks nothing
 * leaves localStorage empty (spec 0021 AC4).
 */
get<HTMLDialogElement>('welcome').addEventListener('close', () => {
  if (get<HTMLInputElement>('welcomeDismiss').checked) setPreference('welcomeDismissed', true);
  // "Learn more" hands off to Help, which returns focus itself; a skip-link focus
  // deferred from here can land after Help closes and take it away. The return value
  // says so even when this event arrives only after Help has already closed.
  if (get<HTMLDialogElement>('welcome').returnValue !== 'help') focusSkipLink();
});

get<HTMLButtonElement>('welcomeExample').addEventListener('click', () => {
  get<HTMLDialogElement>('welcome').close();
  void loadExample('welcomeExample');
});

get<HTMLButtonElement>('welcomeIntro').addEventListener('click', () => {
  get<HTMLDialogElement>('welcome').close();
  void loadIntro('welcomeIntro');
});

get<HTMLButtonElement>('welcomeHelp').addEventListener('click', () => {
  get<HTMLDialogElement>('welcome').close('help');
  // The welcome button is hidden once closed, and so is the drawer's own Help, so
  // focus returns to the button that opens the drawer.
  openDialog('help', get('moreBtn'));
});

/**
 * The first-run welcome is opened by `lookForDraft()` below, not here, and only
 * when no draft is on offer. It is a modal, so opening it first would cover the
 * recovery bar: a maker would have to dismiss a dialog they cannot connect to the
 * draft in order to reach Restore, and nothing on screen would say work survives.
 * Deciding late is the whole fix; the dialog itself (spec 0024) is unchanged.
 */
const welcomeDue = !getPreferences().welcomeDismissed;

/* ---------- default outline preset (spec 0026, spec 0022's `outlinePreset`) ---------- */

/**
 * The Settings editor for the outline preset. It writes the preference on a user
 * edit only — a read never writes (spec 0021 AC4) — and nothing here touches a
 * group: a card applies the preset by its own explicit **Use default**.
 */
function syncPresetEditor(): void {
  const preset = getPreferences().outlinePreset;
  const fallback = defaultOutline();
  get<HTMLInputElement>('presetOn').checked = preset !== null;
  const units = getPreferences().units;
  const width = preset?.width ?? fallback.width;
  get<HTMLInputElement>('presetWidth').value = units === 'metric' ? String(width) : formatField(width, units);
  get<HTMLInputElement>('presetWidth').step = String(convertStep(0.05, units));
  get('presetWidthLabel').textContent = `Width (${unitSuffix(units)})`;
  get<HTMLSelectElement>('presetEdges').value = preset?.edges ?? fallback.edges;
  get<HTMLInputElement>('presetColor').value = preset?.color ?? fallback.color;
  get<HTMLInputElement>('presetMaterial').value = preset?.material ?? '';
  for (const field of get<HTMLElement>('settingsSection').querySelectorAll<HTMLInputElement | HTMLSelectElement>('.presetFields input, .presetFields select')) {
    field.disabled = preset === null;
  }
}

/** Writes the whole preset from the editor, so no field is ever half-set. */
function writePresetFromEditor(widthChanged: boolean): void {
  const width = toMillimetres(Number(get<HTMLInputElement>('presetWidth').value), getPreferences().units);
  const current = getPreferences().outlinePreset ?? defaultOutline();
  const material = get<HTMLInputElement>('presetMaterial').value.trim();
  const next: Outline = {
    // A cleared or non-positive width keeps the stored one, as every dimension box does.
    width: widthChanged && Number.isFinite(width) && width > 0 ? width : current.width,
    color: get<HTMLInputElement>('presetColor').value,
    edges: get<HTMLSelectElement>('presetEdges').value as OutlineEdges,
  };
  if (material) next.material = material;
  setPreference('outlinePreset', next);
}

get<HTMLInputElement>('presetOn').addEventListener('change', (event) => {
  const on = (event.currentTarget as HTMLInputElement).checked;
  setPreference('outlinePreset', on ? defaultOutline() : null);
  status(on ? `Default outline saved: ${getPreferences().units === 'metric' ? '0.4' : formatField(0.4, getPreferences().units)} ${unitSuffix(getPreferences().units)}, outer only. Use default in a group card applies it.` : 'Default outline cleared.');
});
for (const id of ['presetWidth', 'presetEdges', 'presetColor', 'presetMaterial']) {
  get<HTMLElement>(id).addEventListener('change', () => {
    if (!getPreferences().outlinePreset) return;
    writePresetFromEditor(id === 'presetWidth');
  });
}
get<HTMLSelectElement>('depthForm').onchange = (event) => {
  setPreference('depthForm', (event.currentTarget as HTMLSelectElement).value as 'distance' | 'printer-layers');
};
get<HTMLInputElement>('layerHeight').onchange = (event) => {
  const input = event.currentTarget as HTMLInputElement;
  const height = Number(input.value);
  if (input.value.trim() && Number.isFinite(height) && height > 0) setPreference('layerHeight', toMillimetres(height, getPreferences().units));
  syncDepthPreferences();
};
function syncDepthPreferences(): void {
  const preferences = getPreferences();
  get<HTMLSelectElement>('depthForm').value = preferences.depthForm;
  const input = get<HTMLInputElement>('layerHeight');
  input.value = preferences.units === 'metric' ? String(preferences.layerHeight) : formatField(preferences.layerHeight, preferences.units);
  input.step = preferences.units === 'metric' ? '0.01' : '0.0004';
  input.min = preferences.units === 'metric' ? '0.001' : '0.00004';
  get('layerHeightLabel').textContent = `Default layer height (${unitSuffix(preferences.units)})`;
}
let textSizeMm = 8;
let textSpacingMm = 0;
for (const id of ['textSize', 'textSpacing']) {
  get<HTMLInputElement>(id).addEventListener('input', () => {
    const value = numberField(id);
    if (value === null) return;
    if (id === 'textSize') textSizeMm = toMillimetres(value, getPreferences().units);
    else textSpacingMm = toMillimetres(value, getPreferences().units);
  });
}
let displayedUnits: 'metric' | 'imperial' = 'metric';
function syncUnitControls(): void {
  const units = getPreferences().units;
  const changed = units !== displayedUnits;
  if (changed) {
    for (const id of ['textSize', 'textSpacing']) {
      const input = get<HTMLInputElement>(id);
      if (input.value !== '') input.value = formatField(id === 'textSize' ? textSizeMm : textSpacingMm, units);
    }
    displayedUnits = units;
  }
  get<HTMLSelectElement>('units').value = units;
  for (const [id, name] of [['x', 'X'], ['y', 'Y'], ['textSize', 'Size'], ['textSpacing', 'Spacing']]) {
    get(`${id}Label`).textContent = `${name} (${unitSuffix(units)})`;
  }
  for (const [id, step] of [['x', 0.1], ['y', 0.1], ['textSize', 0.5], ['textSpacing', 0.1]] as const) {
    get<HTMLInputElement>(id).step = String(convertStep(step, units));
  }
  get('nudgeHelp').textContent = units === 'metric' ? 'Nudge artwork 0.1 mm (hold ⇧ for 1 mm)' : 'Nudge artwork 0.004 in (hold ⇧ for 0.039 in)';
  for (const node of document.querySelectorAll('.helpUnit')) node.textContent = unitSuffix(units);
  for (const node of document.querySelectorAll('.helpHalf')) node.textContent = units === 'metric' ? '0.5' : formatField(0.5, units);
  get<HTMLInputElement>('textSize').min = String(convertStep(0.1, units));
  get<HTMLInputElement>('presetWidth').min = units === 'metric' ? '0.01' : '0.0004';
  placementDepthEntry.sync(changed);
}
get<HTMLSelectElement>('units').onchange = (event) => {
  const units = (event.currentTarget as HTMLSelectElement).value as 'metric' | 'imperial';
  setPreference('units', units);
  status(`Units: ${units === 'metric' ? 'millimetres' : 'inches'}. Dimensions now show ${units === 'metric' ? 'millimetres' : 'inches'}; projects and exports stay in millimetres.`);
};
get<HTMLInputElement>('sourceColor').onchange = (event) => {
  const color = (event.currentTarget as HTMLInputElement).value;
  setPreference('sourceColor', color);
  status(`New projects will start with model colour ${color}.`);
};
get<HTMLButtonElement>('resetSourceColor').onclick = () => {
  setPreference('sourceColor', DEFAULT_SOURCE_COLOR);
  status(`New projects will start with model colour ${DEFAULT_SOURCE_COLOR}.`);
};
syncDepthPreferences();
syncUnitControls();
onPreferencesChange(() => {
  syncUnitControls();
  const color = getPreferences().sourceColor;
  get<HTMLInputElement>('sourceColor').value = color;
  get<HTMLButtonElement>('resetSourceColor').disabled = color === DEFAULT_SOURCE_COLOR;
  refreshWallWarnings();
  syncDepthPreferences();
  syncPresetEditor();
  syncTransformInputs();
  // A card shows each Use default only while there is a preset to use, and Save
  // as default only while its stack differs from the underprint preset.
  if (current()) renderGroups();
});
syncPresetEditor();
get<HTMLInputElement>('sourceColor').value = getPreferences().sourceColor;
get<HTMLButtonElement>('resetSourceColor').disabled = getPreferences().sourceColor === DEFAULT_SOURCE_COLOR;

/* ---------- slot editor (spec 0009) ---------- */

/** Renders the slot table rows and near-identical colour warnings. */
function renderSlots(): void {
  const slots = state.slots;
  const list = get('slotsList');
  const warning = get('slotsWarning');
  get('slotsCount').textContent = slots.length ? `(${slots.length})` : '';
  get<HTMLFieldSetElement>('slotsEditor').disabled = !source;
  get<HTMLButtonElement>('addSlot').disabled = slots.length >= MAX_SLOTS;
  const sourceSelect = get<HTMLSelectElement>('sourceSlot');
  sourceSelect.replaceChildren(...slots.map(({ name }, i) => new Option(`${i + 1} · ${name}`, String(i + 1))));
  sourceSelect.value = String(state.sourceSlot);
  sourceSelect.onchange = () => {
    checkpoint();
    state.sourceSlot = Number(sourceSelect.value);
    renderGroups();
    queuePreview();
  };
  if (source) viewport.setSourceColor(slots[state.sourceSlot - 1].color);

  // Collect which slot indices are actually used by any group or by the source body.
  const used = new Set<number>([state.sourceSlot]);
  visitPaints(state.faces, (paint) => used.add(paint.slot!));

  // Rows are updated in place, so a focused control keeps focus through a re-render.
  while (list.children.length > slots.length) list.lastElementChild!.remove();
  for (let n = 1; n <= slots.length; n++) {
    syncSlotRow((list.children[n - 1] as HTMLElement | undefined) ?? list.appendChild(buildSlotRow(n)), n);
  }

  // Warn when two used slots look the same to a colour-matching slicer (spec 0009 AC6).
  const usedSlots = slots.map((s, i) => ({ slot: i + 1, color: s.color })).filter(({ slot }) => used.has(slot));
  const nearPairs: string[] = [];
  for (let a = 0; a < usedSlots.length; a++) {
    for (let b = a + 1; b < usedSlots.length; b++) {
      if (colorsNear(usedSlots[a].color, usedSlots[b].color)) {
        nearPairs.push(`Slot ${usedSlots[a].slot} and Slot ${usedSlots[b].slot}`);
      }
    }
  }
  const messages = [];
  if (nearPairs.length) messages.push(`Near-identical colours: ${nearPairs.join('; ')}. A colour-matching slicer may map both to one filament.`);
  if (slots.length > 4) messages.push(`${slots.length} slots exceed a four-spool AMS.`);
  if (slots.length === MAX_SLOTS) messages.push('Slot limit reached. New colours use the closest existing slot.');
  warning.textContent = messages.join(' ');
  warning.hidden = !messages.length;
  // Live risk on the canvas: visible whenever the slot count exceeds the AMS limit,
  // independent of Generate (finding 11). setSlots(null) clears it when ≤ 4.
  sc.setSlots(slots.length > 4 ? `${slots.length} slots exceed a four-spool AMS.` : null);
}

/** One row of the table. `n` is the one-based slot number; handlers read the slot when they run. */
function buildSlotRow(n: number): HTMLElement {
  const row = document.createElement('div');
  row.className = 'slotRow';
  row.dataset.slot = String(n);
  row.innerHTML = `<span class="slotNum">${n}</span>
      <input class="slotColor" type="color" title="Slot ${n} colour">
      <input class="slotName" type="text" placeholder="Filament ${n}" aria-label="Slot ${n} name">
      <span class="slotTag">Source</span>
      <button class="slotDelete" type="button" title="Remove slot ${n}">✕</button>`;
  const colorInput = row.querySelector<HTMLInputElement>('.slotColor')!;
  const nameInput = row.querySelector<HTMLInputElement>('.slotName')!;

  // AC8: changing a slot colour recolours every group on that slot as one undo step.
  colorInput.oninput = () => {
    checkpoint(`slotColor:${n}`);
    state.slots[n - 1].color = colorInput.value;
    if (n === state.sourceSlot) viewport.setSourceColor(colorInput.value);
    queuePreview();
  };
  colorInput.onchange = () => { seal(); renderGroups(); };
  nameInput.onchange = () => {
    checkpoint();
    state.slots[n - 1].name = nameInput.value.trim() || `Filament ${n}`;
    renderGroups();
    queuePreview();
  };

  const remove = row.querySelector<HTMLButtonElement>('.slotDelete')!;
  remove.onclick = () => {
    checkpoint();
    removeSlot(state, n);
    renderGroups();
    // This button now removes the slot that took the number, so a second Enter must not press it.
    remove.blur();
    queuePreview();
    status(`Removed slot ${n}. Its bodies now use source slot ${state.sourceSlot}.`);
  };
  return row;
}

/** Brings a row up to date with its slot. */
function syncSlotRow(row: HTMLElement, n: number): void {
  const slot = state.slots[n - 1];
  row.querySelector<HTMLInputElement>('.slotColor')!.value = slot.color;
  const nameInput = row.querySelector<HTMLInputElement>('.slotName')!;
  if (nameInput.value !== slot.name) nameInput.value = slot.name;
  row.querySelector<HTMLElement>('.slotTag')!.hidden = n !== state.sourceSlot;
  row.querySelector<HTMLElement>('.slotDelete')!.hidden = n === state.sourceSlot;
}

get<HTMLButtonElement>('addSlot').onclick = () => {
  if (state.slots.length >= MAX_SLOTS) return;
  checkpoint();
  const n = state.slots.length + 1;
  state.slots.push({ color: '#888888', name: `Filament ${n}` });
  renderGroups();
  queuePreview();
  status(`Added filament slot ${n}.${n > 4 ? ' More than four slots exceed a four-spool AMS.' : ''}`);
};

// The Help dialog's inline example links. The left panel has no example trigger:
// the welcome dialog and Help are the two entry points.
get<HTMLButtonElement>('helpExample').addEventListener('click', () => {
  get<HTMLDialogElement>('help').close();
  void loadExample('helpExample');
});

get<HTMLButtonElement>('helpIntro').addEventListener('click', () => {
  get<HTMLDialogElement>('help').close();
  void loadIntro('helpIntro');
});

// Close dialogs on backdrop click.
for (const id of ['help', 'privacy', 'feedback', 'welcome']) {
  get<HTMLDialogElement>(id).addEventListener('click', (e) => {
    if (e.target === e.currentTarget) (e.currentTarget as HTMLDialogElement).close();
  });
}

/* ---------- feedback form (Commit 6) ---------- */

/** Collect diagnostics from the current app state. */
function collectDiagnostics(): string {
  const face = current();
  const modelSummary = source
    ? `Model: ${modelName} (${(source.triVerts.length / 3).toLocaleString()} tri)`
    : 'No model loaded';
  const artworkSummary = face
    ? `Face: ${face.label}, ${face.groups.length} groups from ${face.artworks.map((a) => a.name).join(', ') || '(none)'}`
    : 'No face active';
  const env = readBrowserEnv();
  return [
    `Version: ${appVersion}`,
    `User agent: ${navigator.userAgent}`,
    `Viewport: ${window.innerWidth}×${window.innerHeight}`,
    `WebGL2: ${env.hasWebGL2}`,
    `WebAssembly: ${env.hasWasm}`,
    modelSummary,
    artworkSummary,
    lastError ? `Last error: ${lastError}` : '',
  ].filter(Boolean).join('\n');
}

/** Builds the full feedback report text (also used for the "Copy report" fallback). */
function buildFeedbackReport(message: string, category: string, contact: string, diag: boolean): string {
  const parts = [`[${category}] ${message}`];
  if (contact) parts.push(`Contact: ${contact}`);
  if (diag) parts.push('\n--- Diagnostics ---\n' + collectDiagnostics());
  return parts.join('\n');
}

/** Wire up the character counter. */
get<HTMLTextAreaElement>('feedbackMessage').addEventListener('input', () => {
  get('feedbackCount').textContent = String(get<HTMLTextAreaElement>('feedbackMessage').value.length);
});

/** Load Turnstile widget if the site key is configured. */
const tsKeyRaw = import.meta.env['VITE_TURNSTILE_SITE_KEY'];
const turnstileSiteKey = typeof tsKeyRaw === 'string' ? tsKeyRaw : '';
if (turnstileSiteKey) {
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad';
  script.defer = true;
  document.head.appendChild(script);
  window.onTurnstileLoad = () => {
    // `action` must match the Worker's expected action (TURNSTILE_ACTION,
    // default "feedback"); the server rejects tokens with any other action.
    window.turnstile?.render('#turnstileWidget', { sitekey: turnstileSiteKey, action: 'feedback' });
  };
}

function resetFeedbackForm(): void {
  get<HTMLFormElement>('feedbackForm').reset();
  get('feedbackCount').textContent = '0';
  get('feedbackStatus').textContent = '';
}

get<HTMLFormElement>('feedbackForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const data = new FormData(form);
  const message = (data.get('message') as string | null)?.trim() ?? '';
  const category = data.get('category') as string | null;
  const contact = ((data.get('contact') as string | null) ?? '').trim();
  const diag = get<HTMLInputElement>('feedbackDiag').checked;

  if (!message) { get('feedbackStatus').textContent = 'Please enter a message.'; return; }
  if (!category) { get('feedbackStatus').textContent = 'Please choose a category.'; return; }

  const statusEl = get('feedbackStatus');
  statusEl.textContent = 'Sending…';
  get<HTMLButtonElement>('feedbackSubmit').disabled = true;

  const turnstileToken = window.turnstile?.getResponse() ?? undefined;

  try {
    const res = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        category,
        contact: contact || undefined,
        diagnostics: diag ? collectDiagnostics() : undefined,
        turnstileToken,
        website: (data.get('website') as string | null) ?? '',
      }),
    });
    if (res.ok) {
      statusEl.textContent = '✓ Feedback sent — thank you!';
      setTimeout(() => get<HTMLDialogElement>('feedback').close(), 2000);
    } else {
      const rawBody: unknown = await res.json();
      let errorMsg = res.statusText;
      if (rawBody && typeof rawBody === 'object' && 'error' in rawBody) {
        // After 'error' in rawBody, TypeScript narrows rawBody to include the key.
        const error: unknown = rawBody.error;
        if (typeof error === 'string') errorMsg = error;
      }
      statusEl.textContent = `Error: ${errorMsg}. Use "Copy report" to save your feedback.`;
    }
  } catch {
    statusEl.textContent = 'Could not send. Use "Copy report" to save your feedback.';
  } finally {
    get<HTMLButtonElement>('feedbackSubmit').disabled = false;
  }
});

get<HTMLButtonElement>('feedbackCopy').addEventListener('click', () => {
  const data = new FormData(get<HTMLFormElement>('feedbackForm'));
  const message = (data.get('message') as string | null)?.trim() ?? '';
  const category = data.get('category') as string ?? 'question';
  const contact = ((data.get('contact') as string | null) ?? '').trim();
  const diag = get<HTMLInputElement>('feedbackDiag').checked;
  const report = buildFeedbackReport(message, category, contact, diag);
  void navigator.clipboard.writeText(report).then(
    () => { get('feedbackStatus').textContent = '✓ Copied to clipboard.'; },
    () => { get('feedbackStatus').textContent = 'Could not access clipboard.'; },
  );
});

/* ---------- text ---------- */

/** Fonts by id: the bundled one, plus any file loaded this session or embedded in an opened project. */
const fonts = new Map<string, TextFont>();
/** Cap heights under this are unlikely to print as legible inlays at nozzle-sized strokes. */
const SMALL_TEXT_MM = 3;

const bundledFont: Promise<TextFont> = fetch(bundledFontUrl)
  .then((response) => response.arrayBuffer())
  .then((buffer) => {
    const font = loadFont(new Uint8Array(buffer), BUNDLED_FONT_ID, false);
    fonts.set(font.id, font);
    renderFontOptions(font.id);
    return font;
  });
bundledFont.catch((err) => statusError('bundledFont', `Bundled font failed to load: ${String(err)}`));

/** Rebuilds the font picker from the library, keeping or switching the selection. */
function renderFontOptions(selected = get<HTMLSelectElement>('textFont').value): void {
  const select = get<HTMLSelectElement>('textFont');
  select.replaceChildren(...[...fonts.values()].map((font) => {
    const option = document.createElement('option');
    option.value = font.id;
    option.textContent = font.bytes ? `${font.name} (loaded)` : font.name;
    return option;
  }));
  if (fonts.has(selected)) select.value = selected;
}

get<HTMLInputElement>('fontFile').addEventListener('change', async (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  input.value = '';
  const finish = sc.progress(input, 'Loading font…');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const font = loadFont(bytes, await fontIdOf(bytes), true);
    fonts.set(font.id, font);
    renderFontOptions(font.id);
    finish();
    success('font', `Loaded font ${font.name} from ${file.name}. It is embedded in saved projects that use it.`);
  } catch (err) {
    statusError('font', `${file.name}: ${String(err)}`);
  } finally {
    finish();
  }
});

get('addText').onclick = async () => {
  const face = current();
  if (!face) return;
  try {
    await bundledFont;
    if (face !== current()) return;
    const font = fonts.get(get<HTMLSelectElement>('textFont').value);
    if (!font) throw new Error('Choose a font first.');
    const size = get<HTMLInputElement>('textSize').value === '' ? NaN : textSizeMm;
    const before = snapshot(state);
    const { group, dropped } = addText(face, font, {
      text: get<HTMLTextAreaElement>('textValue').value,
      fontId: font.id,
      size,
      spacing: get<HTMLInputElement>('textSpacing').value === '' ? 0 : textSpacingMm,
      align: get<HTMLSelectElement>('textAlign').value as TextAlign,
    });
    // Recorded only once the text rendered, so a rejected one leaves no undo step.
    history.record(() => before);
    invalidate();
    syncHistoryButtons();
    syncTransformInputs();
    renderFaces();
    renderGroups();
    await kernelReady;
    queuePreview();
    const units = getPreferences().units;
    const small = size < SMALL_TEXT_MM ? ` Text under ${units === 'metric' ? SMALL_TEXT_MM : formatSummary(SMALL_TEXT_MM, units)} ${unitSuffix(units)} tall may not print cleanly.` : '';
    const lost = dropped.length ? ` Left out: ${dropped.join('; ')}.` : '';
    success('text', `Added "${group.name}" to ${face.label}: ${group.objects.length} glyphs, ${units === 'metric' ? size : formatField(size, units)} ${unitSuffix(units)} cap height.${small}${lost}`);
    // One text per placement is the common case: fold the block so the next task
    // is visible without scrolling past the same form twice.
    (get('addText').closest('details') as HTMLDetailsElement).open = false;
  } catch (err) {
    statusError('text', String(err));
  }
};

/* ---------- undo / redo ---------- */

/** Restores a snapshot; derived previews are rebuilt rather than undone. */
function restore(next: Workspace | null): void {
  if (!next) return;
  state = next;
  invalidate();
  syncHistoryButtons();
  showActiveFace({ frame: false });
  refreshWallWarnings();
}

get('undo').onclick = () => restore(history.undo(state));
get('redo').onclick = () => restore(history.redo(state));

/* ---------- placement shortcuts ---------- */

get<HTMLInputElement>('draft').onchange = () => {
  setDraft(get<HTMLInputElement>('draft').checked);
};

/** Switches between draft (untrimmed extrusions) and the exact trimmed preview. */
function setDraft(next: boolean): void {
  draft = next;
  draftMeshes.clear(); draftShape.clear();
  previewPlacement.clear();
  get<HTMLInputElement>('draft').checked = draft;
  document.body.classList.toggle('draft', draft);
  viewport.setHandles(handlesFor(activeGroup()));
  queuePreview();
  sc.setTransient(draft
    ? 'Draft preview: shapes are not trimmed to the part, so placing stays fast. Generate always trims them exactly.'
    : 'Exact preview: shapes are trimmed to the face and the part.', draft ? 'draft' : 'exact');
}

for (const input of document.querySelectorAll<HTMLInputElement>('input[name=scope]')) {
  input.onchange = () => {
    // Preserve sidebar scroll and group fold state across scope switches (spec 0042 §1, AC1).
    const content = get('sidebarContent');
    const sidebar = getComputedStyle(content).overflowY === 'visible' ? get('sidebar') : content;
    const savedScroll = sidebar.scrollTop;
    groupScope = input.value === 'group' ? 'group' : 'all';
    syncTransformInputs();
    renderGroups();
    sidebar.scrollTop = savedScroll;
    viewport.setHandles(handlesFor(activeGroup()));
    queuePreview();
  };
}

/** Resets the placement being edited; one undo step. */
function resetPlacement(): void {
  const placement = activePlacement();
  if (!placement) return;
  checkpoint();
  Object.assign(placement, groupScope === 'all' ? defaultPlacement() : resetGroupPlacement(current()!, activeGroup()!));
  syncTransformInputs();
  updateHandleSummary();
  renderGroups();
  queuePreview();
  status(groupScope === 'all' ? 'Placement reset for all groups.' : `Placement reset for ${activeGroup()!.name}.`);
}

get('reset').onclick = resetPlacement;

/**
 * Replaces the active face's groups after a regrouping action and selects one of them.
 * A split's groups have no slot, so rendering gives each colour its own, as an import does;
 * a merge keeps the first selected group's.
 */
function regroup(groups: Group[], selected: string[] = groups.slice(0, 1).map((group) => group.id)): void {
  const face = current()!;
  checkpoint();
  face.groups = groups;
  face.selectedGroupIds = selected;
  syncTransformInputs();
  renderFaces();
  renderGroups();
  queuePreview();
}

/** Past the slot limit a split colour prints in the closest slot, so say which. */
function splitStatus(message: string): void {
  const nearest = current()!.groups.filter((group) => paintColor(state.slots, group) !== group.color.toLowerCase());
  status(nearest.length
    ? `${message} All ${MAX_SLOTS} print slots are in use, so ${nearest.map((group) => group.name).join(', ')} will print in the closest slot colour.`
    : message);
}

get('byColor').onclick = () => {
  const face = current();
  if (!face?.objects.length) return;
  regroup(regroupObjects(face, groupsByColor));
  splitStatus(`Grouped ${face.objects.length} objects into ${face.groups.length} fill colours.`);
};

get('byObject').onclick = () => {
  const face = current();
  if (!face?.objects.length) return;
  regroup(regroupObjects(face, (objects) => objects.map((object) => createGroup(object.name, [object], object.color))));
  splitStatus(`Made ${face.groups.length} groups, one per object.`);
};

get('merge').onclick = () => {
  const face = current();
  if (!face || face.selectedGroupIds.length < 2) {
    status('Select two or more group rows (⇧ or ⌘/Ctrl-click), then create a group.');
    return;
  }
  nameGroup(get('merge'), activeGroup()?.name ?? 'Group', (name) => {
    const merged = mergeGroups(face.groups, face.selectedGroupIds, name);
    const parts = merged.filter((group) => !face.groups.includes(group));
    regroup(inDrawingOrder(merged, face.objects), parts.map((group) => group.id));
    if (parts.length > 1) status(`Made ${parts.length} “${name}” groups, one per SVG scale: a group holds one scale.`);
    return parts[0].id;
  });
};

// The picker owns the keyboard only while it is open, so the global shortcuts
// (0-9, arrows nudge, R) are untouched the rest of the time.
window.addEventListener('keydown', (event) => {
  // Dismiss the hold hint on Escape (spec 0041 D).
  if (event.key === 'Escape' && !get('holdHint').hidden) { hideHoldHint(); return; }
  // Escape closes the More drawer only when no modal dialog is open — a dialog
  // captures Escape natively, so the drawer must not interfere.
  if (event.key === 'Escape' && !get<HTMLElement>('moreDrawer').hidden && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    closeMoreDrawer();
    get<HTMLButtonElement>('moreBtn').focus();
    return;
  }
  if (event.key === 'Escape' && colors.cancel()) { event.preventDefault(); return; }
  if (picker.isOpen()) {
    if (event.key === 'Escape') { event.preventDefault(); picker.close(); viewport.setHoverOutline(null); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      picker.move(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Enter') { event.preventDefault(); picker.commit(); return; }
  }
  // Escape with no other UI open clears the group selection (Bambu Studio / Fusion
  // pattern). An input field's native Escape (blur/revert) is not suppressed: the
  // handler returns early when focus is inside any form control.
  if (event.key === 'Escape') {
    const inInput = (event.target as HTMLElement).closest('input,select,textarea') !== null;
    if (!event.defaultPrevented && !inInput && !(event.target as HTMLElement).isContentEditable && !document.querySelector('dialog[open]')) clearSelection();
    return;
  }
  const key = event.key.toLowerCase();
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (key === 's' || key === 'o')) {
    event.preventDefault();
    if (event.repeat || document.querySelector('dialog[open]')) return;
    // Commit a pending change (e.g. a face label) just as clicking the button does.
    if (event.target instanceof HTMLInputElement) event.target.blur();
    get(key === 's' ? 'save' : 'open').click();
    return;
  }
  const inField = (event.target as HTMLElement).closest('input,select,textarea') !== null;
  const editable = (event.target as HTMLElement).closest('input[type=text],input[type=number],textarea') !== null;
  // Unlike clipboard paste, this replaces another SVG. Require an explicit,
  // visible destination and never take the shortcut from an editor or dialog.
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && key === 'y') {
    if (get('sidebar').inert || inField || event.altKey || event.repeat || event.isComposing || picker.isOpen()
      || (event.target as HTMLElement).isContentEditable || document.querySelector('dialog[open]')) return;
    const button = document.querySelector<HTMLButtonElement>('#facesSection[open] .face.active .layout-row[open] .apply-mirror-y:enabled');
    if (button) { event.preventDefault(); button.click(); }
    return;
  }
  // Undo is app-wide: a file picker or a colour swatch is not a text editor, so
  // Ctrl+Z there must still undo the last edit rather than doing nothing.
  if ((event.metaKey || event.ctrlKey) && (key === 'z' || key === 'y') && !editable) {
    event.preventDefault();
    restore(key === 'y' || event.shiftKey ? history.redo(state) : history.undo(state));
    return;
  }
  // Layout clipboard shortcuts (spec 0014): Ctrl/⌘+Shift+C/V/M on the active face.
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && !editable) {
    if (key === 'c') {
      event.preventDefault();
      const face = current();
      if (face) copyLayout(face.id);
      return;
    }
    if (key === 'v') {
      event.preventDefault();
      const face = current();
      if (face) applyLayout(face.id);
      return;
    }
    if (key === 'm') {
      event.preventDefault();
      const face = current();
      if (face) applyLayout(face.id, 'x');
      return;
    }
  }
  // Text fields keep their own native undo and typing.
  if (inField) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const units = getPreferences().units;
  const step = toMillimetres(convertStep(event.shiftKey ? 1 : 0.1, units), units);
  const nudge: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
  };
  const placement = activePlacement();
  if (nudge[event.key] && placement) {
    event.preventDefault();
    // Holding an arrow key repeats; the run is one undo step, sealed on key up.
    checkpoint('nudge');
    // Nudge is typed in millimetres, so it needs the same layer conversion as a drag.
    const face = current();
    const [dx, dy] = toLayerUnits(face?.shared ?? defaultPlacement(), groupScope === 'all' ? 'shared' : 'group', nudge[event.key][0], nudge[event.key][1]);
    placement.x += dx;
    placement.y += dy;
    syncTransformInputs();
    updateHandleSummary();
    queuePreview();
    return;
  }
  if (key === 'r') {
    resetPlacement();
    return;
  }
  if (/^[0-9]$/.test(event.key)) {
    // Group cards number themselves `index + 1`, so key `1` toggles the first
    // group, …, `9` the ninth, and `0` the tenth. Keys past the group count do
    // nothing.
    const target = current()?.groups[(Number(event.key) + 9) % 10];
    if (!target) return;
    checkpoint();
    target.visible = !target.visible;
    renderGroups();
    queuePreview();
  }
});

window.addEventListener('keyup', (event) => {
  if (event.key.startsWith('Arrow')) seal();
});

/* ---------- export ---------- */

/** True while a generate is clipping, so a second click cannot start another. */
let generating = false;

/**
 * Resolves after the browser has painted, not after a microtask.
 *
 * Clipping is a chain of already-resolved `await`s, so the whole generate used to
 * run before the first frame: the page froze on a large SVG and the "Generating
 * bodies…" status and the disabled button were never drawn, which reads as a dead
 * button. Yielding one frame is what makes the progress visible.
 */
const nextPaint = (): Promise<void> => new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve, 0));
});

get('generate').onclick = async () => {
  if (generating) return;
  generating = true;
  get<HTMLButtonElement>('generate').disabled = true;
  const finish = sc.progress(get('generate'), 'Generating bodies…');
  const job = source;
  try {
    if (!source || !state.faces.some((face) => face.groups.length)) throw new Error('Load a model, add a face and load artwork for it.');
    // The serial marks the state the click asked about. It is taken here, before
    // the frame yield below, so the yield and the clip are both inside the window
    // an edit can invalidate; taking it afterwards would leave no reachable case.
    const serial = ++editSerial;
    await kernelReady;
    await nextPaint();
    if (job !== source) return;
    const produced = await generateBodies(source, state.faces, state.slots);
    if (job !== source) return;
    // An edit, a project open or a model load during the await makes this result
    // stale; never claim bodies that no longer match what is on screen.
    if (serial !== editSerial) { statusError('generate', 'The artwork changed while generating; press Generate bodies again.'); return; }
    const notes: string[] = [];
    if (produced.excluded.length) notes.push(`Left out: ${produced.excluded.map((entry) => `${entry.name} (${entry.group.visible ? 'excluded' : 'hidden'})`).join(', ')}.`);
    if (produced.missing.length) notes.push(`Not on the face, so left out: ${produced.missing.join(', ')}.`);
    if (produced.trimmed.length) notes.push(`Partly outside the owning body, so trimmed: ${produced.trimmed.join(', ')}.`);
    // Outline bands that could not be built are reported, never silently dropped:
    // the file would otherwise carry an unbordered mark the user asked to border.
    if (produced.notes.length) notes.push(`Outline: ${produced.notes.join('; ')}.`);
    if (state.slots.length === MAX_SLOTS) notes.push('Slot limit reached. Check the nearest-colour assignments.');
    const note = notes.length ? ` ${notes.join(' ')}` : '';
    if (!produced.bodies.length) {
      // Nothing to export: keeping `generated` true enabled the export buttons for
      // a file with no artwork body in it.
      invalidate();
      statusError('generate', `Generated no bodies: nothing is visible with a non-zero depth on a face.${note}`);
      return;
    }
    result = produced;
    generated = true;
    resultIsStale = false;
    syncExportButtons();
    const generateRisks = new Map<string, string>();
    enterResultView();
    const count = produced.bodies.length;
    // An open edge means the body is not a closed solid; a slicer has to repair it.
    const open = produced.bodies.filter((body) => edgeCounts(body.mesh).free > 0).map((body) => body.name);
    const closed = open.length ? ` Not watertight: ${open.join(', ')}; a slicer may need to repair ${open.length === 1 ? 'it' : 'them'}.` : ' All watertight.';
    for (const [i, name] of open.entries()) generateRisks.set(`open:${i}`, `Not watertight: ${name}. Check repairs in your slicer.`);
    for (const [i, name] of produced.trimmed.entries()) generateRisks.set(`trim:${i}`, `Trimmed to owning body: ${name}`);
    sc.setGenerated(generateRisks);
    refreshWallWarnings();
    const faces = state.faces.filter((face) => face.groups.some(exportsGroup)).length;
    finish();
    success('generate', `Generated ${count} bod${count === 1 ? 'y' : 'ies'} on ${faces} face${faces === 1 ? '' : 's'}.${closed}${note} Ready to export.`);
    void warnOfOverlap(produced);
  } catch (err) {
    if (job !== source) return;
    invalidate();
    statusError('generate', err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  } finally {
    finish();
    generating = false;
    get<HTMLButtonElement>('generate').disabled = false;
  }
};

/** Starts after Generate shows as done, so the check never delays it (spec 0002 AC7). */
async function warnOfOverlap(produced: Generated): Promise<void> {
  // An edit drops the result, and the next Generate runs its own check.
  const wanted = () => result === produced && !generating;
  await nextPaint();
  if (!wanted()) return;
  const warning = await overlapWarning(produced.bodies, wanted);
  if (wanted()) sc.setOverlap(warning);
}

get('viewResult').onclick = () => {
  if (viewMode === 'result') {
    exitResultView();
    // Restore the placement preview for the active face.
    showActiveFace({ frame: false });
  } else if (generated) {
    enterResultView();
  }
};

get<HTMLInputElement>('rawExport').onchange = () => {
  exportMode = get<HTMLInputElement>('rawExport').checked ? 'raw' : 'pocketed';
  get('uncutBadge').hidden = exportMode !== 'raw';
  status(exportMode === 'raw'
    ? 'Raw export: the model is left whole; a slicer that supports negative parts can cut the pockets.'
    : 'Pocketed export: each inward artwork body is cut out of the model.');
};

wireExportButtons(get('export3mf'), {
  state: () => ({ source, result, generated, mode: exportMode, stem: downloadStem(), slots: state.slots, sourceSlot: state.sourceSlot }),
  begin: () => sc.progress(get('export3mf'), 'Building the 3MF…'),
  nextPaint,
  onError: message => statusError('export', message),
  onExportComplete: text => {
    sc.setLatestExport(text);
    success('export', `Exported ${text} Open it in your slicer.`);
  },
});

/* ---------- project save / open ---------- */

get('save').onclick = async () => {
  const serial = ++saveSerial;
  const finish = sc.progress(get('save'), 'Saving project…');
  try {
    if (!source || !modelBytes) throw new Error('Load a model before saving.');
    // serialize awaits the model hash before reading the faces. Freeze exactly
    // the work this click requested and let the next edit undo back to it.
    seal();
    const saving = snapshot(state);
    const name = `${downloadStem()}.inlayr`;
    const parts = draftParts()!;
    const text = await serializeProject({
      ...saving,
      model: { name: modelName, bytes: modelBytes },
      fonts: [...fonts.values()].flatMap((font) => (font.bytes ? [{ id: font.id, name: font.name, bytes: font.bytes }] : [])),
    });
    const key = jobKey(await parts.hash, parts.stem);
    if (serial !== saveSerial) return;
    download(new TextEncoder().encode(text), name, 'application/json');
    savedState = saving;
    // The save names the project: the file is now the record (finding 5).
    projectName = fileStem(name);
    // The file is the record now; a recovery draft would only be a stale duplicate.
    void autosave?.discard(key).catch(() => {});
    syncDirtyState();
    syncOpenState();
    const count = saving.faces.length;
    finish();
    success('save', `Saved ${name}: ${count} face${count === 1 ? '' : 's'}.`);
  } catch (err) {
    if (serial === saveSerial) statusError('save', String(err));
  } finally {
    finish();
  }
};

get('open').onclick = () => get<HTMLInputElement>('projectFile').click();

/**
 * Everything a project open does after reading the bytes, shared by the file
 * picker and a recovery draft (spec 0040), so a draft is opened by exactly the
 * code that opens a file: the same parse, migration, hash check and validation.
 */
async function prepareProject(
  origin: string, read: () => Promise<string>, projectName: string | null, restoredKey?: string,
): Promise<PreparedJob> {
  const { project, modelBytes: bytes, fonts: embedded } = await parseProject(await read(), getPreferences().sourceColor);
  const { mesh: model, leftOut } = readModelFile(project.model.name, bytes.buffer as ArrayBuffer);
  if (!model.triVerts.length) throw new Error('Project model has no triangles');
  await bundledFont;
  const projectFonts = new Map(embedded.map((entry) => [entry.id, loadFont(entry.bytes, entry.id, true)]));
  // Rebuild every face before touching app state, so a bad file changes nothing.
  const workspace = restoreWorkspace(project, model, { fonts: (id) => fonts.get(id) ?? projectFonts.get(id) });
  // Restore resolves the references, but malformed values can still fail
  // while formatting a card. Reject those before disposing the old job.
  const validPlacement = (p: Placement) => Number.isFinite(p.x) && Number.isFinite(p.y)
    && Number.isFinite(p.rotation) && Number.isFinite(p.scaleX) && Number.isFinite(p.scaleY);
  for (const face of workspace.faces) {
    if (typeof face.label !== 'string' || !validPlacement(face.shared) || face.groups.some((group) =>
      typeof group.name !== 'string' || typeof group.color !== 'string' || !validPlacement(group.placement)
      || !Number.isFinite(group.depth) || !Number.isFinite(group.clearance)
      || group.underprint.some((layer) => !Number.isFinite(layer.thickness) || typeof layer.color !== 'string')
      || (group.outline && (!Number.isFinite(group.outline.width) || typeof group.outline.color !== 'string')))) {
      throw new Error('Project contains invalid face or group settings');
    }
  }
  const groups = workspace.faces.reduce((total, face) => total + face.groups.length, 0);
  return {
    mesh: model, bytes, name: project.model.name, workspace, projectName: projectName ?? undefined, embeddedFonts: projectFonts,
    restoredKey,
    message: `Opened ${origin}: ${workspace.faces.length} face${workspace.faces.length === 1 ? '' : 's'}, ${groups} group${groups === 1 ? '' : 's'}. Generate bodies to export.${leftOutSentence(leftOut)}`,
  };
}

get<HTMLInputElement>('projectFile').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return cancelLoad();
  input.value = '';
  void replaceJob('open', 'Opening project…', 'open this project',
    () => prepareProject(file.name, () => file.text(), fileStem(file.name)),
    '', () => { get<HTMLButtonElement>('moreBtn').focus(); },
  );
});

/* ---------- recovery drafts (spec 0040) ---------- */

/**
 * A draft is the exact bytes a Save would write, plus what identifies the job it
 * belongs to. The store is opened lazily: loading the app touches no IndexedDB
 * (spec 0021), and only a write or a look for an existing draft opens it.
 */
const draftStore: DraftStore = openRecovery();

/** The job key, computed once per model: hashing megabytes on every draft would not pay. */
let keyed: { bytes: Uint8Array; stem: string; hash: Promise<string> } | null = null;

function draftParts(): { hash: Promise<string>; stem: string } | null {
  if (!modelBytes) return null;
  const stem = downloadStem();
  if (!keyed || keyed.bytes !== modelBytes || keyed.stem !== stem) {
    keyed = { bytes: modelBytes, stem, hash: sha256(modelBytes) };
  }
  return keyed;
}

autosave = createAutosave({
  store: draftStore,
  onDisabled: (message) => {
    autosaveIsOff = true;
    get('autosaveOff').textContent = message;
    get('autosaveOff').hidden = false;
    syncStateLine();
    status(message);
  },
});

/** The live job as a draft, or null when there is nothing a reload could lose. */
async function draftSource(): Promise<DraftSource | null> {
  const parts = draftParts();
  if (!parts || !source || !modelBytes) return null;
  // Freeze the same state a Save would: an edit during the hash is not part of it.
  const saving = snapshot(state);
  if (savedState && !hasUnsavedChanges(saving, savedState)) return null;
  const bytes = await serializeProject({
    ...saving,
    model: { name: modelName, bytes: modelBytes },
    fonts: [...fonts.values()].flatMap((font) => (font.bytes ? [{ id: font.id, name: font.name, bytes: font.bytes }] : [])),
  });
  return { key: jobKey(await parts.hash, parts.stem), version: PROJECT_VERSION, modelHash: await parts.hash, projectName, bytes };
}

/** Best effort only: the browser can tear down the tab before the transaction commits. */
window.addEventListener('pagehide', () => { void autosave?.flush(); });

let offeredDraft: Draft | null = null;

function hideRecovery(): void {
  const wasOffered = draftIsOffered;
  offeredDraft = null;
  draftIsOffered = false;
  get('recovery').hidden = true;
  syncStateLine();
  // Close the More drawer that displayed the recovery callout.
  closeMoreDrawer();
  // Return focus to the skip link only when a draft was on offer (AC16/AC12:
  // Tab after Restore/Discard reaches Generate). A plain file load must not
  // capture focus here; it returns focus to the trigger button instead.
  if (wasOffered) {
    focusSkipLink();
  }
}

/**
 * The offer, shown once on arrival. Restore and Discard are both clicks; nothing
 * replaces the empty job, and a draft that cannot be opened is either deleted as
 * damaged or offered with the same refusal a file would get (spec 0003 AC3).
 *
 * The More drawer opens with the callout at the top and focus on Restore (or
 * Discard for a newer draft). The state line shows "Draft" while the offer stands.
 */
function offerDraft(draft: Draft, usable: boolean): void {
  offeredDraft = draft;
  draftIsOffered = true;
  const when = new Date(draft.savedAt).toLocaleString();
  get<HTMLButtonElement>('recoveryRestore').hidden = !usable;
  // Unhide before writing the text, so the live region is on screen when it
  // changes; a region revealed in the same task as its content is not announced.
  get('recovery').hidden = false;
  get('recoveryText').textContent = usable
    ? `Unsaved draft of ${draft.projectName ?? 'this job'} from ${when}.`
    : `A draft of ${draft.projectName ?? 'this job'} from ${when} was written by a newer inlayr and cannot be opened here.`;
  // Open the More drawer so the callout is visible; focus on Restore (or Discard).
  openMoreDrawer();
  syncStateLine();
}

async function lookForDraft(): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    if (welcomeDue) openDialog('welcome');
    return;
  }
  let offered = false;
  try {
    // Listing first, because opening would create an empty database for a visitor
    // who has never made a draft (spec 0021's no-storage-on-load invariant).
    // `findOffer` skips a damaged record and deletes it on a best-effort basis, so
    // a browser that refuses deletes still offers the newest good draft behind it.
    if (await recoveryExists(indexedDB)) {
      const found = await findOffer(draftStore, PROJECT_VERSION);
      if (found) {
        offerDraft(found.draft, found.usable);
        offered = true;
      }
    }
  } catch {
    // A browser that refuses to read its database has no draft to offer; the
    // write path reports the same failure once, beside the project controls.
  }
  // A draft, when there is one, is the first thing on screen: the welcome would
  // be a modal over it, so this visit skips the tour entirely. Someone with
  // unsaved work is not being onboarded, and a welcome that appeared after
  // Restore would cover the job they just asked for. Nothing is lost: the flag is
  // not written, so the welcome is due again on the next clean visit (spec 0024).
  if (!offered && welcomeDue) openDialog('welcome');
}

get('recoveryRestore').addEventListener('click', () => {
  const draft = offeredDraft;
  if (!draft) return;
  hideRecovery();
  void replaceJob(
    'recoveryRestore', 'Restoring draft…', 'restore this draft',
    () => prepareProject('your unsaved draft', () => Promise.resolve(draft.bytes), draft.projectName, draft.key),
    'Draft: ',
  );
});

get('recoveryDiscard').addEventListener('click', () => {
  const draft = offeredDraft;
  if (!draft) return;
  hideRecovery();
  if (!autosave) return;
  void autosave.discard(draft.key).then(
    () => success('discard', 'Recovery draft discarded.'),
    () => statusError('discard', 'Could not delete the recovery draft. It may be offered again.'),
  );
});

showActiveFace();
syncDirtyState();
syncExportButtons();
void lookForDraft();

/* ---- WebGL context loss + WASM init failure (Commit 4) ---- */
function showRuntimeSupportPanel(reason: string): void {
  renderSupportPanel(
    'Something went wrong',
    `${reason}. Reload to try again, or open inlayr in a current version of Chrome, Edge, Firefox, or Safari.`,
    [`Reason: ${reason}`, `Version: ${appVersion}`, `User agent: ${navigator.userAgent}`].join('\n'),
  );
}

// Catch WebGL context loss.
get('view').addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  showRuntimeSupportPanel('The WebGL context was lost');
});

// Catch WASM init failure.
kernelReady.catch((err: unknown) => {
  showRuntimeSupportPanel(`the 3D engine failed to initialise: ${err instanceof Error ? err.message : String(err)}`);
});

/**
 * Test hook for the end-to-end suite.
 *
 * The alternative is clicking guessed pixel coordinates, which cannot tell a
 * broken face pick from a mis-aimed click. This exposes only what a test needs to
 * act deterministically: the screen point of a spot on a face's plane, and the
 * authoring state to assert against.
 */
declare global {
  interface Window {
    /** Cloudflare Turnstile widget API (loaded on demand from challenges.cloudflare.com). */
    turnstile?: {
      render(el: string | HTMLElement, opts: { sitekey: string; action?: string }): void;
      getResponse(): string | undefined;
    };
    /** Callback invoked by the Turnstile script once it has loaded. */
    onTurnstileLoad?(): void;
    inlayr: {
      faceScreenPoint(faceId: string | null, u: number, v: number): { x: number; y: number } | null;
      faces(): { id: string; label: string; triangles: number; groups: string[] }[];
      activeFaceId(): string | null;
      canvasRect(): { x: number; y: number; width: number; height: number };
      /** Returns to a 3/4 view where several faces are pickable. */
      frameModel(): void;
      setView(view: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso'): void;
      cameraDirection(): number[];
      cameraState(): { direction: number[]; up: number[]; moving: boolean };
      viewCubeState(): { x: number; y: number; size: number; ringRadius: number; centreFace: string | null } | null;
      viewCubePoint(target: [number, number, number] | 'home' | 'ring' | 'up' | 'down' | 'left' | 'right', angle?: number): { x: number; y: number } | null;
      cursorAt(x: number, y: number): string;
      /** Screen span of a rendered mesh, so a test can aim at the model itself. */
      modelScreenBox(): { x: number; y: number; width: number; height: number } | null;
      /** The active group's handles in face-plane millimetres, for aiming tests. */
      handles(): { center: [number, number]; corners: [number, number][]; edges: [number, number][]; rotationRadius: number; ring: boolean } | null;
      /** World-space bounds of each drawn preview mesh, for verifying the transform. */
      previewBounds(): { id: string; min: number[]; max: number[]; color: string }[];
      /** Ids the click-and-hold picker is offering, topmost first; empty when closed. */
      pickerRows(): string[];
      /** The first group selected on the active face, or null. */
      activeGroupId(): string | null;
      /** The explicit selectedGroupIds of the active face (empty when nothing is selected). */
      selectionIds(): string[];
      /** The group currently outlined for hover, from the canvas or a group row; null when none. */
      hoveredGroupId(): string | null;
      /** Whether the hover outline's line segments are drawn on the canvas; false when no group is hovered. */
      hoverOutlineDrawn(): boolean;
      /** Whether the solid active-group outline is drawn on the canvas. */
      activeOutlineDrawn(): boolean;
      /** Ids drawn with the dashed "also selected" outline, in selection order. */
      selectionOutlineIds(): string[];
      /** A face-plane point whose topmost group is `id`, or null if fully covered. */
      groupPoint(groupId: string): [number, number] | null;
      /** How many times the preview has been rebuilt; hover and select must not move it. */
      previewBuilds(): number;
      /** Group ids under a face-plane point, topmost first. */
      groupsAtPoint(u: number, v: number): string[];
      /** A point where `count` groups overlap, for aiming at a stack. */
      overlapPoint(count: number): [number, number] | null;
      /** Recorded undo steps, so a test can prove a change was not one. */
      undoDepth(): number;
      /** Current view mode: 'placement' (editing) or 'result' (generated bodies). */
      viewMode(): 'placement' | 'result';
      /** Whether the view-result button is currently visible. */
      viewResultVisible(): boolean;
      /** The session layout clipboard, or null when empty (spec 0014). */
      layoutClipboard(): CopiedLayout | null;
      /** Shared placement of the named face, for asserting paste results (spec 0014). */
      faceShared(faceId: string): Placement | null;
      /** Named group's placement on the named face (spec 0014). */
      groupPlacement(faceId: string, groupName: string): Placement | null;
      /** Named group's depth on the named face (spec 0014). */
      groupDepth(faceId: string, groupName: string): number | null;
      /** Physical placement dimensions and lock state for the size control (spec 0036). */
      placementSizeState(): { dimensions: { width: number; height: number }; locked: boolean };
      /** Test hook: toggle raw/pocketed export without opening the More drawer. */
      setRawExport(raw: boolean): void;
      /** Test hook: trigger Save project without clicking the hidden drawer button. */
      save(): void;
    };
  }
}

window.inlayr = {
  faceScreenPoint(faceId, u, v) {
    const face = faceId ? state.faces.find((entry) => entry.id === faceId) : current();
    if (!face) return null;
    // The viewport's plane basis follows the active face, so only the active one
    // can be projected without moving the camera.
    if (face.id !== state.activeFaceId) return null;
    return viewport.facePointToScreen(u, v);
  },
  faces: () => state.faces.map((face) => ({
    id: face.id, label: face.label, triangles: face.triangles.length,
    groups: face.groups.map((group) => group.name),
  })),
  activeFaceId: () => state.activeFaceId,
  canvasRect: () => {
    const rect = get('view').querySelector('canvas')!.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  },
  frameModel: () => viewport.frameModel(),
  cameraDirection: () => viewport.cameraState().direction,
  cameraState: () => viewport.cameraState(),
  viewCubeState: () => viewport.viewCubeState(),
  viewCubePoint: (target, angle) => {
    const point = viewport.viewCubePoint(target, angle);
    if (!point) return null;
    const rect = viewport.renderer.domElement.getBoundingClientRect();
    return { x: point.x + rect.left, y: point.y + rect.top };
  },
  cursorAt: (x, y) => {
    const element = document.elementFromPoint(x, y);
    return element ? getComputedStyle(element).cursor : '';
  },
  handles: () => {
    // Ask the viewport, which holds what is actually drawn: `handlesFor` only
    // derives geometry and is not installed as the active handles until a preview
    // frame runs.
    const drawn = viewport.transformHandles;
    return drawn ? { center: drawn.center, corners: drawn.corners, edges: drawn.edges, rotationRadius: drawn.rotationRadius, ring: drawn.ring } : null;
  },
  setView: (view) => viewport.setView(view),
  previewBounds: () => viewport.previewBounds(),
  pickerRows: () => picker.rows(),
  activeGroupId: () => activeGroup()?.id ?? null,
  selectionIds: () => current()?.selectedGroupIds ?? [],
  hoveredGroupId: () => viewport.hoveredGroupId(),
  hoverOutlineDrawn: () => viewport.hoverOutlineVisible(),
  activeOutlineDrawn: () => viewport.activeOutlineVisible(),
  selectionOutlineIds: () => viewport.selectionOutlineIds(),
  groupPoint: (groupId) => {
    const face = current();
    if (!face) return null;
    // Sample the group's own placed bounds on a grid and return a point where it is
    // the topmost hit, so a test aims at a group rather than at a pixel.
    const target = face.groups.find((group) => group.id === groupId);
    if (!target) return null;
    const bounds = placedBounds([target], face.shared);
    const steps = 24;
    // Sample cell midpoints, not grid nodes: node 0 is the group's own bounding
    // edge, and a boundary point flips in/out on float noise between this hook
    // and the pointer's ray-to-plane mapping. Midpoints are robustly interior,
    // like overlapPoint's margin check.
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        const u = bounds.min[0] + ((bounds.max[0] - bounds.min[0]) * (i + 0.5)) / steps;
        const v = bounds.min[1] + ((bounds.max[1] - bounds.min[1]) * (j + 0.5)) / steps;
        if (groupsAt(face.groups, face.shared, u, v)[0] === groupId) return [u, v];
      }
    }
    return null;
  },
  previewBuilds: () => previewBuilds,
  undoDepth: () => history.depth,
  viewMode: () => viewMode,
  viewResultVisible: () => !get<HTMLButtonElement>('viewResult').hidden,
  groupsAtPoint: (u, v) => {
    const face = current();
    return face ? groupsAt(face.groups, face.shared, u, v) : [];
  },
  overlapPoint: (count) => {
    const face = current();
    if (!face) return null;
    // Scan the artwork's placed bounds for a point inside at least `count` groups.
    // Imported groups are fitted independently, so the overlap has to be found in
    // the placed coordinates rather than assumed from the SVG's own layout.
    const bounds = placedBounds(face.groups, face.shared);
    const steps = 60;
    // Require the point to be robustly interior: the same groups under a nearby
    // point too. A point on a group's edge is not what a user aims at, and a test
    // that aims there fails on a rounding difference between the hit test and the
    // pointer's own ray-to-plane mapping.
    const margin = 0.4;
    const stable = (u: number, v: number): boolean => {
      const here = groupsAt(face.groups, face.shared, u, v);
      if (here.length < count) return false;
      return [[margin, 0], [-margin, 0], [0, margin], [0, -margin]]
        .every(([du, dv]) => groupsAt(face.groups, face.shared, u + du, v + dv).length >= count);
    };
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        const u = bounds.min[0] + ((bounds.max[0] - bounds.min[0]) * i) / steps;
        const v = bounds.min[1] + ((bounds.max[1] - bounds.min[1]) * j) / steps;
        if (stable(u, v)) return [u, v];
      }
    }
    return null;
  },
  modelScreenBox: () => {
    if (!source) return null;
    // Project the model's bounds corners to find where it actually is on screen.
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < source.vertProperties.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const value = source.vertProperties[i + axis];
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) {
      const projected = viewport.projectWorld(x, y, z);
      if (!projected) return null;
      x0 = Math.min(x0, projected.x); x1 = Math.max(x1, projected.x);
      y0 = Math.min(y0, projected.y); y1 = Math.max(y1, projected.y);
    }
    const rect = get('view').querySelector('canvas')!.getBoundingClientRect();
    return { x: rect.x + x0, y: rect.y + y0, width: x1 - x0, height: y1 - y0 };
  },
  layoutClipboard: () => layoutClipboard,
  faceShared: (faceId) => state.faces.find((f) => f.id === faceId)?.shared ?? null,
  groupPlacement: (faceId, groupName) => {
    const face = state.faces.find((f) => f.id === faceId);
    return face?.groups.find((g) => g.name === groupName)?.placement ?? null;
  },
  groupDepth: (faceId, groupName) => {
    const face = state.faces.find((f) => f.id === faceId);
    const group = face?.groups.find((g) => g.name === groupName);
    return group !== undefined ? group.depth : null;
  },
  placementSizeState: () => {
    const s = readSizeState();
    return { dimensions: s.dimensions, locked: s.locked };
  },
  setRawExport: (raw: boolean) => {
    exportMode = raw ? 'raw' : 'pocketed';
    get<HTMLInputElement>('rawExport').checked = raw;
    get('uncutBadge').hidden = !raw;
    status(raw
      ? 'Raw export: the model is left whole; a slicer that supports negative parts can cut the pockets.'
      : 'Pocketed export: each inward artwork body is cut out of the model.');
  },
  save: () => { get<HTMLButtonElement>('save').click(); },
};
