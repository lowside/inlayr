import type { Workspace } from '../core/workspace';

/**
 * Compare to an undo-style snapshot of this job. The model and font bytes are
 * immutable for the job; a replacement establishes its own baseline. A synchronous
 * check is required for beforeunload, where we cannot await the project hash.
 */
export function hasUnsavedChanges(current: Workspace, saved: Workspace): boolean {
  return !sameContent(current, saved);
}

// Workspace state a project file does not carry. The active face is persisted, but the group
// selection on each face is not.
const unsaved: Record<string, true> = { selectedGroupIds: true, byMaker: true };

// Snapshots share immutable face geometry, SVG objects and glyphs (ADR-0013).
// Stop at those references rather than walking vertices or copying SVGs on drag.
function sameContent(a: unknown, b: unknown, field?: string): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    // Insert depths and their rulers are exact; other dimensions use six decimals.
    if (field === 'depth' || field === 'restoredDepth' || field === 'layerHeight' || field === 'restoredLayerHeight') return false;
    return Math.round(a * 1e6) === Math.round(b * 1e6);
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      // Two identical shapes at different indexes are distinct group members.
      if (field === 'objects' ? a[i] !== b[i] : !sameContent(a[i], b[i])) return false;
    }
    return true;
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  for (const key in left) {
    if (!unsaved[key] && !sameContent(left[key], right[key], key)) return false;
  }
  for (const key in right) {
    if (!(key in left) && !unsaved[key] && right[key] !== undefined) return false;
  }
  return true;
}
