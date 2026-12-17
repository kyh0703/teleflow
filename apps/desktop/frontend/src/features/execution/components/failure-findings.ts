import { formatMessage, type translations } from '@/lib/i18n/messages';
import type { AppLocale } from '@/lib/i18n/types';
import type { CallCheck, CallFailure, Check, ConnectedAudioEvidence, GateCheck, Result, ResumeAudioEvidence } from '../../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import type { Verdict } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { gateUnit } from './gate-unit';

type Messages = (typeof translations)[AppLocale];
export type TestVerdict = Verdict & Partial<Pick<Result, 'evidence'>>;
type Advice = keyof Messages['failureDiagnosis']['advice'];

export interface Finding {
  advice: Advice;
  observed: string;
  expected?: string;
  callId?: string;
  instance?: string;
}

export function responseAdvice(method: string, code: number): Advice {
  switch (code) {
    case 401: case 407: return 'auth';
    case 403: return 'forbidden';
    case 404: case 410: return 'route';
    case 408: case 504: return 'timeout';
    case 480: return 'unavailable';
    case 486: case 600: return 'busy';
    case 488: return 'codec';
    default:
      if (code >= 500 && code < 600) return 'server';
      return method === 'INFO' && code >= 400 ? 'info' : 'response';
  }
}

function responseFinding(check: Check, verdict: TestVerdict, messages: Messages): Finding {
  const { method, code, observedCodes } = check;
  let response = observedCodes.at(-1);
  let finals = 0;
  for (const value of observedCodes) {
    if (value < 200) continue;
    if (value === 401 || value === 407) {
      if (!finals) response = value;
    } else {
      response = value;
      finals++;
    }
  }
  const sample = verdict.evidence?.[method]?.find((message) => response == null
    ? message.direction === 'sent' && message.code === 0
    : message.direction === 'received' && message.code === response);
  let advice: Advice;
  if (response == null) advice = 'noResponse';
  else if (response < 200) advice = 'noFinal';
  else if (finals > 1 || verdict.checks.some((other) => other.passed && other.method === method && other.code === response)) advice = 'response';
  else advice = responseAdvice(method, response);
  return {
    advice, expected: `${method} ${code}`,
    observed: observedCodes.join(', ') || messages.scenarioTest.noResponse,
    callId: sample?.callId, instance: sample?.instance,
  };
}

function gateFinding(gate: GateCheck, verdict: Verdict, messages: Messages): Finding {
  const { metric, actual, operator, limit } = gate;
  const { scenarioTest: copy, failureDiagnosis: diagnosis } = messages;
  const { rtp } = verdict.metrics;
  const unit = gateUnit(metric);
  const label = ({ asr: 'ASR', loss: copy.loss, jitter: copy.jitter, mos: 'MOS', problems: copy.historySIPProblems })[metric] ?? metric;
  const expected = `${label} ${operator === '>=' ? '≥' : '≤'} ${limit}${unit}`;
  const observed = actual == null ? copy.noSamples : `${actual}${unit}`;
  const eligible = metric === 'loss' ? rtp.lossWindows : metric === 'jitter' ? rtp.jitterWindows : metric === 'mos' ? rtp.mosWindows : undefined;
  if (eligible != null && eligible < rtp.windows) {
    const coverage = formatMessage(diagnosis.incomplete, { eligible, total: rtp.windows });
    return { advice: 'coverage', observed: `${observed} · ${coverage}`, expected };
  }
  if (actual == null) return { advice: eligible != null ? 'coverage' : 'noSamples', observed, expected };
  if (metric === 'problems') {
    const sample = verdict.protocolChecks?.[0];
    if (!sample) return { advice: 'protocol', observed, expected };
    const message = /^(?:[A-Z]+|[1-6]\d\d(?: \([A-Z]+\))?)$/.test(sample.message) ? sample.message : 'SIP';
    const field = /^(Via|Contact|Call-ID|From|To|CSeq|Max-Forwards|Content-Length|Content-Type|sdp|offer\/answer):/.exec(sample.problem)?.[1];
    const direction = sample.direction === 'sent' ? copy.sent : copy.received;
    return {
      advice: 'protocol', expected, callId: sample.callId, instance: sample.instance,
      observed: `${observed} · ${direction} ${message}${field ? ` · ${field}` : ''} ×${sample.count}`,
    };
  }
  const advice = ({ asr: 'asr', p95: 'latency', 'tls-reconnects': 'tls' } as const)[metric] ?? 'mediaQuality';
  return { advice, observed, expected };
}

