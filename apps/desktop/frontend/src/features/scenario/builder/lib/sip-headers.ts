import type { SipHeader } from '../types/scenario';
import { getResponseCodeLabel, isRejectCommand } from './command-number';
import type { SipHeaderCopy } from './sip-header-messages';
import { isSecretColumn } from './values-csv';

export const MAX_SIP_HEADERS = 32;
export const MAX_SIP_HEADER_BYTES = 4096;
const valueBuffer = new Uint8Array(1024);
const encoder = new TextEncoder();
const reservedNames: Record<string, true> = {
  via: true, from: true, to: true, 'call-id': true, cseq: true, contact: true, route: true,
  'record-route': true, 'max-forwards': true, 'content-length': true, 'content-type': true,
  'content-encoding': true, 'content-disposition': true, 'transfer-encoding': true, connection: true,
  host: true, 'authentication-info': true, 'proxy-authentication-info': true, supported: true,
  require: true, 'proxy-require': true, unsupported: true, allow: true, 'session-expires': true,
  'min-se': true, rseq: true, rack: true, 'refer-to': true, 'referred-by': true, 'refer-sub': true,
  replaces: true, join: true, event: true, 'subscription-state': true, expires: true,
  'min-expires': true, identity: true, 'identity-info': true,
};
const credentialName = /authorization|authenticate|password|passwd|secret|token|api[-_.]?key|cookie|credential|(^|[-_.])auth($|[-_.])/;
const credentialValue = /^(?:bearer|basic|digest) +|sips?:[^\s<>@]+:[^\s<>@]+@/i;
const credentialParam = /\b(?:nonce|opaque|(?:access[-_]?)?token|password|passwd|secret|api[-_]?key) *[:=]|\binline:/i;
const controls = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;

export interface SipHeaderTarget {
  direction: 'request' | 'response';
  message: string;
}

const invite: SipHeaderTarget = { direction: 'request', message: 'INVITE' };
const refer: SipHeaderTarget = { direction: 'request', message: 'REFER' };
const targets: Record<string, SipHeaderTarget> = {
  MakeCall: invite,
  AcceptRefer: invite,
  ReferCall: refer,
  BlindTransfer: refer,
  MuteTransfer: refer,
  Cancel: { direction: 'request', message: 'CANCEL' },
  Release: { direction: 'request', message: 'BYE' },
  Ringing: { direction: 'response', message: '180 Ringing / 183 Session Progress' },
  Answer: { direction: 'response', message: '200 OK' },
};

export function sipHeaderTarget(command: string, responseCode?: number): SipHeaderTarget | undefined {
  if (isRejectCommand(command)) return { direction: 'response', message: getResponseCodeLabel(responseCode) ?? '400–699' };
  return Object.hasOwn(targets, command) ? targets[command] : undefined;
}

export function isSipHeader(row: unknown): row is SipHeader {
  return typeof row === 'object' && row !== null &&
    'name' in row && typeof row.name === 'string' && 'value' in row && typeof row.value === 'string' &&
    (!('enabled' in row) || typeof row.enabled === 'boolean') &&
    Object.keys(row).every((key) => key === 'name' || key === 'value' || key === 'enabled');
}

export function trimHeaderField(input: string): string {
  let start = 0;
  let end = input.length;
  while (input[start] === ' ') start++;
  while (end > start && input[end - 1] === ' ') end--;
  return input.slice(start, end);
}

function nameIssue(name: string, enabled: boolean, copy: SipHeaderCopy): string | undefined {
  if (controls.test(name)) return copy.controls;
  if (!name) return enabled ? copy.missingName : undefined;
  if (name.length > 64 || !/^[A-Za-z0-9.!%*_+`'~-]+$/.test(name)) return copy.invalidName;
  const lower = name.toLowerCase();
  if (/^[a-z]$/.test(lower) || lower.startsWith('x-teleflow-') || Object.hasOwn(reservedNames, lower) || credentialName.test(lower)) {
    return copy.protectedName;
  }
}

function placeholderIssue(value: string, copy: SipHeaderCopy): string | undefined {
  for (const match of value.matchAll(/\{\{([^{}]*)\}\}|\{\{|\}\}/g)) {
    const column = match[1]?.trim().toLowerCase();
    if (!column || !/^[\p{L}\p{N} _.-]+$/u.test(column)) return copy.placeholder;
    if (isSecretColumn(column) || credentialName.test(column)) return copy.secretColumn;
  }
}

interface SipHeaderIssue {
  message: string;
  index?: number;
  field?: 'name' | 'value';
}

export function inspectSipHeaders(rows: readonly SipHeader[], copy: SipHeaderCopy): { bytes: number; issue?: SipHeaderIssue } {
  let bytes = 0;
  if (rows.length > MAX_SIP_HEADERS) return { bytes, issue: { message: copy.rowLimit } };
  for (const [index, row] of rows.entries()) {
    const enabled = row.enabled !== false;
    const name = trimHeaderField(row.name);
    const message = nameIssue(name, enabled, copy);
    if (message) return { bytes, issue: { index, field: 'name', message } };
    const value = trimHeaderField(row.value);
    const { read, written } = encoder.encodeInto(value, valueBuffer);
    let valueIssue: string | undefined;
    if (controls.test(row.value)) valueIssue = copy.controls;
    else if (enabled && !value) valueIssue = copy.missingValue;
    else if (read !== value.length) valueIssue = copy.tooLong;
    else if (credentialValue.test(value) || credentialParam.test(value)) valueIssue = copy.credential;
    else if (enabled && (value.includes('{{') || value.includes('}}'))) valueIssue = placeholderIssue(value, copy);
    if (valueIssue) return { bytes, issue: { index, field: 'value', message: valueIssue } };
    if (enabled) bytes += name.length + written + 4;
  }
  return bytes > MAX_SIP_HEADER_BYTES ? { bytes, issue: { message: copy.byteLimit } } : { bytes };
}

export function sipHeaderIssue(command: string, rows: unknown, copy: SipHeaderCopy): string | undefined {
  if (!sipHeaderTarget(command)) return copy.unsupported;
  if (!Array.isArray(rows) || !rows.every(isSipHeader)) return copy.malformed;
  const { issue } = inspectSipHeaders(rows, copy);
  if (issue) return issue.index === undefined ? issue.message : `${issue.index + 1}: ${issue.message}`;
}
