import { directionOf, type Group } from '../core/groups';
import { signedCountText, type DepthDisplay, type DepthForm } from '../core/depth-form';
import { formatField } from '../core/units';
import { getPreferences } from './preferences-store';

export function depthDisplay(group: Group): DepthDisplay {
  const preferences = getPreferences();
  return { form: group.depthForm ?? preferences.depthForm, height: group.layerHeight ?? preferences.layerHeight };
}

export function setDepthForm(group: Group, form: DepthForm): void {
  group.depthForm = form;
  if (form === 'printer-layers') group.layerHeight ??= getPreferences().layerHeight;
}

/** Only a nonzero → zero transition takes a snapshot. A direct replacement
 * supersedes it just as surely as Include does. Never change visibility. */
export function setGroupDepth(group: Group, depth: number, display = depthDisplay(group)): void {
  if (depth === 0 && group.depth === 0) return;
  if (depth === 0) {
    group.restoredDepth = group.depth;
    group.restoredForm = display.form;
    group.restoredLayerHeight = display.height;
  } else {
    delete group.restoredDepth;
    delete group.restoredForm;
    delete group.restoredLayerHeight;
  }
  group.depthForm = display.form;
  group.layerHeight = display.height;
  group.depth = depth;
  group.direction = directionOf(depth);
}

export function layerText(depth: number, height: number): string {
  const { units } = getPreferences();
  return `${signedCountText(depth, height)} × ${units === 'metric' ? height : formatField(height, units)}`;
}