function statusLabel(labels: Record<string, string>, status: string, fallback: string): string {
  return Object.hasOwn(labels, status) ? labels[status] : fallback;
}

function audioFinding(audio: ConnectedAudioEvidence, messages: Messages): Finding {
  const { scenarioTest: copy } = messages;
  const status = statusLabel(copy.linkAudioStatus, audio.status, copy.linkAudioStatus['not-measured']);
  const advice = ({ silent: 'silent', 'insufficient-audio': 'shortAudio', 'no-rtp': 'noRtp', 'unsupported-codec': 'g711' } as const)[audio.status] ?? 'audioUnavailable';
  const observed = advice === 'audioUnavailable' || advice === 'g711' ? status : formatMessage(copy.linkAudioCounts, {
    status, windows: audio.windows, nonSilent: audio.nonSilentPackets, audio: audio.audioPackets,
  });
  return { advice, expected: 'RX AUDIO', observed };
}

const sipStep = /^(TX|RX) ([A-Z]+)(?:=([1-6]\d\d))?( SDP(?:=[A-Z\d,_-]+)?)?$/;
const earlyStep = /^RX EARLY-(?:RTP|AUDIO)(?:=[A-Z\d_-]+)?$/;

function stepFinding(failure: CallFailure, messages: Messages): Finding {
  const { step, observed, elapsedMs, limitMs } = failure;
  const want = sipStep.exec(step);
  const got = observed && sipStep.exec(observed);
  const early = earlyStep.test(step);
  const expected = want || early ? step : undefined;
  if (limitMs != null && (elapsedMs != null ? elapsedMs > limitMs : got || early)) {
    return {
      advice: elapsedMs == null ? 'timingUnavailable' : 'late',
      expected: `${expected ? `${expected} · ` : ''}≤ ${limitMs} ms`,
      observed: elapsedMs == null ? messages.scenarioTest.noSamples : `${messages.scenarioTest.callElapsed}: ${elapsedMs} ms`,
    };
  }
  if (early) return { advice: 'early', expected, observed: observed && /^[A-Z\d_-]+ PT \d+$/.test(observed) ? observed : messages.failureDiagnosis.missing };
  let advice: Advice = 'sequence';
  if (want?.[2] === 'AUDIO') advice = 'audioUnavailable';
  else if (want?.[2] === 'DTMF') advice = 'dtmf';
  else if (want && got && want[1] === got[1] && want[2] === got[2]) {
    if (want[3] !== got[3] && got[3] && got[1] === 'RX') advice = responseAdvice(got[2], Number(got[3]));
    else if (want[4] && want[3] === got[3]) advice = 'codec';
  }
  return { advice, expected, observed: got ? got[0] : messages.failureDiagnosis.missing };
}

