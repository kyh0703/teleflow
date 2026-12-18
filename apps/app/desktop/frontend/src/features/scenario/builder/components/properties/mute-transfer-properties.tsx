import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/i18n/provider';
import { nodeMessages } from '../nodes/node-messages';
import type { CommandPropertySectionProps } from './command-properties-shared';

export function MuteTransferProperties({ node, onUpdate }: CommandPropertySectionProps) {
  const { data } = node;
  const { locale } = useI18n();
  const copy = nodeMessages[locale].panel;

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="primaryCallId">{copy.primaryCall}</Label>
        <Input
          id="primaryCallId"
          value={data.primaryCallId || ''}
          onChange={(event) => onUpdate({ primaryCallId: event.target.value })}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="consultCallId">{copy.consultCall}</Label>
        <Input
          id="consultCallId"
          value={data.consultCallId || ''}
          onChange={(event) => onUpdate({ consultCallId: event.target.value })}
        />
      </div>
    </>
  );
}
