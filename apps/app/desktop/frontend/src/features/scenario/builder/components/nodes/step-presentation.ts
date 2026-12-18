import { Workflow, type LucideIcon } from 'lucide-react';
import { componentCatalog } from '../../lib/component-catalog';
import { getCanonicalCommandName } from '../../lib/command-number';
import { UPDATE_WAN_IP_TITLE, type CommandNodeData } from '../../types/scenario';

const icons: Record<string, LucideIcon> = {};
for (const section of componentCatalog) {
  for (const item of section.items) icons[item.type] = item.icon;
}

export function stepIcon(type: 'command' | 'event', name: string) {
  return icons[`${type}-${name}`] ?? Workflow;
}

export function commandTitle(data: CommandNodeData) {
  const name = getCanonicalCommandName(data.command);
  if (name === 'UpdateWANIP') return UPDATE_WAN_IP_TITLE;
  return name === 'Reject' || name === 'Cancel' ? name : data.label || name;
}

export function duration(ms: number) {
  return ms < 1000 ? `${ms} ms` : `${ms / 1000} s`;
}
