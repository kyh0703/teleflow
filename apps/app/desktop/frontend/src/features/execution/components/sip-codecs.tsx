import { useI18n } from '@/lib/i18n/provider';
import { redactSip } from '../lib/redact-sip';
import type { NegotiatedAudio } from '../../../../bindings/teleflow/internal/app/runlog/models';
import type { ActionLog } from '../types/execution';
import { getEffectiveCallId, type TimelineGroup } from './execution-timeline-model';

export function codecNames(value?: string) {
  return value ? redactSip(value).split(',').join(', ') : '';
}

export function selectedCodec(audio: NegotiatedAudio) {
  const payload = audio.txPayload === audio.rxPayload ? `PT ${audio.txPayload}` : `TX PT ${audio.txPayload} · RX PT ${audio.rxPayload}`;
  return `${redactSip(audio.codec)}/${audio.clockRate} · ${payload}`;
}

type Exchange = {
  request?: ActionLog;
  provisional?: ActionLog;
  response?: ActionLog;
  ack?: ActionLog;
  selected?: NegotiatedAudio;
};

export type AudioHistory = {
  latest: Map<string, ActionLog>;
  exchanges: Map<ActionLog, Exchange>;
};

function exchangeKey(instance: string, call: string, cseq: number, discriminator = '') {
  return JSON.stringify([instance, call, cseq, discriminator]);
}

export function audioHistory(group: TimelineGroup, logs: ActionLog[]): AudioHistory | undefined {
  if (group.kind === 'register') return;
  const transactions = new Map<string, Exchange>();
  const provisional = new Map<string, ActionLog>();
  const answers = new Map<string, Exchange>();
  const exchanges = new Map<ActionLog, Exchange>();
  const latest = new Map<string, ActionLog>();
  for (const { log } of group.rows) {
    const sip = log.sipMessage;
    if (!sip || (sip.method !== 'INVITE' && sip.method !== 'ACK') || sip.cseq == null) continue;
    const id = getEffectiveCallId(log);
    if (!id) continue;
    if (sip.method === 'ACK') {
      const answer = answers.get(exchangeKey(log.instanceId, id, sip.cseq, sip.toTag));
      if (!answer || answer.response?.sipMessage?.direction === sip.direction) continue;
      answer.ack ??= log;
      exchanges.set(log, answer);
      continue;
    }
    const tx = exchangeKey(log.instanceId, id, sip.cseq, sip.branch);
    const exchange = transactions.get(tx) ?? {};
    transactions.set(tx, exchange);
    if (!sip.responseCode) {
      exchange.request ??= log;
      exchanges.set(log, exchange);
      continue;
    }
    if (exchange.request?.sipMessage?.direction === sip.direction || sip.responseCode >= 300) continue;
    const earlyKey = sip.toTag && JSON.stringify([tx, sip.toTag]);
    if (sip.responseCode < 200) {
      if (earlyKey && sip.audioCodecs) provisional.set(earlyKey, log);
      exchanges.set(log, { request: exchange.request, provisional: log });
      continue;
    }
    const dialog = exchangeKey(log.instanceId, id, sip.cseq, sip.toTag);
    const answer = answers.get(dialog) ?? {
      request: exchange.request, response: log, provisional: earlyKey ? provisional.get(earlyKey) : undefined,
    };
    answers.set(dialog, answer);
    exchanges.set(log, answer);
  }
  for (const log of logs) {
    const audio = log.negotiatedAudio;
    if (!audio || audio.cseq == null) continue;
    const exchange = answers.get(exchangeKey(log.instanceId, audio.callId, audio.cseq, audio.toTag));
    if (!exchange?.response || exchange.response.timestamp > log.timestamp) continue;
    if (audio.branch && exchange.response.sipMessage?.branch !== audio.branch) continue;
    exchange.selected = audio;
    if (exchange.request) exchanges.set(exchange.request, exchange);
    const leg = JSON.stringify([log.instanceId, audio.callId]);
    const previous = latest.get(leg);
    if (!previous || previous.timestamp <= log.timestamp) latest.set(leg, log);
  }
  return { latest, exchanges };
}

export function ConnectedAudio({ history }: { history?: AudioHistory }) {
  const { messages: { consoleInspector: copy } } = useI18n();
  if (!history?.latest.size) return null;
  return <section aria-label={copy.connectedAudio} className="flex max-h-24 shrink-0 flex-wrap items-baseline gap-x-4 gap-y-1 overflow-auto border-b bg-card px-3 py-2 text-xs">
    <h3 className="font-medium text-muted-foreground" title={copy.codecHint}>{copy.connectedAudio}</h3>
    {[...history.latest].map(([leg, log]) => <span key={leg} className="inline-flex flex-wrap gap-x-2 font-mono" title={redactSip(log.negotiatedAudio!.callId)}>
      <span>{redactSip(log.instanceLabel || log.instanceId)}</span>
      <strong className="font-semibold text-[var(--flow-success-text)]">{selectedCodec(log.negotiatedAudio!)}</strong>
    </span>)}
  </section>;
}

export function PacketAudio({ history, log }: { history?: AudioHistory; log: ActionLog }) {
  const { messages: { consoleInspector: copy } } = useI18n();
  const exchange = history?.exchanges.get(log);
  if (!exchange) return null;
  const { request, response, provisional, ack, selected } = exchange;
  const late = !request?.sipMessage?.audioCodecs && !!ack?.sipMessage?.audioCodecs;
  const offer = (late ? response : request)?.sipMessage?.audioCodecs;
  const answer = late ? ack?.sipMessage?.audioCodecs : response?.sipMessage?.audioCodecs ?? provisional?.sipMessage?.audioCodecs;
  if (!offer && !answer && !selected) return null;
  const offered = offer?.split(',');
  const common = !selected && offered && answer ? answer.split(',').filter(name => offered.includes(name)) : [];
  return <div className="flex max-h-24 shrink-0 flex-wrap gap-x-4 gap-y-1 overflow-auto border-b px-2 py-1.5 text-xs leading-5">
    {offer && <span>Offer <code>{codecNames(offer)}</code></span>}
    {answer && <span>{!response?.sipMessage?.audioCodecs && !late ? copy.earlySdp : offer ? 'Answer' : 'SDP'} <code>{codecNames(answer)}</code></span>}
    {selected ? <span className="font-medium text-[var(--flow-success-text)]" title={copy.codecHint}>{copy.connectedAudio} <code>{selectedCodec(selected)}</code></span>
      : !!common.length && <span>{copy.sharedCodecs} <code>{redactSip(common.join(', '))}</code></span>}
  </div>;
}
