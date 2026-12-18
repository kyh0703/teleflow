import { useQuery } from '@tanstack/react-query';
import type { Edge, Node } from '@xyflow/react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CircleAlert,
  History,
  Info,
  Network,
  Phone,
  Route,
  Server,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { formatTime } from '@/features/execution/components/execution-timeline-model';
import {getResponseCodeLabel} from '../lib/command-number';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { logApi } from '@/features/logs/api';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { cn } from '@/lib/utils';
import { buildSipPlan, compareSipPlan, sequenceRows, type SipLeg, type SipMatch, type SipObservation, type SipStep } from '../lib/sip-plan';

const labels = {
  en: {
    title: 'SIP sequence preview',
    description: 'Preview the planned call without sending traffic.',
    calls: 'Calls',
    registration: 'Registration',
    outgoing: 'Outgoing call',
    incoming: 'Incoming call',
    refer: 'Transfer',
    direct: 'Direct',
    handset: 'Handset',
    local: 'Local',
    remote: 'Peer',
    context: 'Number only',
    hold: 'Hold',
    resume: 'Resume',
    reInvite: 'In-dialog',
    failure: 'Failure path',
    pool: 'Pool template',
    empty: 'Connect a phone or trunk to a call step to preview its SIP messages.',
    partial: 'Some steps could not be mapped. Check the connections and call settings.',
    expected: 'Expected',
    actual: 'Actual',
    same: 'Observed',
    actualOnly:'Observed only',
    phase:{initial:'Initial request',challenge:'Authentication challenge',retry:'Authentication retry',challengeAck:'Challenge ACK',repeated:'Repeated challenge · check credentials',forbidden:'Forbidden',interval:'Interval too brief',intervalRetry:'Expiry retry',registered:'Registered',refresh:'Refresh',renewed:'Refreshed',unregister:'Unregister · Expires: 0',unregisterRetry:'Unregister retry · Expires: 0',removed:'Unregister accepted',retransmit:'Retransmission'},
    different: 'Different response',
    missing: 'Not confirmed',
    unpaired: 'No unique match',
    skipped: 'Not compared',
    loading: 'Looking for a saved run…',
    unavailable: 'Could not load run history.',
    none: 'No saved run for this scenario.',
    latest: 'Latest saved run',
    incomplete: 'Incomplete log',
    truncated: 'First 2,000 SIP messages only',
    scope:
      'Each arrow represents one endpoint message. Only unambiguous PBX routes share a diagram. PBX internals are not inferred.',
    evidence: 'Matches use the endpoint, Call-ID and CSeq, not the editor revision. # is the log sequence, not a verdict.',
  },
  ko: {
    title: 'SIP 흐름 미리보기',
    description: '실제 패킷을 보내지 않고 시나리오의 예상 경로를 확인합니다.',
    calls: '통화',
    registration: '등록',
    outgoing: '발신',
    incoming: '착신',
    refer: '호 전환',
    direct: '직접 연결',
    handset: '등록 단말',
    local: '내 단말',
    remote: '상대 단말',
    context: '번호만 표시',
    hold: '보류',
    resume: '보류 해제',
    reInvite: '통화 중',
    failure: '실패 시',
    pool: '풀 예시',
    empty: '전화기나 트렁크에 통화 단계를 연결하면 예상 SIP 메시지를 볼 수 있습니다.',
    partial: '일부 단계를 표시할 수 없습니다. 노드 연결과 통화 설정을 확인하세요.',
    expected: '예상 흐름',
    actual: '실제 기록',
    same: '확인됨',
    actualOnly:'실측',
    phase:{initial:'최초 요청',challenge:'인증 요청',retry:'인증 재시도',challengeAck:'인증 응답 ACK',repeated:'인증 재요청 · 인증 정보 확인',forbidden:'요청 거부',interval:'등록 주기 조정 요청',intervalRetry:'등록 주기 재협상',registered:'등록 완료',refresh:'등록 갱신',renewed:'갱신 완료',unregister:'등록 해제 · Expires: 0',unregisterRetry:'해제 재시도 · Expires: 0',removed:'해제 요청 수락',retransmit:'재전송'},
    different: '다른 응답',
    missing: '확인 안 됨',
    unpaired: '대응 기록 불명확',
    skipped: '비교 제외',
    loading: '실행 기록을 찾는 중…',
    unavailable: '실행 기록을 불러오지 못했습니다.',
    none: '이 시나리오의 실행 기록이 없습니다.',
    latest: '최근 실행',
    incomplete: '일부 기록 누락',
    truncated: '처음 2,000개 SIP 메시지만 비교',
    scope:
      '화살표 하나는 단말의 송수신 메시지 한 건입니다. 발신과 착신이 명확하게 짝지어질 때만 함께 표시하며 PBX 내부 동작은 추정하지 않습니다.',
    evidence: '편집 버전이 아닌 단말, Call-ID, CSeq로 비교합니다. #은 로그 순번이며 통과 판정이 아닙니다.',
  },
};

