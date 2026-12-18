import type { Node } from '@xyflow/react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/i18n/provider';
import { nodeMessages } from '../nodes/node-messages';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { getWanIpUpdateIssue } from '../../lib/wan-ip-update';
import type { CommandPropertySectionProps } from './command-properties-shared';

interface UpdateWanIpPropertiesProps extends CommandPropertySectionProps {
  instance: Node | null;
}

export function UpdateWanIpProperties({ node, onUpdate, instance }: UpdateWanIpPropertiesProps) {
  const { locale } = useI18n();
  const copy = nodeMessages[locale].panel;
  const profiles = usePbxInstances();
  const wanIp = typeof node.data.wanIp === 'string' ? node.data.wanIp : '';
  const issue = getWanIpUpdateIssue(wanIp, instance, profiles, locale);

  return (
    <div className="space-y-2">
      <Label htmlFor="wanIp">{copy.wanIp}</Label>
      <Input
        id="wanIp"
        value={wanIp}
        onChange={(event) => onUpdate({ wanIp: event.target.value })}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={issue?.field === 'address' || undefined}
        aria-describedby={issue ? 'wanIp-help wanIp-error' : 'wanIp-help'}
      />
      <p id="wanIp-help" className="text-xs text-muted-foreground">
        {copy.wanHint}
      </p>
      {issue && <p id="wanIp-error" className="text-xs text-destructive">{issue.message}</p>}
    </div>
  );
}
