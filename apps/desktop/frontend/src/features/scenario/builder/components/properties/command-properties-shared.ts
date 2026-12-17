import type { CommandNode } from '../../types/scenario';

export const DEFAULT_PLAY_AUDIO_TIMEOUT = 10000;

export type CommandPropertiesUpdate = Partial<CommandNode['data']>;

export interface CommandPropertySectionProps {
  node: CommandNode;
  onUpdate: (data: CommandPropertiesUpdate) => void;
}