type Copy = (typeof labels)[keyof typeof labels];

async function latestEvidence(scenarioId: string, legs: SipLeg[], signal: AbortSignal) {
  let before = 0;
  do {
    const page = await logApi.listRuns({ scenarioId, ...(before && { before }) });
    signal.throwIfAborted();
    const run = page.runs.find(
      (item) =>
        item.scenarioId === scenarioId &&
        (item.outcome === 'completed' || item.outcome === 'failed' || item.outcome === 'stopped') &&
        (item.kind === 'run' || item.kind === 'test' || item.kind === 'suite' || item.kind === 'cli'),
    );
    if (run) {
      const { events, next } = await logApi.queryEvents(run.id, { sipOnly: true, sources: ['sip'], limit: 2000 });
      signal.throwIfAborted();
      return {
        startedAt: run.startedAt,
        outcome: run.outcome,
        incomplete: !!(run.dropped || run.droppedProtected),
        truncated: !!next,
        matches: compareSipPlan(legs, events),
        times: new Map(
          events.map((event) => {
            const micros: unknown = event.sipMessage?.timestampMicros;
            return [
              event.sequence,
              typeof micros === 'number' && Number.isSafeInteger(micros) && micros > 0 ? micros : event.timestamp * 1000,
            ];
          }),
        ),
      };
    }
    before = page.next || 0;
  } while (before);
  return null;
}

function Observation({step,actual,copy,micros,observedOnly}:{
  step:SipStep;actual?:SipObservation;copy:Copy;micros?:number;observedOnly?:boolean;
}){
  if (!actual) return <span className="text-muted-foreground">{copy.missing}</span>;
  const changed=actual.code!==step.code;
  const warning=actual.phase==='repeated'||actual.phase==='forbidden'||(observedOnly&&actual.code!=null&&actual.code>=400&&!['challenge','interval','retransmit'].includes(actual.phase??''));
  const negotiation=actual.phase==='challenge'||actual.phase==='interval';
  const Mark=warning?CircleAlert:observedOnly?History:changed?CircleAlert:Check;
  return <div className="grid gap-0.5 py-1 text-xs tabular-nums">
    <div className={cn('flex items-center gap-1.5 font-mono',warning?'text-destructive':negotiation||observedOnly?'text-[var(--accent-text)]':changed?'text-destructive':'text-[var(--flow-success-text)]')}>
      <Mark aria-hidden className="size-3.5 shrink-0"/>
      <span className="sr-only">{observedOnly?copy.actualOnly:changed?copy.different:copy.same}</span>
      <span>{step.direction==='sent'?'TX':'RX'} {actual.code} {step.method}</span>
      <span className="ml-auto flex gap-2 text-[11px] text-muted-foreground">
        {micros!=null&&Number.isSafeInteger(micros)&&<time>{formatTime(Math.floor(micros / 1000),micros)}</time>}
        <span>#{actual.sequence}</span>
      </span>
    </div>
    <div className={cn('flex flex-wrap items-center gap-x-2 pl-5 text-[11px]',warning?'text-destructive':'text-muted-foreground')}>
      <span className="font-mono">CSeq {actual.cseq}</span>
      {actual.phase&&<span>{copy.phase[actual.phase]}</span>}
      {actual.minExpires!=null&&<span>Min-Expires: {actual.minExpires}</span>}
    </div>
  </div>;
}