function callFindings(check: CallCheck, messages: Messages, findings: Finding[]) {
  const { scenarioTest: copy, failureDiagnosis: diagnosis } = messages;
  const start = findings.length;
  const addMedia = (callId: string | undefined, instance: string, audio?: ConnectedAudioEvidence | null, resume?: ResumeAudioEvidence | null) => {
    if (audio && audio.status !== 'audible') {
      findings.push({ ...audioFinding(audio, messages), callId, instance });
    } else if (resume && resume.status !== 'recovered') {
      const label = statusLabel(copy.linkResumeStatus, resume.status, diagnosis.missing);
      findings.push({
        advice: 'resume', callId, instance,
        expected: resume.limitMs == null ? 'RESUME-AUDIO' : `RESUME-AUDIO ≤ ${resume.limitMs} ms`,
        observed: resume.elapsedMs == null ? label : `${label} · ${resume.elapsedMs} ms`,
      });
    }
  };
  for (const sample of check.audio ?? []) addMedia(sample.callId, sample.instance, sample.audio);
  for (const link of check.links ?? []) {
    if (link.passed) continue;
    addMedia(link.outboundCallId, link.outboundInstance, link.outboundAudio, link.outboundResume);
    addMedia(link.inboundCallId, link.inboundInstance, link.inboundAudio, link.inboundResume);
  }
  for (const transfer of check.transfers ?? []) {
    if (transfer.passed) continue;
    addMedia(transfer.peerCallId, transfer.peer, transfer.peerAudio);
    addMedia(transfer.targetCallId, transfer.target, transfer.targetAudio);
  }
  for (const nat of check.nats ?? []) {
    if (nat.passed) continue;
    if (nat.status === 'audio-failed') {
      addMedia(nat.outboundCallId, nat.outboundInstance ?? '', nat.outboundMedia?.audio);
      addMedia(nat.inboundCallId, nat.inboundInstance, nat.inboundMedia?.audio);
    } else {
      findings.push({ advice: 'nat', expected: 'NAT', observed: statusLabel(copy.natStatus, nat.status, diagnosis.missing),
        callId: nat.outboundCallId, instance: nat.outboundInstance });
    }
  }
  for (const prack of check.pracks ?? []) {
    if (prack.status === 'acknowledged') continue;
    const status = statusLabel(copy.prackStatus, prack.status, diagnosis.missing);
    findings.push({
      advice: 'prack', callId: prack.callId, instance: prack.instance,
      expected: `INVITE ${prack.provisionalCode} → PRACK${prack.limitMs == null ? '' : ` ≤ ${prack.limitMs} ms`}`,
      observed: `${status}${prack.prackCode ? ` · ${prack.prackCode}` : ''}${prack.elapsedMs == null ? '' : ` · ${prack.elapsedMs} ms`}`,
    });
  }
  for (const session of check.sessions ?? []) {
    if (session.status === 'refreshed' || session.status === 'expired') continue;
    const status = statusLabel(copy.sessionStatus, session.status, diagnosis.missing);
    const refresh = session.status === 'late' ? session.refreshes?.at(-1) : undefined;
    findings.push({
      advice: 'session', callId: session.callId, instance: session.instance,
      expected: refresh?.deadlineMs == null ? 'SESSION' : `SESSION < ${refresh.deadlineMs} ms`,
      observed: refresh?.elapsedMs == null ? status : `${status} · ${refresh.elapsedMs} ms`,
    });
  }
  const family = check.rule.split(' ', 1)[0];
  const ruleAdvice = ({ PRACK: 'prack', SESSION: 'session', LINK: 'link', TRANSFER: 'transfer', RINGGROUP: 'ringGroup' } as const)[family];
  const passCount = formatMessage(copy.callPassCount, { passed: check.passedCalls, total: check.calls });
  for (const failure of check.failures ?? []) {
    const { callId, instance } = failure;
    if (!ruleAdvice || (ruleAdvice === 'link' && failure.elapsedMs != null && failure.limitMs != null)) {
      if (failure.step === 'RX AUDIO' && check.audio?.some((sample) => sample.callId === callId && sample.instance === instance)) continue;
      findings.push({ ...stepFinding(failure, messages), callId, instance });
    } else if (findings.length === start) {
      findings.push({ advice: ruleAdvice, expected: family, observed: passCount, callId, instance });
    }
  }
  if (findings.length === start) findings.push({ advice: ruleAdvice ?? 'sequence', expected: ruleAdvice ? family : 'CALL', observed: passCount });
}

