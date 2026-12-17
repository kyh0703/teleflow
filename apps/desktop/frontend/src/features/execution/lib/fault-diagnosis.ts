import type { TimelineGroup, TimelineRow } from '../components/execution-timeline-model';
import type { SIPMessageDetail } from '../types/execution';
import type { LegEvidence } from './call-evidence';
import { trafficKey } from './rtp-traffic';

export type FaultKind = 'missing-ack' | 'one-way-media' | 'termination-32s' | 'sdp-rejected' | 'session-timer' | 'periodic-termination' | 'registration-auth';
type Localized = { ko: string; en: string };
export type FaultFinding = {
  id: string;
  kind: FaultKind;
  endpointKey?: string;
  title: Localized;
  evidence: Localized;
  possibleCauses: Localized;
  rows: TimelineRow[];
};

const at = (row: TimelineRow) => row.timestampMicros != null ? row.timestampMicros / 1000 : row.timestamp;
const seconds = (ms: number) => `${Number((ms / 1000).toFixed(3))} s`;
const sipOf = (row: TimelineRow) => row.log.sipMessage!;
const accepted = (sip: SIPMessageDetail) => sip.responseCode != null && sip.responseCode >= 200 && sip.responseCode < 300;
function tagsMatch(a: SIPMessageDetail, b: SIPMessageDetail, reverse = false) {
  const from = reverse ? b.toTag : b.fromTag;
  const to = reverse ? b.fromTag : b.toTag;
  return (!a.fromTag || !from || a.fromTag === from) && (!a.toTag || !to || a.toTag === to);
}
function sameTransaction(a: SIPMessageDetail, b: SIPMessageDetail) {
  return a.method === b.method && a.cseq != null && a.cseq === b.cseq && a.branch === b.branch &&
    a.direction !== b.direction && tagsMatch(a, b);
}
function answerRow(item: LegEvidence) {
  const { invite, answerMs } = item.leg;
  if (!invite || answerMs == null) return;
  return item.packets.find(({ row }) => accepted(sipOf(row)) && sipOf(row).method === 'INVITE' &&
    Math.abs(at(row) - at(invite) - answerMs) < 0.001)?.row;
}
function header(row: TimelineRow, name: string) {
  const raw = sipOf(row).raw;
  if (!raw) return;
  const headers = raw.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' ');
  return new RegExp(`^${name}[ \\t]*:[ \\t]*([^\\r\\n]*)`, 'im').exec(headers)?.[1];
}
function expiry(row: TimelineRow) {
  const value = header(row, '(?:Session-Expires|x)');
  const match = value?.match(/^([1-9]\d*)(?:\s*;|\s*$)/);
  const duration = match ? Number(match[1]) * 1000 : undefined;
  return duration != null && Number.isSafeInteger(duration) ? duration : undefined;
}