function LegRows({
  leg,
  receiver,
  matches,
  receiverMatches,
  times,
  copy,
}: {
  leg: SipLeg;
  receiver?: SipLeg;
  matches?: SipMatch;
  receiverMatches?: SipMatch;
  times?: ReadonlyMap<number, number>;
  copy: Copy;
}) {
  const comparing = !!times;
  const { route, kind, incoming } = leg;
  const registration = kind === 'registration';
  const Icon = registration ? ShieldCheck : kind === 'refer' ? Network : incoming ? ArrowDownLeft : ArrowUpRight;
  const title = receiver
    ? `${leg.local} → PBX → ${receiver.local}`
    : kind === 'call'
      ? incoming
        ? copy.incoming
        : copy.outgoing
      : copy[kind];
  const local = leg.local || copy.local;
  const peer = leg.peer || (route === 'handset' ? copy.handset : copy.remote);
  const adjacent = route === 'pbx' ? 'PBX' : peer;
  const third = route === 'pbx' && !registration && !!leg.peer;
  const PeerIcon = route === 'pbx' ? Server : Smartphone;
  const note = leg.alternative || leg.pool ? copy.skipped : !matches || (receiver && !receiverMatches) ? copy.unpaired : '';
  const rows = sequenceRows(leg, receiver, matches, receiverMatches, times);
  return (
    <tbody className="border-t border-border">
      <tr>
        <th scope="rowgroup" className="px-4 pt-3 pb-1 text-left font-medium">
          <div className="flex items-center gap-2">
            <Icon aria-hidden className="size-4 text-[var(--accent-text)]" />
            <span>{title}</span>
            {third && !receiver && (
              <span className="sr-only">
                {copy.context}: {peer}
              </span>
            )}
            {leg.alternative && <span className="text-destructive">{copy.failure}</span>}
            {leg.pool && <span className="text-muted-foreground">{copy.pool}</span>}
            <span className="ml-auto text-[11px] text-muted-foreground">
              {route !== 'pbx' && `${copy[route]} · `}
              {leg.transport}
            </span>
          </div>
        </th>
        {comparing && <td className="border-l border-border bg-muted/25 px-4 pt-2 text-muted-foreground">{note}</td>}
      </tr>
      <tr aria-hidden>
        <td className="pt-1">
          <div className="grid grid-cols-3 items-center justify-items-center pb-2 text-xs font-semibold">
            <div
              className={cn(
                'row-start-1 flex min-w-0 items-center gap-1.5 rounded-md bg-accent px-2.5 py-1.5 text-[var(--accent-text)]',
                incoming ? 'col-start-3' : 'col-start-1',
              )}
            >
              <Phone className="size-3.5 shrink-0" />
              <span className="break-all">{local}</span>
            </div>
            <div
              className={cn(
                'row-start-1 flex min-w-0 items-center gap-1.5 rounded-md bg-secondary px-2.5 py-1.5',
                third ? 'col-start-2' : incoming ? 'col-start-1' : 'col-start-3',
              )}
            >
              <PeerIcon className="size-3.5 shrink-0" />
              <span className="break-all">{adjacent}</span>
            </div>
            {receiver ? (
              <div className="col-start-3 row-start-1 flex min-w-0 items-center gap-1.5 rounded-md bg-[var(--flow-command)] px-2.5 py-1.5 text-[var(--flow-command-ink)]">
                <Phone className="size-3.5 shrink-0" />
                <span className="break-all">{receiver.local}</span>
              </div>
            ) : (
              third && (
                <div
                  className={cn(
                    'row-start-1 min-w-0 rounded-md border border-dashed border-input px-2.5 py-1 text-center text-muted-foreground',
                    incoming ? 'col-start-1' : 'col-start-3',
                  )}
                >
                  <span className="break-all">{peer}</span> <span className="text-[11px] font-normal">{copy.context}</span>
                </div>
              )
            )}
          </div>
        </td>
        {comparing && <td className="border-l border-border bg-muted/25" />}
      </tr>
      {rows.map(({ leg: side, step, actual, matched, observedOnly }, index) => {
        const sent = step.direction === 'sent';
        const number = side.local || copy.local;
        const right = side.incoming;
        return (
          <tr key={index} className="hover:bg-muted/65">
            <th scope="row" className="relative p-0 font-medium">
              <span className="sr-only">
                {sent ? `${number} → ${adjacent}` : `${adjacent} → ${number}`} · {sent ? 'TX' : 'RX'}{' '}
              </span>
              <span
                aria-hidden
                className="absolute top-1/2 left-4 -translate-y-1/2 font-mono text-[11px] text-muted-foreground"
              >
                {String(index + 1).padStart(2, '0')}
              </span>
              <div className="relative mx-[16.666667%]">
                {third && (
                  <span
                    aria-hidden
                    className="absolute inset-y-0 inset-x-0 border-x border-dashed border-input before:absolute before:inset-y-0 before:left-1/2 before:border-l before:border-dashed before:border-input"
                  />
                )}
                <div
                  className={cn(
                    'relative flex min-h-10 items-center justify-center',
                    third ? (right ? 'ml-auto w-1/2' : 'w-1/2') : 'border-x border-dashed border-input',
                    actual?.phase==='challenge'||actual?.phase==='interval' ? 'text-[var(--accent-text)]' : step.code && step.code >= 400
                      ? 'text-destructive'
                      : sent
                        ? 'text-[var(--accent-text)]'
                        : 'text-[var(--flow-command-ink)]',
                  )}
                >
                  <div aria-hidden className={cn('absolute inset-x-0 flex items-center', sent === right && 'rotate-180')}>
                    <span className="size-1.5 -translate-x-1/2 rounded-full bg-current" />
                    <span className="-mx-1 flex-1 border-t border-current/70" />
                    <span className="border-y-[4px] border-l-[7px] border-y-transparent border-l-current" />
                  </div>
                  <span className="relative rounded-md border border-border/80 bg-card px-2 py-0.5 font-mono text-xs font-semibold shadow-xs">
                    {step.code===401||step.code===407||step.code===403||step.code===423 ? getResponseCodeLabel(step.code) : `${step.code ? step.code+' ':''}${step.method}`}
                    {observedOnly&&<span className="ml-1.5 font-sans text-[10px] font-medium text-muted-foreground">{copy.actualOnly}</span>}
                    {step.offer && <span className="ml-1.5 font-sans font-medium">{copy[step.offer]}</span>}
                  </span>
                </div>
              </div>
            </th>
            {comparing && (
              <td className="border-l border-border bg-muted/25 px-4">
                {matched ? (
                  <Observation step={step} actual={actual} observedOnly={observedOnly} micros={actual && times?.get(actual.sequence)} copy={copy} />
                ) : (
                  <span className="text-muted-foreground">
                    <span className="sr-only">{note}</span>—
                  </span>
                )}
              </td>
            )}
          </tr>
        );
      })}
    </tbody>
  );
}

