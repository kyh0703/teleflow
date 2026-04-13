import type { CommandNode } from '../../types/scenario';
import { CommandAssignmentProperties } from './command-assignment-properties';
import { MuteTransferProperties } from './mute-transfer-properties';
import { PlayAudioProperties } from './play-audio-properties';
import { RingingProperties } from './ringing-properties';

interface CommandPropertiesProps {
  node: CommandNode;
  onUpdate: (data: Partial<CommandNode['data']>) => void;
}

export function CommandProperties({ node, onUpdate }: CommandPropertiesProps) {
  const { data } = node;

  return (
    <div className="space-y-4 nodrag">
      {data.command !== 'MakeCall' && data.command !== 'PlayAudio' && (
        <CommandAssignmentProperties node={node} />
      )}

      {data.command === 'Ringing' && <RingingProperties node={node} onUpdate={onUpdate} />}
      {data.command === 'PlayAudio' && <PlayAudioProperties node={node} onUpdate={onUpdate} />}
      {data.command === 'MuteTransfer' && <MuteTransferProperties node={node} onUpdate={onUpdate} />}
    </div>
  );
}
