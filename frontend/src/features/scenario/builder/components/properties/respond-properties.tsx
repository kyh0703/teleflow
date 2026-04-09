import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { CommandPropertySectionProps } from './command-properties-shared';

function normalizeResponseCode(value: string): number | undefined {
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return undefined;
  }

  return Math.max(0, Math.min(699, parsed));
}

export function RespondProperties({ node, onUpdate }: CommandPropertySectionProps) {
  const { data } = node;

  return (
    <div className="space-y-2">
      <Label htmlFor="responseCode">Response Code</Label>
      <Input
        id="responseCode"
        aria-label="Response Code"
        type="number"
        min={100}
        max={699}
        step={1}
        value={data.responseCode ?? ''}
        onChange={(event) => onUpdate({ responseCode: normalizeResponseCode(event.target.value) })}
        placeholder="180"
      />
      <p className="text-xs text-muted-foreground">Allowed: provisional 100-199 or final reject 300-699.</p>
    </div>
  );
}
