/** The static page markup that main.ts mounts into `#app`. */

/** When true, a "Source" link to the repo appears in the More drawer (AGPL §13, spec 0019). */
declare const SHOW_SOURCE_LINK: boolean;

import lockupRaw from '../assets/images/logo-lockup.svg?raw';
import appIconUrl from '../assets/images/app-icon.svg?url';

const REPO_URL = 'https://github.com/lowside/inlayr';
const sourceLink = SHOW_SOURCE_LINK
  ? `<a href="${REPO_URL}" target="_blank" rel="noopener">Source</a>`
  : '';

export function pageTemplate(appVersion: string): string {
  return `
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
    <p id="modelNote" class="inline-notice notice-warning" hidden></p>
    <div class="compact-source svg-source" id="svgSource">
      <span class="source-label" id="svgFaceCount" hidden></span>
      <span class="loaded reason inline-notice notice-warning" id="svgLoaded"></span>
      <button type="button" class="source-action" id="addSvgBtn" disabled>Add SVG</button>
      <input id="svg" type="file" accept=".svg" multiple disabled class="hidden-picker" tabindex="-1" aria-hidden="true">
      <input id="replaceSvg" type="file" accept=".svg" class="hidden-picker" tabindex="-1" aria-hidden="true">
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
      <button type="button" id="chooseFace" class="link-button" disabled>Choose a face from a list</button>
      <div id="faceList" class="face-list" hidden>
        <label for="faceSelect">Faces</label>
        <select id="faceSelect" size="8" aria-describedby="faceListHint"></select>
        <p id="faceListHint" class="hint">Up and Down arrows move through the faces. Enter uses one. Esc cancels.</p>
        <p id="faceListCount" class="hint" hidden></p>
        <p id="faceListWalls" class="hint" role="status"></p>
        <div class="toolbar">
          <button type="button" id="useFace">Use face</button>
          <button type="button" id="cancelFace">Cancel</button>
        </div>
      </div>
      <div id="faces"></div>
    </details>
    <details id="textSection" class="text sidebar-section" aria-label="Text">
      <summary><span id="textTitle">Add text</span> <span class="loaded" id="textLoaded"></span> <span id="textHint" class="section-hint"></span></summary>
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
      <p id="textNote" class="hint" hidden></p>
      <div class="textActions">
        <button id="addText" type="button" disabled>Add text</button>
        <button id="cancelText" type="button" hidden>Cancel</button>
      </div>
    </details>
    <details id="transform" class="transform sidebar-section">
      <summary>Placement <span id="transformFor"></span> <span id="placementUnlockHint" class="section-hint"></span></summary>
      <div class="transform-content">
        <div class="scope" role="group" aria-label="Transform scope">
          <label><input type="radio" name="scope" value="all" checked> All groups</label>
          <label><input type="radio" name="scope" value="group"> Selected groups</label>
        </div>
        <p id="placementLine" class="hint" hidden></p>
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
          <div id="wrapRow" hidden>
            <label class="toggle"><input id="wrap" type="checkbox" aria-describedby="wrapHint"> Follow the surface</label>
            <p id="wrapHint" class="hint"></p>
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
      <label class="minFloor">Warn when less than <input id="minFloor" type="number" min="0"> <span id="minFloorUnit">mm</span> is left under an inlay (0 turns it off)</label>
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
        <li><strong>Click a flat face</strong> on the 3D model to add it. Spin the view by dragging the background. Without a mouse, Tab to <strong>Choose a face from a list</strong> in the Faces section (the link shows when it has focus): Up and Down arrows move through the faces, Enter uses one and Esc cancels. Each name says which way the face points.</li>
        <li><strong>Add artwork</strong> — click <strong>Add SVG</strong>, available once you have added a face, or drop the file on the page to add an SVG to the active face (additive; use the Remove button in the artwork list to remove one). Each SVG is sized to fit the face on its own. Select several SVGs to assign each to a different existing face; those assignments replace the first artwork on each face. To swap in a newer version of a drawing, open Files and click <strong>Replace</strong> beside it: group settings are kept by name. You can also type text in the Add text section.</li>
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
        <dt>Follow the surface</dt><dd>Shown in Placement when you click the outside of a round wall, such as the side of a mug. On takes inward artwork around the wall at an even depth, in the preview and the 3MF. Off cuts it straight in, which is deep in the middle and shallow at the sides. It is off to start with. While you drag, artwork is drawn straight; let go to see it around the wall. Artwork that reaches past the wall that was found, or into a hole, is named before you generate. Cones, domes, the insides of holes and raised artwork are always cut straight.</dd>
        <dt>Clip to owning body</dt><dd>New faces clip artwork and cut pockets only on the connected body you clicked. Uncheck this on a face to let inward artwork span bodies. Older projects open with it off. Touching STL parts can weld into one body. Pocketed 3MF files list each source body separately; raw export keeps one untouched source.</dd>
        <dt>Colour groups</dt><dd>Regions from your SVG grouped by &lt;g&gt; elements (or by fill colour). Each group exports as one body with one colour. <strong>By fill colour</strong> makes more than one group of a colour when another colour is drawn in between, so shapes on top still print. They share a print slot. If that takes more than 8 extra groups, as in many traced pictures, each colour keeps one group and a message says that some shapes will be hidden. A very detailed drawing in which colours overlap can also keep one group per colour, and a message says that some shapes may print under others.</dd>
        <dt>Change colour</dt><dd>Use a swatch for a new colour or its name for the job palette. The colour you choose is the colour that prints, and other groups keep theirs. ≈ means the nearest name. Moving objects keeps the destination colour; merging keeps the first selection’s colour. A group prints in one colour: if its artwork has several, <strong>By fill colour</strong> regroups the face so each prints in its own. <strong>Use artwork colour</strong> restores the original fill that shows the most area, without changing the SVG.</dd>
        <dt>Print slots</dt><dd>Each artwork colour gets its own filament slot, on import and with <strong>By fill colour</strong>. Choosing a colour uses the slot that has it, or adds one, up to 16. A colour change removes any unnamed slot it empties; slots you named, added or coloured in Settings stay. You can also choose a print slot on each group, base and outline. Change slot names, colours and the source slot in Settings. To use fewer filaments, choose <strong>Merge…</strong> beside a slot there: every fill, base layer and outline on it moves to the slot you pick, in one undo step. Later slots renumber; a slot still named “Filament” plus its own number takes the new one, and any other name stays. Model colour seeds new projects only. Preview and 3MF use the assigned slots. Standard 3MF carries names, colours and a legend, not guaranteed slicer or AMS assignments. Check similar colours in your slicer.</dd>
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
        <dt><span class="strokeKey solid"></span>Solid outline</dt><dd>The <strong>active group</strong>: with <strong>Selected groups</strong> chosen in Placement, X, Y, Rotation and Depth are its own. Its card carries a filled disc and the words "Active group".</dd>
        <dt><span class="strokeKey dashed"></span>Dashed outline</dt><dd><strong>Also selected</strong>: extra groups you added with ⇧-click or ⇧+Enter. With <strong>Selected groups</strong> chosen, one box goes round all the selected groups: dragging, turning, resizing, Fit, Centre and Reset act on them as one piece. "From selection" merges them.</dd>
        <dt><span class="strokeKey dotted"></span>Fine dotted outline</dt><dd>The <strong>group under the pointer</strong> or the <strong>picker row the arrow keys are on</strong>. It is a preview of what a press or Enter would act on, not a selection, so it never changes what the fields edit.</dd>
        <dt>Hidden or excluded</dt><dd>Visible off hides the artwork without changing depth. Turn off Include in export or enter zero distance to exclude it. All groups depth edits skip both hidden and excluded groups. Include restores the saved signed depth, form and layer height without changing visibility. With no saved depth, enter a nonzero distance or signed layer count and choose Include, or press Escape to cancel.</dd>
      </dl>
      <p class="hint">The same three ranks appear in the group list, so the model and the list never disagree. Cards are reachable with Tab; Enter selects a card and ⇧+Enter adds it to the selection.</p>
    </section>
    <section>
      <h3>X and Y</h3>
      <p>X and Y give the position of the middle of your drawing, measured from the middle of the face. In version 0.2.1 and earlier they were measured from the balance point of the face, so older notes can differ on lopsided faces.</p>
    </section>
    <section>
      <h3>Apply artwork to another face</h3>
      <p>Open <strong>Layout actions</strong> on the active face. Choose another face with at least one group, then apply as-is, mirrored left to right (X) or top to bottom (Y). This replaces its SVG list and grouping, keeping its own colours, print assignments and typed text; groups beyond its count keep the colour and print slot they had on the source face. The two faces stay independent. Undo restores the previous artwork.</p>
      <p>Use <strong>Copy layout</strong> and <strong>Paste layout</strong> instead to keep the other SVG and match groups by name. If several share a name, each takes the settings from the same SVG.</p>
    </section>
    <section>
      <h3>Change text you have placed</h3>
      <p>Click <strong>Edit text</strong> on the text's group card, change the words, font, size, spacing or alignment, then <strong>Save text</strong>. The text stays where it is, with its rotation, colour, depth, clearance and outline. Left-aligned text keeps its left edge, right-aligned its right edge, centred its middle, and the first line keeps its baseline. <strong>Size</strong> is the capital height as it measures on the face. Undo restores the old words.</p>
      <p>The letters must still be together in their own group: text split across groups, or merged with other artwork, cannot be edited until you move the letters back. Each face has its own text, so edit each side separately: applying artwork to another face does not copy text.</p>
    </section>
    <section>
      <h3>Supported inputs</h3>
      <ul>
        <li><strong>Models:</strong> STL (binary and ASCII, assumed millimetres), 3MF (uses the file's own unit). A text (ASCII) STL with a damaged number is not loaded; export it as a binary STL. If an earlier version read the model in your project wrongly, it opens corrected, and a notice says which faces to check.</li>
        <li><strong>Artwork:</strong> SVG (paths, shapes, nested groups). Text as SVG requires conversion to paths first, or use the built-in Add text section.</li>
        <li><strong>Fonts:</strong> Atkinson Hyperlegible Bold is bundled; you can also load a local <code>.ttf</code> or <code>.otf</code>.</li>
      </ul>
    </section>
    <section>
      <h3>Limitations</h3>
      <ul>
        <li><strong>What an SVG import changes:</strong> open the amber list under the SVG’s name. It says what was left out (text, pictures, links to other files, the outline of a filled shape), what changed (outlines made solid, gradients and patterns turned white, clips and masks ignored) and, in projects saved by an earlier version, which shapes your file does not show but that were imported. New imports skip hidden and unpainted shapes and the contents of masks, clips and patterns.</li>
        <li><strong>Drawings an earlier version got wrong:</strong> a saved project keeps its artwork as you saved it. If a drawing differs from its file, a notice names the shapes. <strong>Correct drawing</strong> fixes it on every face that uses it and keeps your placement, depths and chosen colours. If no print slot is free for a corrected colour, a message names the group. Undo brings the old one back.</li>
        <li><strong>Not in that list:</strong> partial opacity, filters, dash patterns, markers, percentage sizes, nested &lt;svg&gt; positions, embedded HTML, lines that are skewed or stretched, and CSS rules other than a single class or id. An SVG with no list can still differ from your drawing.</li>
        <li>An SVG whose root uses <code>slice</code> or a percentage width or height is not added. Straight and curved strokes import as outlines; a closed stroke imports as a solid unless you choose Extrude outline.</li>
        <li><strong>vectorizer.ai "Fill gaps":</strong> disable this option before exporting from vectorizer.ai. It produces overlapping regions between adjacent colour groups, causing incorrect blending and wrong bodies on export.</li>
        <li>Text layout: horizontal left-to-right only; one font per text block.</li>
        <li>One colour per group — mixed fills use the fill that shows the most area unless you change it.</li>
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
      <p>A thin-floor hint names an inlay that leaves less material under it than the minimum in <strong>Settings</strong>. Set the minimum to 0 to turn it off.</p>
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
      <dd>Your browser remembers if you dismiss the small-screen notice until you close this tab. It also remembers your units, model colour, depth settings, thin-floor minimum, default outline and underprint layers when you change them, and if you choose not to show Welcome again. These settings persist across visits.</dd>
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
}
