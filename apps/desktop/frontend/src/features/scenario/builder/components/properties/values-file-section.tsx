import { useId, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { isSecretColumn, MAX_VALUES_BYTES, parseValuesCsv, type ValuesTable } from '../../lib/values-csv';
import type { StartPoolNodeData } from '../../types/scenario';

interface ValuesFileSectionProps {
  data: Partial<StartPoolNodeData>;
  onUpdate: (data: Partial<StartPoolNodeData>) => void;
}

const PREVIEW_ROWS = 3;

export function ValuesFileSection({ data, onUpdate }: ValuesFileSectionProps) {
  const { messages } = useI18n();
  const copy = messages.valuesFile;
  const inputId = useId();
  const onceId = useId();
  const titleId = useId();
  const [error, setError] = useState('');
  const loaded = useMemo((): ValuesTable | { error: string } | null => {
    if (!data.valuesCsv) return null;
    try {
      return parseValuesCsv(data.valuesCsv);
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : String(cause) };
    }
  }, [data.valuesCsv]);

  async function load(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_VALUES_BYTES) {
      setError(formatMessage(copy.invalid, { reason: copy.tooLarge }));
      return;
    }
    const text = await file.text();
    try {
      parseValuesCsv(text);
    } catch (cause) {
      setError(formatMessage(copy.invalid, { reason: cause instanceof Error ? cause.message : String(cause) }));
      return;
    }
    setError('');
    onUpdate({ valuesCsv: text, valuesFileName: file.name });
  }

  const table = loaded && 'columns' in loaded ? loaded : null;
  return (
    <section aria-labelledby={titleId} className="space-y-3">
      <h4 id={titleId} className="text-base font-semibold text-foreground">{copy.title}</h4>
      <p className="text-xs text-muted-foreground">{copy.description}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={inputId} className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-accent focus-within:ring-2 focus-within:ring-ring">
          {data.valuesCsv ? copy.replace : copy.load}
        </Label>
        <input id={inputId} type="file" accept=".csv,text/csv" aria-label={copy.load} className="sr-only"
          onChange={(event) => {
            void load(event.target.files?.[0]);
            event.target.value = '';
          }} />
        {data.valuesCsv && (
          <Button type="button" variant="ghost" size="sm"
            onClick={() => {
              setError('');
              onUpdate({ valuesCsv: undefined, valuesFileName: undefined, valuesEachRowOnce: undefined });
            }}>{copy.remove}</Button>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {loaded && 'error' in loaded && <p role="alert" className="text-xs text-destructive">{formatMessage(copy.invalid, { reason: loaded.error })}</p>}
      {table && (
        <div className="space-y-2 rounded-lg border border-border px-3 py-2 text-xs">
          <p>
            <span className="font-medium">{data.valuesFileName || 'values.csv'}</span>
            <span className="ml-2 text-muted-foreground">{formatMessage(copy.summary, { rows: table.rows.length, columns: table.columns.length })}</span>
          </p>
          <div>
            <p className="mb-1 text-muted-foreground">{copy.placeholders}</p>
            <ul className="flex flex-wrap gap-1">
              {table.columns.map((column) => (
                <li key={column}><code className="rounded bg-muted px-1.5 py-0.5 font-mono">{`{{${column}}}`}</code></li>
              ))}
            </ul>
          </div>
          <div className="max-w-full overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px]">
              <caption className="sr-only">{copy.preview}</caption>
              <thead><tr>{table.columns.map((column) => <th key={column} scope="col" className="pr-3 font-medium text-muted-foreground">{column}</th>)}</tr></thead>
              <tbody>
                {table.rows.slice(0, PREVIEW_ROWS).map((row, index) => (
                  <tr key={index}>
                    {row.map((value, column) => (
                      <td key={column} className="pr-3 whitespace-nowrap">
                        {isSecretColumn(table.columns[column]) ? <span className="text-muted-foreground">{copy.hidden}</span> : value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-4 pt-1">
            <div className="space-y-0.5">
              <Label htmlFor={onceId}>{copy.eachRowOnce}</Label>
              <p className="text-muted-foreground">{copy.eachRowOnceHint}</p>
            </div>
            <Switch id={onceId} checked={Boolean(data.valuesEachRowOnce)} onCheckedChange={(checked) => onUpdate({ valuesEachRowOnce: checked })} />
          </div>
        </div>
      )}
    </section>
  );
}