export function analyzeFaults(group: TimelineGroup, evidence: LegEvidence[]): FaultFinding[] {
  const findings: FaultFinding[] = [];
  const buckets = new Map<string, TimelineRow[]>();
  for (const row of group.rows) {
    const sip = row.log.sipMessage;
    if (!sip?.method) continue;
    const key = trafficKey(row.log.instanceId, sip.callId?.trim() ?? '');
    const rows = buckets.get(key);
    if (rows) rows.push(row);
    else buckets.set(key, [row]);
  }
  function add(kind: FaultKind, key: string, rows: TimelineRow[], title: Localized, observed: Localized, possibleCauses: Localized) {
    findings.push({ id: `${kind}:${key}:${rows[0].id}`, kind, endpointKey: key, title, evidence: observed, possibleCauses, rows });
  }

  for (const [key, rows] of buckets) {
    const successes = new Map<string, TimelineRow[]>();
    const challenges = new Map<string, TimelineRow[]>();
    const seen = new Set<string>();
    for (const row of rows) {
      const sip = sipOf(row);
      if (sip.method === 'INVITE' && accepted(sip) && sip.cseq != null) {
        const transaction = JSON.stringify([sip.direction, sip.cseq, sip.branch, sip.fromTag, sip.toTag, sip.responseCode]);
        const repeated = successes.get(transaction);
        if (repeated) repeated.push(row);
        else successes.set(transaction, [row]);
      }
      if (sip.method === 'INVITE' && sip.responseCode === 488) {
        const transaction = JSON.stringify([sip.method, sip.direction, sip.cseq, sip.branch, sip.fromTag, sip.toTag]);
        if (seen.has(transaction)) continue;
        seen.add(transaction);
        const offer = rows.find(candidate => !sipOf(candidate).responseCode && sameTransaction(sipOf(candidate), sip) && at(candidate) <= at(row));
        add('sdp-rejected', key, offer ? [offer, row] : [row],
          { ko: '488 · SDP 제안 거절', en: '488 · SDP offer rejected' },
          { ko: 'INVITE에 488 응답이 관측되었습니다.', en: 'An INVITE received a 488 response.' },
          { ko: '공통 코덱, RTP 프로필 또는 미디어 보안 조건이 맞지 않을 수 있습니다. 양쪽 SDP와 PBX 정책을 비교하세요. 488만으로 코덱 불일치를 확정할 수 없습니다.',
            en: 'Codec overlap, RTP profile or media security requirements may differ. Compare both SDPs and PBX policy; 488 alone does not prove a codec mismatch.' });
      }
      if (sip.method === 'REGISTER' && (sip.responseCode === 401 || sip.responseCode === 407) && sip.cseq != null) {
        const code = `${sip.direction}:${sip.responseCode}`;
        const attempts = challenges.get(code) ?? [];
        if (!attempts.some(candidate => sipOf(candidate).cseq === sip.cseq)) attempts.push(row);
        challenges.set(code, attempts);
      }
    }
    for (const repeated of successes.values()) {
      const first = repeated[0];
      const last = repeated.at(-1)!;
      const span = at(last) - at(first);
      const reply = sipOf(first);
      if (repeated.length < 2 || span < 500) continue;
      const ack = rows.some(row => {
        const sip = sipOf(row);
        return sip.method === 'ACK' && !sip.responseCode && sip.cseq === reply.cseq && sip.direction !== reply.direction &&
          tagsMatch(reply, sip) && at(row) >= at(first);
      });
      if (ack) continue;
      add('missing-ack', key, repeated,
        { ko: 'INVITE 2xx 반복 · ACK 미관측', en: 'Repeated INVITE 2xx · ACK not observed' },
        { ko: `${seconds(span)} 동안 같은 대화의 2xx가 ${repeated.length}회 관측됐지만 대응 ACK는 없습니다.`,
          en: `${repeated.length} INVITE 2xx observations over ${seconds(span)} in the same dialog, with no matching ACK in the loaded trace.` },
        { ko: 'ACK 라우팅, Contact·Record-Route, NAT 또는 패킷 손실을 확인하세요. 현재 캡처 구간에 ACK가 없을 수도 있어 실제 미전송으로 단정할 수 없습니다.',
          en: 'Check ACK routing, Contact/Record-Route, NAT or packet loss. An incomplete capture can also omit ACK; this does not prove it was never sent.' });
    }
    for (const attempts of challenges.values()) {
      const first = attempts[0];
      const last = attempts.at(-1)!;
      const span = at(last) - at(first);
      if (attempts.length < 2 || span < 500) continue;
      const challenge = sipOf(last);
      if (rows.some(row => sipOf(row).method === 'REGISTER' && accepted(sipOf(row)) && sipOf(row).direction === challenge.direction &&
        at(row) >= at(last) && (sipOf(row).cseq ?? -1) >= challenge.cseq!)) continue;
      add('registration-auth', key, attempts,
        { ko: 'REGISTER 인증 요구 반복', en: 'Repeated REGISTER authentication challenges' },
        { ko: `${seconds(span)} 동안 서로 다른 CSeq에 ${challenge.responseCode} 응답이 ${attempts.length}회 관측됐고 이후 등록 성공은 없습니다.`,
          en: `${attempts.length} distinct REGISTER attempts received ${challenge.responseCode} over ${seconds(span)}, with no later registration success observed.` },
        { ko: '인증 사용자명·비밀번호, realm, Digest 알고리즘 또는 프록시 정책을 확인하세요. 정상적인 첫 인증 요구나 같은 응답 재전송은 제외했지만 자격 증명 오류로 확정할 수 없습니다.',
          en: 'Check auth username/password, realm, Digest algorithm or proxy policy. Initial challenges and response retransmissions are excluded; this does not prove invalid credentials.' });
    }
  }

  const completed = new Map<string, { item: LegEvidence; answer: TimelineRow; bye: TimelineRow; duration: number }[]>();
  for (const item of evidence) {
    const { track, leg, key, packets } = item;
    const answer = answerRow(item);
    const media = track?.media;
    const audio = packets.findLast(({ row }) => sipOf(row).audioDirection)?.row;
    const direction = audio && sipOf(audio).audioDirection?.toLowerCase();
    const firstTx = media?.firstTxAt;
    const span = track && firstTx != null ? track.timestamp - firstTx : 0;
    if (track && answer && track.sent > 0 && track.received === 0 && track.rxEnabled && (track.rxActive || track.final) &&
      media?.monitored === true && media.rxEnabled !== false && media.txEnabled !== false && span >= 3000 &&
      direction !== 'inactive' && direction !== 'sendonly' && direction !== 'recvonly') {
      add('one-way-media', key, [answer],
        { ko: 'RTP TX 관측 · RX 없음', en: 'RTP TX observed · no RX' },
        { ko: `수신 감시가 켜진 상태에서 TX ${track.sent} · RX 0, 첫 송신부터 관측 시점까지 ${seconds(span)}입니다.`,
          en: `TX ${track.sent} · RX 0 with RX monitoring enabled; ${seconds(span)} from first transmission to the media observation.` },
        { ko: '상대 송신, SDP 주소·포트, 방화벽·NAT 또는 미디어 릴레이를 확인하세요. 이 단말의 RTP 관측이며 상대가 못 들었다거나 실제 음성이 없었다는 확정은 아닙니다.',
          en: 'Check peer transmission, SDP address/port, firewall/NAT or media relay. This is endpoint RTP evidence, not proof of what the peer heard or of missing audible speech.' });
    }
    if (!answer || !leg.bye || leg.durationMs == null || leg.durationMs < 0) continue;
    const duration = leg.durationMs;
    if (duration >= 30000 && duration <= 34000) {
      add('termination-32s', key, [answer, leg.bye],
        { ko: '응답 후 약 32초에 종료', en: 'Termination about 32 seconds after answer' },
        { ko: `최초 INVITE 2xx부터 BYE까지 ${seconds(duration)}입니다.`, en: `${seconds(duration)} elapsed from initial INVITE 2xx to BYE.` },
        { ko: 'ACK 미도착에 따른 SIP 타이머, NAT·라우팅 또는 설정된 통화 제한일 수 있습니다. 32초라는 시간만으로 원인을 확정할 수 없습니다. ACK와 종료 주체를 함께 확인하세요.',
          en: 'A SIP timer after missing ACK, NAT/routing or a configured call limit may be involved. Timing alone is not conclusive; inspect ACK and the BYE initiator.' });
    }
    let refreshed = answer;
    let interval = expiry(answer);
    const transactions = new Set<string>();
    const initial = sipOf(answer);
    for (const { row } of packets) {
      const sip = sipOf(row);
      if (at(row) <= at(answer) || at(row) > at(leg.bye) || !accepted(sip) || (sip.method !== 'INVITE' && sip.method !== 'UPDATE') ||
        !tagsMatch(initial, sip, initial.direction !== sip.direction)) continue;
      const transaction = JSON.stringify([sip.method, sip.cseq, sip.branch, sip.direction, sip.fromTag, sip.toTag]);
      if (transactions.has(transaction) || sip.method === 'INVITE' && sip.cseq === initial.cseq && sip.direction === initial.direction) continue;
      transactions.add(transaction);
      interval = expiry(row) ?? interval;
      if (interval != null) refreshed = row;
    }
    const sinceRefresh = at(leg.bye) - at(refreshed);
    if (interval != null && Math.abs(sinceRefresh - interval) <= Math.max(2000, interval * 0.05)) {
      add('session-timer', key, [refreshed, leg.bye],
        { ko: '세션 타이머 만료 시점과 종료가 유사', en: 'Termination near session-timer expiry' },
        { ko: `Session-Expires ${seconds(interval)}, 마지막 성공 응답부터 BYE까지 ${seconds(sinceRefresh)}입니다.`,
          en: `Session-Expires ${seconds(interval)}; ${seconds(sinceRefresh)} from the last successful session response to BYE.` },
        { ko: '세션 갱신 누락·거절 또는 refresher 역할 불일치일 수 있습니다. 재INVITE·UPDATE와 양쪽 타이머 설정을 확인하세요. 만료 시점의 일치는 원인 확정이 아닙니다.',
          en: 'A missing/rejected refresh or refresher-role mismatch may be involved. Inspect re-INVITE/UPDATE and both timer settings; matching expiry timing is not proof of the cause.' });
    }
    if (duration >= 60000) {
      const calls = completed.get(leg.instanceId) ?? [];
      calls.push({ item, answer, bye: leg.bye, duration });
      completed.set(leg.instanceId, calls);
    }
  }
  for (const calls of completed.values()) {
    if (calls.length < 3) continue;
    calls.sort((a, b) => a.duration - b.duration);
    let start = 0;
    for (let end = 0; end < calls.length; end++) {
      while (calls[end].duration - calls[start].duration > Math.max(2000, calls[start].duration * 0.05)) start++;
      if (end - start < 2) continue;
      const cluster = calls.slice(start, end + 1);
      add('periodic-termination', cluster[0].item.key, cluster.flatMap(call => [call.answer, call.bye]),
        { ko: '비슷한 통화 시간에 반복 종료', en: 'Repeated termination at similar call durations' },
        { ko: `${cluster.length}개 통화가 응답 후 ${seconds(cluster[0].duration)}–${seconds(cluster.at(-1)!.duration)}에 종료됐습니다.`,
          en: `${cluster.length} calls ended ${seconds(cluster[0].duration)}–${seconds(cluster.at(-1)!.duration)} after answer.` },
        { ko: '세션 타이머, PBX 통화 제한 또는 시나리오의 정상 종료일 수 있습니다. Session-Expires와 갱신 응답이 없으면 세션 타이머 장애로 확정할 수 없습니다.',
          en: 'A session timer, PBX call limit or intentional scenario release may explain this pattern. Without Session-Expires and refresh evidence, a session-timer fault is not established.' });
      break;
    }
  }
  return findings;
}
