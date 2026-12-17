import type { ActionLog, InstanceExecutionState, SIPMessageDetail } from '@/features/execution/types/execution';
import { registrationEndpoint } from '@/features/execution/lib/sip-wire';

export interface RegistrationHealth {
  instanceId: string;
  label: string;
  status: 'registered' | 'failed' | 'expired' | 'pending' | 'removed';
  expiresAt?: number;
  certificateExpiresAt?: number;
}

export interface RegistrationObservation extends RegistrationHealth {
  endpoint?: string;
  dn: string;
  pbxId?: string;
  transport?: string;
  registrar: boolean;
  negotiatedExpires?: number;
  attempts: number;
  retransmissions: number;
  challenges: number;
  errors: number;
  retries: number;
  renewals: number;
  recoveries: number;
  recoveryMs?: number;
  contactChanges: number;
  duplicateContacts: number;
  contactCount: number;
  contacts: string[];
  retryAt?: number;
  renewing: boolean;
  challenge?: number;
  history: {
    at: number;
    kind: 'request' | 'challenge' | 'error' | 'registered' | 'removed';
    code?: number;
    expires?: number;
  }[];
}

type Contact = NonNullable<SIPMessageDetail['registrationContacts']>[number];
type State = {
  row: RegistrationObservation;
  transactions: Map<string, SIPMessageDetail>;
  responses: Set<string>;
  accepted: boolean;
  failedAt?: number;
  retry: boolean;
  lastContact?: string;
  acceptedExpiresAt?: number;
};

function seconds(value: number | undefined): number | undefined {
  return value != null && Number.isInteger(value) && value >= 0 && value <= 4294967295 ? value : undefined;
}

function contactSeconds(contact: Contact, message: SIPMessageDetail) {
  return contact.expiresInvalid
    ? undefined
    : (seconds(contact.expires) ??
        (message.registrationExpiresInvalid ? undefined : seconds(message.registrationExpires)));
}

function transactionKey(sip: SIPMessageDetail) {
  return sip.callId && sip.cseq != null ? `${sip.callId}\0${sip.cseq}\0${sip.branch ?? ''}` : undefined;
}

function newState(instanceId: string, label: string, dn: string): State {
  return {
    row: {
      instanceId,
      label,
      dn,
      status: 'pending',
      registrar: false,
      attempts: 0,
      retransmissions: 0,
      challenges: 0,
      errors: 0,
      retries: 0,
      renewals: 0,
      recoveries: 0,
      contactChanges: 0,
      duplicateContacts: 0,
      contactCount: 0,
      contacts: [],
      renewing: false,
      history: [],
    },
    transactions: new Map(),
    responses: new Set(),
    accepted: false,
    retry: false,
  };
}

function responseExpiry(message: SIPMessageDetail, request?: SIPMessageDetail) {
  const contacts = message.registrationContacts ?? [];
  const requested = request?.registrationContacts?.find((contact) => contact.uri !== '*');
  const selected = requested
    ? contacts.find((contact) => contact.uri === requested.uri)
    : contacts.length === 1
      ? contacts[0]
      : undefined;
  if (selected) return { contact: selected.uri, expires: contactSeconds(selected, message) };
  if (request?.registrationContacts?.some((contact) => contactSeconds(contact, request) === 0)) return { expires: 0 };
  if (contacts.length) return {};
  return { expires: message.registrationExpiresInvalid ? undefined : seconds(message.registrationExpires) };
}

