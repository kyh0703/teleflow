import { redactSip } from './redact-sip';
import type { SIPMessageDetail } from '../types/execution';

export function registrationEndpoint(sip?: SIPMessageDetail) {
  if (!sip || sip.method !== 'REGISTER') return '';
  const request = sip.messageType === 'request' || (!sip.messageType && !sip.responseCode);
  if (request !== (sip.direction === 'sent')) return '';
  return socketLabel(request ? sip.destinationAddr : sip.sourceAddr);
}

interface WireFields {
  sourceAddr?: unknown;
  destinationAddr?: unknown;
  transport?: unknown;
  contactAddr?: unknown;
  viaAddr?: unknown;
  viaReceived?: unknown;
  viaRport?: unknown;
  sdpAudioAddr?: unknown;
  reasonProtocol?: unknown;
  reasonCause?: unknown;
  reasonText?: unknown;
}

export function socketLabel(value: unknown): string {
  return typeof value === 'string' && value ? redactSip(value) : '';
}

export function wirePath(sip: WireFields) {
  const from = socketLabel(sip.sourceAddr);
  const to = socketLabel(sip.destinationAddr);
  return from || to ? `${from || '—'} → ${to || '—'}` : '';
}

export function headerEvidence(sip?: WireFields) {
  if (!sip) return '';
  const via = [
    socketLabel(sip.viaAddr),
    sip.viaReceived && `received=${socketLabel(sip.viaReceived)}`,
    sip.viaRport === 'requested' ? 'rport' : sip.viaRport && `rport=${socketLabel(sip.viaRport)}`,
  ].filter(Boolean).join(';');
  const reason = [socketLabel(sip.reasonProtocol), typeof sip.reasonCause === 'number' && `cause=${sip.reasonCause}`, socketLabel(sip.reasonText)].filter(Boolean).join(' · ');
  return [
    sip.contactAddr && `Contact: ${socketLabel(sip.contactAddr)}`,
    via && `Via: ${via}`,
    sip.sdpAudioAddr && `SDP audio: ${socketLabel(sip.sdpAudioAddr)}`,
    reason && `Reason: ${reason}`,
  ].filter(Boolean).join('\n');
}

export function wireHint(sip?: WireFields) {
  return [wireSummary(sip), headerEvidence(sip)].filter(Boolean).join('\n');
}

export function wireSummary(sip?: WireFields) {
  if (!sip) return '';
  return `${socketLabel(sip.transport)} ${wirePath(sip)}`.trim();
}
