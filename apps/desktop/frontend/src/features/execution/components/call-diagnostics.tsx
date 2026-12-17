import { Download, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { SelectField, SelectOption } from '@/components/ui/select';
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { useStoredQuality } from '../hooks/use-stored-quality';
import { System } from '@wailsio/runtime';
import { logApi } from '@/features/logs/api';
import { useI18n } from '@/lib/i18n/provider';
import { useExecutionStore } from '../store/execution-store';
import type { ActionLog } from '../types/execution';
import { diagnosticReport, legEvidence, mediaPath, packetRoute, type MediaIndex, type QualityIndex } from '../lib/call-evidence';
import type { SignalDiagnostics } from '../lib/signal-diagnostics';
import { analyzeFaults } from '../lib/fault-diagnosis';
import { wireHint } from '../lib/sip-wire';
import { redactSip } from '../lib/redact-sip';
import { markerLabel, mediaMarkers, type MediaEvidence, type RTCPReport } from '../lib/rtp-traffic';
import { selectedCodec } from './sip-codecs';
import { formatTime, type TimelineGroup, type TimelineRow } from './execution-timeline-model';

const words = {
  ko: { close: '진단 닫기', endpoint: '진단 단말', save: '진단 JSON 저장', failed: '저장 실패', path: '관측된 BYE 순서', cause: '종료 사유',
    timing: '최초 INVITE 기준', duration: '통화 시간', media: 'RTP 경로', measured: '마지막 관측값', unmeasured: '관측한 RTP 정보 없음',
    first: '응답 후 첫 수신', address: 'SIP 주소', diff: 'SDP와 관측 주소가 다릅니다. NAT 또는 미디어 릴레이를 확인하세요.',
    unknown: '미협상 수신 PT', changed: 'SSRC 변경', codecs: '연결 코덱 이력', noReason: 'Reason 없음',
    silent: '최장 디지털 무음', count: '단말별 관측 횟수입니다. 같은 숫자가 전달됐다는 증거는 아닙니다.', privacy: '화면에 불러온 구간 기준 · IP와 Call-ID 포함',
    details: 'RTP 패킷 상세', gaps: '시퀀스 건너뜀', missing: '미수신', wraps: '순환', late: '지연 / 순서 뒤바뀜', duplicates: '중복',
    ptChanges: 'PT 변경', interval: '패킷 간격', mean: '평균', max: '최대', silence: '무음', voice: '유음', events: 'RTP 이벤트', dropped: '이전 이벤트 생략',
    detailHint: '최근 64개 시퀀스 내에서 중복과 지연 도착을 구분합니다. 유음에는 잡음도 포함됩니다. 누락 구간은 추정치입니다.',
    lost: '손실', firstBlock: '첫 보고 블록',
    quality: '마지막 측정 구간', retry: '재전송', loadError: '품질 기록을 불러오지 못했습니다.',
    automatic: '자동 장애 진단', observed: '관측 근거', possible: '가능한 원인', jump: '메시지로 이동',
    limits: '불러온 관측 구간의 패턴 분석입니다. 실제 원인이나 정상 여부를 확정하지 않습니다.',
    noFaults: '일치하는 장애 패턴이 없습니다. 관측이 부족하거나 다른 문제가 있을 수 있습니다.',
  },
  en: { close: 'Close diagnostics', endpoint: 'Diagnostic endpoint', save: 'Save diagnostics JSON', failed: 'Save failed', path: 'Observed BYE order', cause: 'End reason',
    timing: 'From first INVITE', duration: 'Call duration', media: 'RTP path', measured: 'Last observation', unmeasured: 'No observed RTP data',
    first: 'First RX after answer', address: 'SIP addresses', diff: 'Observed address differs from SDP. Check NAT or a media relay.',
    unknown: 'Unnegotiated RX PT', changed: 'SSRC changes', codecs: 'Connected codec history', noReason: 'No Reason header',
    silent: 'Longest digital silence', count: 'Endpoint observations only. Counts do not confirm matching digits.', privacy: 'Loaded trace only · Includes IPs and Call-IDs',
    details: 'RTP packet details', gaps: 'Sequence gaps', missing: 'Missing', wraps: 'Wraps', late: 'Late / out of order', duplicates: 'Duplicates',
    ptChanges: 'PT changes', interval: 'Packet interval', mean: 'Mean', max: 'Max', silence: 'Silence', voice: 'Non-silent', events: 'RTP events', dropped: 'Earlier events omitted',
    detailHint: 'Duplicates and late arrivals are distinguished within 64 sequence numbers. Non-silent audio includes noise. Gap times are estimates.',
    lost: 'Lost', firstBlock: 'First report block',
    quality: 'Last measurement window', retry: 'Retransmissions', loadError: 'Could not load quality history.',
    automatic: 'Automatic fault diagnosis', observed: 'Observed evidence', possible: 'Possible causes', jump: 'Jump to message',
    limits: 'Pattern analysis of loaded observations only. Findings do not establish a root cause or a health verdict.',
    noFaults: 'No matching fault pattern in the loaded observations. Evidence may be incomplete or other issues may exist.',
  },
};

interface Props {
  group: TimelineGroup;
  signals: SignalDiagnostics;
  logs: ActionLog[];
  runId?: string;
  saved?: MediaIndex;
  running: boolean;
  onJump: (id: string) => void;
  onClose: () => void;
}
const jump = 'block w-full rounded py-1 text-left font-mono text-xs leading-5 font-normal whitespace-normal';
const section = 'space-y-1.5 border-b px-3 py-2.5';
const heading = 'text-xs font-semibold';
function DetailSection({ title, value, children }: { title: string; value?: string | number; children: ReactNode }) {
  return <Disclosure className="border-b" triggerClassName="gap-2 px-3 py-2.5 hover:bg-muted/60" contentClassName="space-y-1.5 px-3 pb-3"
    title={<>
      <span className={heading}>{title}</span>
      <span className="ml-auto truncate font-mono text-muted-foreground">{value}</span>
    </>}>
    {children}
  </Disclosure>;
}
const ms = (value: number) => `${Number(value.toFixed(3))} ms`;
const noQuality: QualityIndex = {};
const noTraffic: MediaIndex = {};

function Report({ report, type }: { report: RTCPReport; type: 'SR' | 'RR' }) {
  const { locale } = useI18n();
  const text = words[locale];
  if (![report.at, report.count, report.ssrc, report.blocks].every(Number.isFinite)
    || (type === 'SR' && ![report.packets, report.octets, report.rtpTime].every(Number.isFinite))
    || (report.blocks > 0 && ![report.source, report.lastSeq, report.lost, report.lossPercent, report.jitter].every(Number.isFinite))) return null;
  return <div className="border-t pt-1">
    <div className="flex flex-wrap justify-between gap-x-2">
      <b>RTCP {type} ×{report.count}</b><span className="font-mono text-muted-foreground">{formatTime(report.at)}</span>
    </div>
    <div>SSRC {report.ssrc}{type === 'SR' && <> · {report.packets} pkt · {report.octets} B · RTP TS {report.rtpTime}</>}</div>
    {report.blocks > 0 && <>
      {report.blocks > 1 && <div className="text-muted-foreground">{text.firstBlock} · 1/{report.blocks}</div>}
      <div>SSRC {report.source} · #{report.lastSeq} · {text.lost} {report.lost} ({Number(report.lossPercent.toFixed(3))}%) · Jitter {report.jitter} ts</div>
    </>}
  </div>;
}

function PacketDetails({ media }: { media: MediaEvidence }) {
  const { locale } = useI18n();
  const text = words[locale];
  const markers = useMemo(() => mediaMarkers(media.markers), [media.markers]);
  if (!media.rxDetails && !media.txDetails && !markers.length) return null;
  return <DetailSection title={text.details} value={markers.length ? `${text.events} · ${markers.length}` : undefined}>
    {(['rx', 'tx'] as const).map(side => {
      const details = media[`${side}Details`];
      if (!details || ![details.gaps, details.missing, details.wraps, details.late, details.duplicates, details.ptChanges,
        details.intervals, details.intervalMs, details.meanIntervalMs, details.maxIntervalMs, details.silenceMs, details.voiceMs].every(Number.isFinite)) return null;
      return <div key={side} className="space-y-1 border-t py-1.5">
        <h5 className="font-mono font-semibold">{side.toUpperCase()}</h5>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2">
          {([[text.gaps, details.gaps], [text.missing, details.missing], [text.wraps, details.wraps],
            [text.late, details.late], [text.duplicates, details.duplicates], [text.ptChanges, details.ptChanges]] as const).map(([name, value]) =>
            <div key={name} className="contents"><dt className="text-muted-foreground">{name}</dt>
              <dd className="text-right font-mono">{value}</dd></div>)}
        </dl>
        {details.intervals > 0 && <p>{text.interval} {ms(details.intervalMs)} · {text.mean} {ms(details.meanIntervalMs)} · {text.max} {ms(details.maxIntervalMs)}</p>}
        {details.ptimeMs != null && Number.isFinite(details.ptimeMs) && <p>ptime {ms(details.ptimeMs)}</p>}
        {details.silenceMs + details.voiceMs > 0 && <p>G.711 · {text.silence} {ms(details.silenceMs)} · {text.voice} {ms(details.voiceMs)}</p>}
        {details.sr && <Report type="SR" report={details.sr} />}
        {details.rr && <Report type="RR" report={details.rr} />}
      </div>;
    })}
    <p className="text-muted-foreground">{text.detailHint}</p>
    {!!media.markersDropped && Number.isFinite(media.markersDropped) && <p>{text.dropped} · {media.markersDropped}</p>}
    {markers.length > 0 && <ol aria-label={text.events} className="max-h-48 divide-y overflow-y-auto font-mono text-[11px]">
      {markers.map((marker, i) => <li key={i} className="py-1">
        <span className="text-muted-foreground">{formatTime(marker.at)}</span>{' '}
        <span className={marker.kind === 'gap' ? 'font-semibold text-destructive' : undefined}>{markerLabel(marker, locale)}</span>
      </li>)}
    </ol>}
  </DetailSection>;
}

export function CallDiagnostics({ group, signals, logs, saved, runId, running, onJump, onClose }: Props) {
  const { locale, messages: { consoleInspector: copy } } = useI18n();
  const text = words[locale];
  const [selection, setSelection] = useState('');
  const traffic = useExecutionStore(state => !saved || (running && runId === state.logRunId) ? state.rtpTraffic : saved);
  const liveQuality = useExecutionStore(state => !saved || (running && runId === state.logRunId) ? state.rtpByCall : undefined);
  const ids = useMemo(() => group.kind === 'register' ? [] : [...new Set(signals.legs.map(leg => leg.callId))], [group.kind, signals]);
  const { data: stored, isError: loadFailed } = useStoredQuality(runId, ids, !liveQuality);
  const evidence = useMemo(() => signals.legs.map(leg => legEvidence(leg, group, signals, logs, traffic ?? noTraffic, liveQuality ?? stored ?? noQuality)),
    [group, signals, logs, traffic, liveQuality, stored]);
  const findings = useMemo(() => analyzeFaults(group, evidence), [group, evidence]);
  const chosen = evidence.find(item => item.key === selection) ?? evidence[0];
  const registration = group.kind === 'register' || !!chosen?.packets.length && chosen.packets.every(({ row }) => row.log.sipMessage?.method === 'REGISTER');
  const media = chosen?.track?.media;
  const leg = chosen?.leg;
  const linked = group.dialogs?.find(dialog => dialog.ids.includes(leg?.callId));
  const peers = evidence.filter(item => item !== chosen && item.leg.instanceId !== leg?.instanceId &&
    (item.leg.callId === leg?.callId || linked?.ids.includes(item.leg.callId)));
  const peer = peers.length === 1 ? peers[0] : undefined;
  const point = chosen?.point;
  const path = signals.byePaths.find(rows => rows.some(row => row === leg?.bye));
  const initial = leg?.invite;
  const first = media?.firstRxAt != null && initial && leg?.answerMs != null
    ? media.firstRxAt - Math.floor((initial.timestampMicros != null ? initial.timestampMicros / 1000 : initial.timestamp) + leg.answerMs)
    : undefined;
  const timings = [['100', leg?.tryingMs], ['180', leg?.ringingMs], ['183', leg?.progressMs], ['2xx', leg?.answerMs], ['ACK', leg?.ackMs]] as const;
  const mismatch = media?.sdpRemote && ((media.txAddr && media.txAddr !== media.sdpRemote) || (media.rxAddr && media.rxAddr !== media.sdpRemote));
  const reason = leg?.reason;
  const shortList = evidence.length <= 3 && new Set(evidence.map(item => item.leg.label)).size === evidence.length;
  const codec = chosen?.history.at(-1)?.audio;
  const rowButton = (row: TimelineRow, value: string) => <Button type="button" variant="link" size="custom" key={row.id} className={jump} onClick={() => onJump(row.id)}>
    <span className="text-[11px] text-muted-foreground">{formatTime(row.timestamp, row.timestampMicros)}</span>{' '}{value}
  </Button>;
  const save = useMutation({
    mutationFn: async () => {
      const report = diagnosticReport(group, signals, evidence);
      if (System.IsDesktop()) await logApi.saveDiagnostics(report);
      else {
        const href = URL.createObjectURL(new Blob([report], { type: 'application/json' }));
        const link = document.createElement('a');
        link.download = 'teleflow-diagnostics.json';
        link.href = href;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      }
    },
  }, queryClient);
  return <section data-call-diagnostics="" aria-label={copy.diagnostics} className="min-h-0 shrink-0 basis-[55%] overflow-y-auto overscroll-contain border-t bg-card text-xs leading-5 break-words tabular-nums @min-[54rem]/inspector:basis-[21rem] @min-[54rem]/inspector:border-t-0 @min-[54rem]/inspector:border-l">
    <header className="sticky top-0 z-10 space-y-1 border-b bg-card px-3 py-2">
      <div className="flex items-center gap-2"><h3 className="mr-auto font-semibold">{copy.diagnostics}</h3>
        <Button type="button" variant="ghost" size="xs" className="rounded hover:bg-muted has-[>svg]:px-1.5" title={text.privacy} aria-label={text.save} disabled={save.isPending} onClick={() => save.mutate()}><Download className="size-3.5" />JSON</Button>
        <Button type="button" variant="ghost" size="icon-xs" autoFocus aria-label={text.close} title={`${text.close} (Esc)`} onClick={onClose} className="rounded hover:bg-muted"><X className="size-4" /></Button>
      </div>
      {save.isError && <div role="alert" className="text-destructive">{text.failed}</div>}
      {chosen && shortList && <div role="group" aria-label={text.endpoint} className="flex gap-1 rounded-md bg-muted p-1">
        {evidence.map(({ key, leg }) => <Button type="button" variant="ghost" size="custom" key={key} aria-pressed={chosen.key === key}
          title={redactSip(`${leg.label} · ${leg.callId}`)} onClick={() => setSelection(key)}
          className="block min-w-0 flex-1 truncate rounded px-2 py-1 font-mono text-xs leading-5 font-semibold text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-sm">
          {redactSip(leg.label)}
        </Button>)}
      </div>}
      {chosen && !shortList && <SelectField aria-label={text.endpoint} value={chosen.key} onValueChange={setSelection} className="h-7 max-w-full rounded bg-background px-1 py-0 font-mono text-xs">
        {evidence.map(({ key, leg }) => <SelectOption key={key} value={key}>{redactSip(`${leg.label} · ${leg.callId}`)}</SelectOption>)}
      </SelectField>}
    </header>
    <section aria-label={text.automatic} className={section}>
      <h4 className={heading}>{text.automatic} · {findings.length}</h4>
      <p className="text-muted-foreground">{text.limits}</p>
      {findings.length ? <ol className="divide-y">
        {findings.map(finding => <li key={finding.id} className="space-y-2 py-2">
          <h5 className="font-semibold text-[var(--flow-event-ink)]">{finding.title[locale]}</h5>
          <p className="font-mono text-[11px] text-muted-foreground">{redactSip(finding.rows[0].log.instanceLabel || finding.rows[0].log.instanceId)}</p>
          <dl className="space-y-2">
            <div><dt className="font-semibold">{text.observed}</dt><dd>{finding.evidence[locale]}</dd></div>
            <div><dt className="font-semibold">{text.possible}</dt><dd className="text-muted-foreground">{finding.possibleCauses[locale]}</dd></div>
          </dl>
          <div>{finding.rows.map(row => <Button type="button" variant="link" size="custom" key={row.id} className={jump}
            aria-label={`${text.jump} · ${formatTime(row.timestamp, row.timestampMicros)} · ${redactSip(row.label)}`} onClick={() => onJump(row.id)}>
            <span className="text-[11px] text-muted-foreground">{formatTime(row.timestamp, row.timestampMicros)}</span>{' '}{redactSip(row.label)}
          </Button>)}</div>
        </li>)}
      </ol> : <p className="text-muted-foreground">{text.noFaults}</p>}
    </section>
    {chosen && leg ? <>
      {!registration && <><div className={section}><div className="flex flex-wrap items-center justify-between gap-1">
        <h4 className={heading} title={text.measured}>{text.media}</h4>
        {codec && <span className="font-mono text-[11px] text-muted-foreground">{selectedCodec(codec)}</span>}
      </div>
        {media ? <>
          <div className="font-mono break-all text-muted-foreground">SDP · {media.sdpRemote ?? '—'}</div>
          {media.rxEnabled === false ? <p>{copy.rtp.pausedRx}</p> : media.txEnabled === false ? <p>{copy.rtp.hold}</p>
            : media.monitored === false && <p>{copy.rtp.notReading}</p>}
          {(['tx','rx'] as const).map(side => <div key={side} className="rounded bg-muted/60 px-2 py-1 font-mono break-all">
            <div><b className={side === 'tx' ? 'text-[var(--accent-text)]' : 'text-[var(--flow-success-text)]'}>{side.toUpperCase()}</b> {mediaPath(media, side)}</div>
            <div className="text-[11px] text-muted-foreground">PT {media[`${side}PT`] ?? '—'} · SSRC {media[`${side}SSRC`] ?? '—'} · {side === 'tx' ? chosen.track.sent : chosen.track.received} pkt</div>
          </div>)}
          {mismatch && <p className="text-[var(--flow-event-ink)]">{text.diff}</p>}
          {media.unexpectedPT != null && <p className="font-semibold text-destructive">{text.unknown} {media.unexpectedPT}</p>}
          {!!(media.txChanges || media.rxChanges) && <p>{text.changed} · TX {media.txChanges} · RX {media.rxChanges}</p>}
          {first != null && first >= 0 && <p>{text.first} · {ms(first)}</p>}
          {!!media.maxSilentMs && media.maxSilentMs >= 1000 && <p>{text.silent} · {ms(media.maxSilentMs)}</p>}
        </> : <p className="text-muted-foreground">{text.unmeasured}</p>}
        {point && <dl aria-label={text.quality} title={text.quality} className="grid grid-cols-3 divide-x border-t pt-2 text-center">
          {([['Loss', point.lossPercent == null ? '—' : `${point.lossPercent.toFixed(2)}%`], ['Jitter', point.jitterMs == null ? '—' : ms(point.jitterMs)], ['MOS', point.mos?.toFixed(2) ?? '—']] as const).map(([label, value]) =>
            <div key={label}><dt className="text-[11px] text-muted-foreground">{label}</dt><dd className="font-mono font-semibold">{value}</dd></div>)}
        </dl>}
        {loadFailed && <p className="text-destructive">{text.loadError}</p>}
      </div>
      {media && <PacketDetails media={media} />}
      {(path || reason) && <div className={section}>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h4 className={heading}>{path ? text.path : text.cause}</h4>
          {leg.durationMs != null && <span className="text-muted-foreground">{text.duration} · {(leg.durationMs / 1000).toFixed(3)} s</span>}
        </div>
        {reason ? rowButton(reason.row, [reason.protocol, reason.cause, reason.text].filter(v => v != null).join(' · ')) : <p className="text-muted-foreground">{text.noReason}</p>}
        {path?.map(row => rowButton(row, `${row.log.sipMessage?.direction === 'sent' ? 'TX' : 'RX'} · ${packetRoute(group, row)}`))}
        {leg.byeOkMs != null && <div>BYE → 200 · {ms(leg.byeOkMs)}</div>}
      </div>}
      {initial && timings.some(([, value]) => value != null) && <div className={section}><h4 className={heading}>{text.timing}</h4><div className="flex flex-wrap gap-x-3 gap-y-1 font-mono">
        {timings.map(([code, value]) => value == null ? null : <span key={code}><span className="text-muted-foreground">{code}</span> {ms(value)}</span>)}
      </div></div>}</>}
      <DetailSection title={text.address}>
        <p className="break-all font-mono text-muted-foreground">Call-ID · {redactSip(leg.callId)}</p>
        {chosen.packets.map(({ row }) => {
          const sip = row.log.sipMessage!;
          if (sip.method !== 'INVITE' && sip.method !== 'REGISTER' || sip.responseCode && sip.responseCode < 200) return null;
          return <div key={row.id}>{rowButton(row, redactSip(row.label))}<div className="font-mono text-[11px] whitespace-pre-line break-all text-muted-foreground">{wireHint(sip)}</div></div>;
        })}
      </DetailSection>
      {!registration && !!chosen.history.length && <DetailSection title={text.codecs} value={chosen.history.length}>
        {chosen.history.map(({ audio, row }) => rowButton(row, selectedCodec(audio)))}
      </DetailSection>}
      {!registration && <DetailSection title="DTMF" value={`TX ${(media?.dtmfTx ?? 0) + chosen.info.tx} · RX ${media?.monitored ? (media.dtmfRx ?? 0) + chosen.info.rx : chosen.info.rx || '—'}`}>
        <p>RFC 4733 · TX {media?.dtmfTx ?? '—'} · RX {media?.monitored ? media.dtmfRx ?? '—' : '—'}</p>
        {peer && media?.dtmfTx != null && media.dtmfTx > 0 && <p className="font-mono">
          {redactSip(leg.label)} TX {media.dtmfTx} → {redactSip(peer.leg.label)} RX {peer.track?.media?.monitored ? peer.track.media.dtmfRx ?? '—' : '—'}
        </p>}
        <p>SIP INFO · TX {chosen.info.tx} · RX {chosen.info.rx}</p>
        {peer && chosen.info.tx > 0 && <p className="font-mono">
          {redactSip(leg.label)} TX {chosen.info.tx} → {redactSip(peer.leg.label)} RX {peer.info.rx}
        </p>}
        <p className="text-muted-foreground">{text.count}</p>
      </DetailSection>}
      {leg.retransmissions > 0 ? <DetailSection title={text.retry} value={leg.retransmissions}>
        {chosen.packets.map(({ row, original }) => original && rowButton(row, `${redactSip(row.label)} +${ms(row.timestamp-original.timestamp)}`))}
      </DetailSection> : <div className="flex justify-between border-b px-3 py-2 text-muted-foreground"><span>{text.retry}</span>0</div>}
    </> : <p className="p-3 text-muted-foreground">{copy.missingLeg}</p>}
    <p className="p-3 text-muted-foreground">{text.privacy}</p>
  </section>;
}
