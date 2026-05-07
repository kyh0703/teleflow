import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { CommandPropertySectionProps } from './command-properties-shared';

export function MuteTransferProperties({ node, onUpdate }: CommandPropertySectionProps) {
  const { data } = node;

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="primaryCallId">Primary Call ID</Label>
        <Input
          id="primaryCallId"
          value={data.primaryCallId || ''}
          onChange={(event) => onUpdate({ primaryCallId: event.target.value })}
          placeholder="primary"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="consultCallId">Consult Call ID</Label>
        <Input
          id="consultCallId"
          value={data.consultCallId || ''}
          onChange={(event) => onUpdate({ consultCallId: event.target.value })}
          placeholder="consult"
        />
      </div>
    </>
  );
}
