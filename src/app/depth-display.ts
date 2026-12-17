import type { Group } from '../core/groups';
import type { DepthDisplay, DepthForm } from '../core/depth-form';
import { getPreferences } from './preferences-store';

const forms = new Map<string, DepthForm>();

export function depthDisplay(group: Group): DepthDisplay {
  const preferences = getPreferences();
  return { form: forms.get(group.id) ?? preferences.depthForm, height: group.layerHeight ?? preferences.layerHeight };
}

export function setDepthForm(group: Group, form: DepthForm): void {
  forms.set(group.id, form);
}

export function clearDepthForms(): void {
  forms.clear();
}