export function registrationSnapshot(
  logs: readonly ActionLog[],
  instances: Readonly<Record<string, InstanceExecutionState>>,
  now: number,
): RegistrationObservation[] {
  const states = new Map<string, State>();
  for (const log of logs) {
    const sip = log.sipMessage;
    if (log.source !== 'sip' || sip?.method !== 'REGISTER' || !sip.messageType || !log.instanceId) continue;
    const dn = sip.to || sip.from || '';
    const endpoint = registrationEndpoint(sip);
    const key = `${log.instanceId}\0${dn}\0${endpoint}`;
    let state = states.get(key);
    if (!state) {
      state = newState(log.instanceId, log.instanceLabel || dn || log.instanceId, dn);
      state.row.endpoint = endpoint;
      states.set(key, state);
    }
    const { row } = state;
    if (log.instanceLabel) row.label = log.instanceLabel;
    row.pbxId = sip.pbxId ?? row.pbxId;
    row.transport = sip.transport ?? row.transport;
    const txKey = transactionKey(sip);
    if (sip.messageType === 'request') {
      row.registrar = sip.direction === 'received';
      if (txKey && state.transactions.has(txKey)) {
        row.retransmissions++;
        continue;
      }
      if (txKey) state.transactions.set(txKey, sip);
      row.attempts++;
      if (state.retry) row.retries++;
      state.retry = false;
      row.renewing = state.accepted;
      row.challenge = undefined;
      row.history.push({ at: log.timestamp, kind: 'request' });
      continue;
    }
    const code = sip.responseCode;
    if (code == null || code < 200) continue;
    const tx = txKey ? state.transactions.get(txKey) : undefined;
    if (tx && tx.direction === sip.direction) continue;
    const responseKey = txKey ? `${txKey}\0${code}` : undefined;
    if (responseKey && state.responses.has(responseKey)) continue;
    if (responseKey) state.responses.add(responseKey);
    row.registrar = sip.direction === 'sent';
    if (code === 401 || code === 407) {
      row.challenges++;
      row.challenge = code;
      state.retry = true;
      row.history.push({ at: log.timestamp, kind: 'challenge', code });
      continue;
    }
    row.challenge = undefined;
    row.renewing = false;
    if (code >= 300) {
      row.errors++;
      row.status = 'failed';
      state.failedAt ??= log.timestamp;
      state.retry = true;
      const retry = seconds(sip.registrationRetryAfter);
      row.retryAt = retry == null ? undefined : log.timestamp + retry * 1000;
      row.history.push({ at: log.timestamp, kind: 'error', code });
      continue;
    }
    const { expires, contact } = responseExpiry(sip, tx);
    row.contacts = (sip.registrationContacts ?? []).map((value) => value.uri).filter(Boolean);
    row.contactCount = row.contacts.length;
    row.duplicateContacts = row.contacts.length - new Set(row.contacts).size;
    row.retryAt = undefined;
    row.negotiatedExpires = expires;
    row.expiresAt = expires == null || expires === 0 ? undefined : log.timestamp + expires * 1000;
    row.status = expires === 0 ? 'removed' : 'registered';
    if (expires !== 0) {
      if (state.accepted) row.renewals++;
      const recoverySince =
        state.failedAt ??
        (state.acceptedExpiresAt != null && state.acceptedExpiresAt <= log.timestamp
          ? state.acceptedExpiresAt
          : undefined);
      if (recoverySince != null) {
        row.recoveries++;
        row.recoveryMs = log.timestamp - recoverySince;
      }
      if (contact && state.lastContact && contact !== state.lastContact) row.contactChanges++;
      if (contact) state.lastContact = contact;
      state.accepted = true;
      state.acceptedExpiresAt = row.expiresAt;
    } else {
      state.accepted = false;
      state.acceptedExpiresAt = undefined;
    }
    state.failedAt = undefined;
    state.retry = false;
    row.history.push({ at: log.timestamp, kind: expires === 0 ? 'removed' : 'registered', code, expires });
  }
  for (const instance of Object.values(instances)) {
    const matching = [...states.values()].filter((state) => state.row.instanceId === instance.instanceId);
    if (!matching.length) {
      const state = newState(instance.instanceId, instance.instanceId, '');
      states.set(instance.instanceId, state);
      matching.push(state);
    }
    if (instance.status === 'failed') {
      for (const { row } of matching) {
        const latest = row.history.at(-1)?.at ?? 0;
        if ((instance.completedAt ?? instance.startedAt ?? 0) >= latest) row.status = 'failed';
      }
    }
  }
  return [...states.values()].map(({ row }) => {
    if (row.status === 'registered' && row.expiresAt != null && now >= row.expiresAt) row.status = 'expired';
    return row;
  });
}