export function SipPlan({
  nodes,
  edges,
  scenarioId,
  onClose,
}: {
  nodes: Node[];
  edges: Edge[];
  scenarioId: string;
  onClose: () => void;
}) {
  const { locale, messages } = useI18n();
  const copy = labels[locale];
  const profiles = usePbxInstances();
  const { legs, partial } = useMemo(() => buildSipPlan(nodes, edges, profiles), [nodes, edges, profiles]);
  const [registration, setRegistration] = useState(false);
  const indexById = new Map(legs.map((leg, index) => [leg.id, index]));
  const registrations = legs.filter((leg) => leg.kind === 'registration');
  const calls = legs.filter((leg) => leg.kind !== 'registration' && !(leg.incoming && leg.pairedWith));
  const showRegistration = !calls.length || (registration && registrations.length > 0);
  const visible = showRegistration ? registrations : calls;
  const canCompare = !!scenarioId.trim() && legs.some((leg) => !leg.pool && !leg.alternative);
  const history = useQuery(
    {
      queryKey: ['sip-plan', scenarioId, legs],
      enabled: canCompare,
      gcTime: 0,
      queryFn: ({ signal }) => latestEvidence(scenarioId, legs, signal),
    },
    queryClient,
  );
  const run = history.data;
  const returnFocus = useRef(document.activeElement);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="operator-surface flex max-h-[92dvh] w-[94vw] max-w-[64rem] flex-col gap-0 overflow-hidden p-0 shadow-2xl sm:rounded-2xl"
        onCloseAutoFocus={(event) => {
          if (returnFocus.current instanceof HTMLElement) {
            event.preventDefault();
            returnFocus.current.focus();
          }
        }}
      >
        <div className="flex items-center gap-3 px-5 pt-5 pr-12 pb-4">
          <div className="rounded-xl border border-primary/15 bg-primary/10 p-2.5 text-[var(--accent-text)]">
            <Route aria-hidden className="size-5" />
          </div>
          <div>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription className="mt-1.5 text-xs">{copy.description}</DialogDescription>
          </div>
        </div>
        {canCompare && (
          <div
            className="flex flex-wrap items-center gap-2 border-t border-border/70 bg-card/50 px-5 py-2.5 text-xs text-muted-foreground backdrop-blur-md"
            role={history.isError ? 'alert' : 'status'}
          >
            <History aria-hidden className="size-3.5" />
            {history.isError ? (
              <>
                {copy.unavailable}
                <Button size="xs" variant="outline" onClick={() => void history.refetch()}>
                  {messages.runLogs.retry}
                </Button>
              </>
            ) : history.isPending ? (
              copy.loading
            ) : run ? (
              <>
                <span>{copy.latest}</span>
                <span className="font-medium text-foreground tabular-nums">
                  {new Date(run.startedAt).toLocaleString(locale)}
                </span>
                {run.outcome === 'failed' && <span className="text-destructive">{messages.runLogs.failed}</span>}
                {run.outcome === 'completed' && <span>{messages.runLogs.completed}</span>}
                {run.outcome === 'stopped' && <span>{messages.runLogs.stopped}</span>}
                {run.truncated && <span className="text-[var(--flow-event-ink)]">{copy.truncated}</span>}
                {run.incomplete && (
                  <span className="flex items-center gap-1 text-[var(--flow-event-ink)]">
                    <CircleAlert aria-hidden className="size-3.5" />
                    {copy.incomplete}
                  </span>
                )}
              </>
            ) : (
              copy.none
            )}
          </div>
        )}
        {calls.length > 0 && registrations.length > 0 && (
          <div role="group" aria-label={copy.title} className="flex gap-1 px-4 py-2">
            {[false, true].map((reg) => (
              <Button
                key={String(reg)}
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 rounded-lg text-xs text-muted-foreground aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]"
                aria-pressed={reg === showRegistration}
                onClick={() => setRegistration(reg)}
              >
                {reg ? <ShieldCheck aria-hidden /> : <Phone aria-hidden />}
                {reg ? copy.registration : copy.calls}{' '}
                <span className="font-mono">{reg ? registrations.length : calls.length}</span>
              </Button>
            ))}
          </div>
        )}
        <div
          key={String(showRegistration)}
          role="region"
          aria-label={copy.expected}
          tabIndex={0}
          className="min-h-0 overflow-auto overscroll-contain border-y border-border bg-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          {legs.length ? (
            <table className={cn('w-full table-fixed border-collapse text-xs', run ? 'min-w-[49rem]' : 'min-w-[28rem]')}>
              <thead className="sticky top-0 z-10 bg-muted/95 text-left text-muted-foreground shadow-xs backdrop-blur-md">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {copy.expected}
                  </th>
                  {run && (
                    <th scope="col" className="w-[22rem] border-l border-border px-4 py-2 font-medium">
                      {copy.actual}
                    </th>
                  )}
                </tr>
              </thead>
              {visible.map((leg) => {
                const receiverIndex = leg.pairedWith ? indexById.get(leg.pairedWith) : undefined;
                return (
                  <LegRows
                    key={leg.id}
                    leg={leg}
                    matches={run?.matches[indexById.get(leg.id)!]}
                    times={run?.times}
                    receiver={receiverIndex === undefined ? undefined : legs[receiverIndex]}
                    receiverMatches={receiverIndex === undefined ? undefined : run?.matches[receiverIndex]}
                    copy={copy}
                  />
                );
              })}
            </table>
          ) : (
            <p className="px-8 py-12 text-center text-sm text-muted-foreground">{copy.empty}</p>
          )}
        </div>
        <div className="flex items-start gap-2 bg-card/60 px-5 py-3 text-xs leading-relaxed text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <div>
            {partial && <p className="text-[var(--flow-event-ink)]">{copy.partial}</p>}
            <p>{copy.scope}</p>
            {run && <p>{copy.evidence}</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
