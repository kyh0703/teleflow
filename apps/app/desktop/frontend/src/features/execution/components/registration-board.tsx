import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { redactSip } from '../lib/redact-sip';
import { useRegistrations } from '../store/execution-store';
import type { RegistrationItem, RegistrationSummary } from '../types/execution';

const MAX_ROWS = 50;

const stateTones = {
  registered: 'text-[var(--flow-success-text)]',
  failed: 'text-destructive',
  waiting: 'text-muted-foreground',
};

type Row = { key: string; item: RegistrationItem };

function summarize(registrations: Record<string, RegistrationSummary>, query: string) {
  const rejected: Row[] = [];
  const accepted: Row[] = [];
  let instances = 0;
  let total = 0;
  let registered = 0;
  let failed = 0;
  let done = true;
  let results = 0;
  let matches = 0;
  for (const instanceId in registrations) {
    const summary = registrations[instanceId];
    instances++;
    total += summary.total;
    registered += summary.registered;
    failed += summary.failed;
    done &&= summary.done;
    for (const dn in summary.items) {
      results++;
      if (query && !dn.includes(query)) continue;
      matches++;
      const item = summary.items[dn];
      const group = item.status === 'failed' ? rejected : accepted;
      if (group.length < MAX_ROWS) group.push({ key: `${instanceId}:${dn}`, item });
    }
  }
  const rows = rejected.length < MAX_ROWS ? rejected.concat(accepted.slice(0, MAX_ROWS - rejected.length)) : rejected;
  return { instances, total, registered, failed, done, results, matches, rows };
}

export function RegistrationBoard({ className }: { className?: string }) {
  const { messages } = useI18n();
  const copy = messages.registerProfiles.board;
  const registrations = useRegistrations();
  const [search, setSearch] = useState('');
  const query = search.trim();
  const { instances, total, registered, failed, done, results, matches, rows } = useMemo(
    () => summarize(registrations, query),
    [registrations, query],
  );
  if (!instances) return null;

  const state = failed > 0 ? 'failed' : !done ? 'waiting' : registered >= total ? 'registered' : undefined;
  const stateLabels = { registered: copy.statusRegistered, failed: copy.statusFailed, waiting: copy.waiting };

  return (
    <section className={cn('grid min-w-0 gap-2 text-sm', className)} aria-label={copy.title}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-semibold">{copy.title}</h2>
        <span className="font-mono font-semibold">{formatMessage(copy.registered, { registered, total })}</span>
        <span className={failed > 0 ? 'font-semibold text-destructive' : 'text-muted-foreground'}>
          {formatMessage(copy.failed, { failed })}
        </span>
        <span className={cn('ml-auto font-medium', state && stateTones[state])} role="status">
          {state && stateLabels[state]}
        </span>
      </div>
      <Progress
        className="h-1.5 bg-secondary"
        indicatorClassName="bg-[var(--flow-success)]"
        aria-label={copy.title}
        value={registered}
        max={Math.max(total, 1)}
      />
      {results > MAX_ROWS && (
        <Input
          type="search"
          className="h-8 max-w-56 text-xs"
          aria-label={copy.search}
          placeholder={copy.search}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      {rows.length > 0 && (
        <Table aria-label={copy.title}>
          <TableHeader>
            <TableRow className="bg-muted/35 text-xs">
              <TableHead className="h-8" scope="col">{copy.dn}</TableHead>
              <TableHead className="h-8" scope="col">{copy.status}</TableHead>
              <TableHead className="h-8" scope="col">{copy.authUser}</TableHead>
              <TableHead className="h-8" scope="col">{copy.code}</TableHead>
              <TableHead className="h-8" scope="col">{copy.expires}</TableHead>
              <TableHead className="h-8" scope="col">{copy.registrar}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ key, item }) => {
              const rejected = item.status === 'failed';
              return (
                <TableRow key={key} className="text-xs">
                  <TableCell className="py-2 font-mono">{item.dn}</TableCell>
                  <TableCell className={cn('py-2 font-semibold', stateTones[item.status])}>
                    {rejected ? copy.statusFailed : copy.statusRegistered}
                  </TableCell>
                  <TableCell className="py-2 font-mono wrap-anywhere">{item.authUser || '—'}</TableCell>
                  <TableCell className="py-2 wrap-anywhere">
                    {[item.code || '', redactSip(item.reason)].filter(Boolean).join(' ') || '—'}
                  </TableCell>
                  <TableCell className="py-2 font-mono">{rejected ? '—' : `${item.expires} s`}</TableCell>
                  <TableCell className="py-2 font-mono wrap-anywhere">{item.registrar || '—'}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {matches > rows.length && (
        <p className="text-xs text-muted-foreground">{formatMessage(copy.more, { count: matches - rows.length })}</p>
      )}
      {query && matches === 0 && <p className="text-xs text-muted-foreground">{copy.noMatch}</p>}
    </section>
  );
}
