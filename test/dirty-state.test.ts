import { describe, expect, it } from 'vitest';
import { hasUnsavedChanges } from '../src/app/dirty-state';
import { createGroup, defaultOutline, defaultUnderLayer } from '../src/core/groups';
import { History } from '../src/core/history';
import { assignSlots, sourcePalette } from '../src/core/filaments';
import { serialize } from '../src/core/project';
import { addFace, snapshot, type Workspace } from '../src/core/workspace';

function job(): Workspace {
  const state: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  for (const triangle of [0, 2]) {
    const face = addFace(state, {
      triangles: [triangle], contours: [], picker: 2, balance: [0, 0],
      frame: { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1] },
    });
    const group = createGroup('Mark', [], '#ff0000');
    group.underprint.push(defaultUnderLayer());
    face.groups.push(group);
  }
  assignSlots(state);
  return state;
}

describe('unsaved changes against the saved workspace', () => {
  it('tracks the saved content, not undo depth, including a branch at the same depth', () => {
    let state = job();
    const history = new History<Workspace>();
    history.record(() => snapshot(state));
    state.faces[0].label = 'Left';
    const saved = snapshot(state);
    history.record(() => snapshot(state));
    state.faces[0].groups[0].underprint[0].thickness = 0.7;
    expect(hasUnsavedChanges(state, saved)).toBe(true);
    state = history.undo(state)!;
    expect(hasUnsavedChanges(state, saved)).toBe(false);
    state = history.undo(state)!;
    expect(hasUnsavedChanges(state, saved)).toBe(true);
    history.record(() => snapshot(state));
    state.faces[0].label = 'Right';
    expect(hasUnsavedChanges(state, saved)).toBe(true);
    state.faces[0].label = 'Left';
    expect(hasUnsavedChanges(state, saved)).toBe(false);
  });

  it('agrees with project output for selection, numeric precision, optional fields and the active face', async () => {
    const state = job();
    const saved = snapshot(state);
    const write = () => serialize({ ...state, model: { name: 'part.stl', bytes: new Uint8Array([1]) } });
    const baseline = await write();
    const face = state.faces[0];
    const group = face.groups[0];
    face.selectedGroupIds = [group.id];
    group.placement.x = 0.1 + 0.2 - 0.3;
    expect(await write()).toBe(baseline);
    expect(hasUnsavedChanges(state, saved)).toBe(false);
    group.outline = defaultOutline();
    expect(await write()).not.toBe(baseline);
    expect(hasUnsavedChanges(state, saved)).toBe(true);
    group.outline = null;
    group.layerHeight = 0.12;
    expect(hasUnsavedChanges(state, saved)).toBe(true);
    const withRuler = snapshot(state);
    delete group.layerHeight;
    expect(hasUnsavedChanges(state, withRuler)).toBe(true);
    expect(hasUnsavedChanges(state, saved)).toBe(false);
    state.activeFaceId = face.id;
    expect(await write()).not.toBe(baseline);
    expect(hasUnsavedChanges(state, saved)).toBe(true);
  });
});