function executionFinding(error: string, messages: Messages): Finding | undefined {
  const instance = /^instance ([\p{L}\d._-]+): /u.exec(error);
  const reason = instance ? error.slice(instance[0].length) : error;
  const dtmf = /^(receive DTMF|send DTMF(?: digit [\dA-D*#])?) \((rtp|sip-info|inband)\): (.*)$/.exec(reason);
  const timeout = /^(Incoming|Connected|Disconnected|Held|Retrieved|Transferred|Alerted|ReInviteReceived) event timeout after ([\d.hms]+): context deadline exceeded$/.exec(reason);
  const { scenarioTest: copy } = messages;
  if (reason === 'no active dialog for SendDTMF' || reason === 'no active dialog for DtmfReceived' ||
    reason === 'RTP DTMF requires negotiated media' || dtmf?.[3] === 'RTP DTMF requires negotiated media' ||
    reason === 'send in-band DTMF: in-band DTMF requires established media' || dtmf?.[3] === 'in-band DTMF requires established media') {
    return { advice: 'dtmfDialog', observed: `DTMF · ${copy.failed}`, instance: instance?.[1] };
  }
  if (reason.startsWith('send in-band DTMF: in-band DTMF requires G.711') || dtmf?.[3] === 'in-band DTMF requires negotiated G.711 PCMU or PCMA') {
    return { advice: 'g711', observed: `DTMF · ${copy.linkAudioStatus['unsupported-codec']}`, instance: instance?.[1] };
  }
  if (dtmf || reason.startsWith('send in-band DTMF: ') || reason.startsWith('RTP DTMF: ')) {
    const mode = dtmf?.[2] ?? (reason.startsWith('RTP') ? 'rtp' : 'inband');
    const direction = dtmf?.[1] === 'receive DTMF' ? 'RX' : 'TX';
    const transport = mode === 'rtp' ? 'RTP' : mode === 'sip-info' ? 'SIP INFO' : 'G.711';
    const status = dtmf?.[3] === 'context deadline exceeded' ? copy.poolOutcomes.timedOut : copy.failed;
    return { advice: 'dtmf', observed: `${direction} DTMF · ${transport} · ${status}`, instance: instance?.[1] };
  }
  if (timeout || reason === 'context deadline exceeded') {
    return { advice: 'timeout', observed: timeout ? `${timeout[1]} · ${copy.poolOutcomes.timedOut} (${timeout[2]})` : copy.poolOutcomes.timedOut, instance: instance?.[1] };
  }
}

export function failureFindings(verdict: TestVerdict, messages: Messages): Finding[] {
  const findings: Finding[] = [];
  if (verdict.passed || verdict.execution === 'stopped') return findings;
  for (const check of verdict.checks) {
    if (!check.passed) findings.push(responseFinding(check, verdict, messages));
  }
  for (const check of verdict.callChecks ?? []) {
    if (!check.passed) callFindings(check, messages, findings);
  }
  for (const gate of verdict.gates) {
    if (!gate.passed) findings.push(gateFinding(gate, verdict, messages));
  }
  for (const pool of verdict.metrics?.pools ?? []) {
    if (pool.oneWay > 0) findings.push({
      advice: 'noRtp', instance: pool.poolId, observed: `${messages.liveCapture.oneWayRtp} · ${pool.oneWay}`,
    });
    if (pool.timedOut > 0) findings.push({
      advice: 'timeout', instance: pool.poolId, observed: `${messages.scenarioTest.poolOutcomes.timedOut} · ${pool.timedOut}`,
    });
    if (pool.failed > 0) findings.push({
      advice: 'sequence', instance: pool.poolId, observed: `${messages.scenarioTest.poolOutcomes.failed} · ${pool.failed}`,
      callId: pool.lastFailedCallId,
    });
  }
  if (verdict.execution === 'failed') {
    const execution = executionFinding(verdict.error ?? '', messages);
    if (execution) findings.push(execution);
  }
  if (findings.length === 0) findings.push({
    advice: 'unknown', observed: verdict.execution === 'failed' ? messages.failureDiagnosis.execution : messages.failureDiagnosis.noDetails,
  });
  return findings;
}
