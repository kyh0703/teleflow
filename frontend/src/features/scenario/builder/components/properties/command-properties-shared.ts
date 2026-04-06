import type { CommandNode } from '../../types/scenario';

export const DEFAULT_PLAY_AUDIO_TIMEOUT = 10000;

export type CommandPropertiesUpdate = Partial<CommandNode['data']>;

export interface CommandPropertySectionProps {
  node: CommandNode;
  onUpdate: (data: CommandPropertiesUpdate) => void;
}

export function normalizePositiveMilliseconds(value: string): number {
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return DEFAULT_PLAY_AUDIO_TIMEOUT;
  }

  return Math.max(1, parsed);
}
