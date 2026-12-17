import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import type { DtmfMode } from '../../types/scenario';
import { nodeSelectClass } from './node-fields';

export function DtmfModeSelect({ label, value = 'rtp', onChange }: {
  label: string;
  value?: DtmfMode;
  onChange: (value: DtmfMode) => void;
}) {
  const { messages: { scenarioTree: { createModal } } } = useI18n();
  return (
    <label className="grid grid-cols-1 gap-1.5">
      <span className="text-sm font-medium">{createModal.fields.transport}</span>
      <SelectField
        className={nodeSelectClass}
        aria-label={label}
        value={value}
        onValueChange={(mode) => onChange(mode as DtmfMode)}
      >
        {Object.entries(createModal.dtmfModes).map(([mode, title]) => <SelectOption key={mode} value={mode}>{title}</SelectOption>)}
      </SelectField>
    </label>
  );
}

export function normalizeDtmfDigits(value: string, limit = 20): string {
  const tokens = value.match(/\{\{[^{}]*\}\}|\{\{[^{}]*\}?$|\{$|[0-9*#A-Da-d]/g) ?? [];
  return tokens.slice(0, limit).map((token) => token.startsWith('{') ? token : token.toUpperCase()).join('');
}
