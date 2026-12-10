import type { DtmfMode } from '../../types/scenario';

const modes = {
  rtp: 'RTP telephone-event',
  inband: 'In-band audio (G.711)',
  'sip-info': 'SIP INFO',
} satisfies Record<DtmfMode, string>;

export function DtmfModeSelect({ label, value = 'rtp', onChange }: {
  label: string;
  value?: DtmfMode;
  onChange: (value: DtmfMode) => void;
}) {
  return (
    <label className="grid gap-2">
      <span className="text-[11px] font-medium uppercase text-muted-foreground">Transport</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as DtmfMode)}
        className="nodrag nopan h-9 w-full rounded-md border border-border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring dark:bg-[#2a2a2d]"
      >
        {Object.entries(modes).map(([mode, title]) => <option key={mode} value={mode}>{title}</option>)}
      </select>
    </label>
  );
}

export function normalizeDtmfDigits(value: string, limit = 20): string {
  const tokens = value.match(/\{\{[^{}]*\}\}|\{\{[^{}]*\}?$|\{$|[0-9*#A-Da-d]/g) ?? [];
  return tokens.slice(0, limit).map((token) => token.startsWith('{') ? token : token.toUpperCase()).join('');
}
