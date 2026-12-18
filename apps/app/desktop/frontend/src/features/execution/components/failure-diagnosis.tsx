import { CircleAlert, CornerDownRight, ListFilter, ScanLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { openRunLog, type RunLogRequest } from '@/features/logs/store/run-log-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { failureFindings, type Finding, type TestVerdict } from './failure-findings';

interface EvidenceLinks {
  log?: RunLogRequest;
  ladder?: { callIds: ReadonlySet<string>; onShowCall: (callId: string) => void };
}

export function FailureDiagnosis({ verdict, log, ladder }: EvidenceLinks & { verdict: TestVerdict }) {
  const { messages } = useI18n();
  const copy = messages.failureDiagnosis;
  const findings = failureFindings(verdict, messages);
  if (!findings.length) return null;

  return (
    <section className="@container/diagnosis min-w-0 rounded-md border border-destructive/30 bg-card text-xs" aria-label={copy.title}>
      <h4 className="flex items-center gap-1.5 rounded-t-md bg-destructive/5 px-3 py-2 font-semibold text-destructive">
        <CircleAlert className="size-4" aria-hidden="true" />{copy.title}
        {log?.testRunId && <span className="font-mono font-normal text-muted-foreground">#{log.testRunId}</span>}
      </h4>
      <FindingRow finding={findings[0]} log={log} ladder={ladder} />
      {findings.length > 1 && (
        <Disclosure className="border-t border-border" triggerClassName="px-3 py-2 font-medium text-primary"
          title={formatMessage(copy.more, { count: findings.length - 1 })}>
          {findings.map((finding, index) => index > 0 && (
            <FindingRow key={index} finding={finding} log={log} ladder={ladder} />
          ))}
        </Disclosure>
      )}
    </section>
  );
}

function FindingRow({ finding, log, ladder }: EvidenceLinks & { finding: Finding }) {
  const { messages } = useI18n();
  const copy = messages.failureDiagnosis;
  const { expected, observed, callId, instance } = finding;
  const { cause, next } = copy.advice[finding.advice];
  return (
    <div className="grid min-w-0 gap-2 border-t border-border px-3 py-2.5 leading-relaxed [overflow-wrap:anywhere]">
      <dl className="flex flex-wrap gap-x-4 gap-y-1">
        {expected && <div className="min-w-0"><dt className="text-muted-foreground">{copy.expected}</dt><dd className="font-mono">{expected}</dd></div>}
        <div className="min-w-0"><dt className="text-muted-foreground">{copy.observed}</dt><dd className="font-semibold tabular-nums">{observed}</dd></div>
      </dl>
      <dl className="grid gap-x-4 gap-y-1 @min-[34rem]/diagnosis:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div><dt className="font-medium text-muted-foreground">{copy.cause}</dt><dd>{cause}</dd></div>
        <div>
          <dt className="flex items-center gap-1 font-medium text-primary"><CornerDownRight className="size-3.5" aria-hidden="true" />{copy.next}</dt>
          <dd>{next}</dd>
        </div>
      </dl>
      {(callId || instance) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-dashed border-border pt-2 text-muted-foreground">
          {instance && <span>{messages.scenarioTest.callInstance}: {instance}</span>}
          {callId && <code className="min-w-0 select-text break-all">Call-ID: {callId}</code>}
          {callId && ladder?.callIds.has(callId) && (
            <Button type="button" size="xs" variant="outline" onClick={() => ladder.onShowCall(callId)}>
              <ScanLine aria-hidden="true" />{messages.scenarioTest.sipTrace}
            </Button>
          )}
          {callId && log && (
            <Button type="button" size="xs" variant="outline" onClick={() => openRunLog({ ...log, sipCallId: callId })}>
              <ListFilter aria-hidden="true" />{messages.runLogs.openCall}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
