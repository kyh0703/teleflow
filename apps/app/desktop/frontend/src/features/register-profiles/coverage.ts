import type { RegisterProfileDetail } from './types';

type ProfileAccounts = Pick<RegisterProfileDetail, 'hasDefault' | 'accounts' | 'ranges'>;
type DnRange = { startDn: string; endDn: string };
type Run = { width: number; low: bigint; high: bigint };

export type AccountDn = { kind: 'default' } | { kind: 'account'; dn: string } | ({ kind: 'range' } & DnRange);

const MAX_RANGE_SIZE = 10_000n;
const MAX_UNMATCHED = 20;
const digitsOnly = /^\d+$/;
const controlCharacter = /\p{Cc}/u;
const rangeText = /^(\d+)[~-](\d+)$/;

function formatDn(value: bigint, width: number): string {
  return value.toString().padStart(width, '0');
}

function rangeSize(startDn: string, endDn: string): number {
  if (startDn.length !== endDn.length || !digitsOnly.test(startDn) || !digitsOnly.test(endDn)) return 0;
  const size = BigInt(endDn) - BigInt(startDn) + 1n;
  return size > 0n && size <= MAX_RANGE_SIZE ? Number(size) : 0;
}

function accountMatcher({ hasDefault, accounts, ranges }: ProfileAccounts): (dn: string) => boolean {
  if (hasDefault) return (dn) => dn !== '';
  const exact = new Set<string>();
  for (const account of accounts) exact.add(account.dn);
  return (dn) =>
    exact.has(dn) ||
    (digitsOnly.test(dn) &&
      ranges.some(
        ({ startDn, endDn }) =>
          dn.length === startDn.length && dn.length === endDn.length && dn >= startDn && dn <= endDn,
      ));
}

export function parseAccountDn(text: string): AccountDn | null {
  const value = text.trim();
  if (!value || controlCharacter.test(value)) return null;
  if (value === '*') return { kind: 'default' };
  const range = rangeText.exec(value);
  if (!range) return { kind: 'account', dn: value };
  return rangeSize(range[1], range[2]) ? { kind: 'range', startDn: range[1], endDn: range[2] } : null;
}

export function coverRange(
  detail: ProfileAccounts,
  startDn: string,
  endDn: string,
): { total: number; matched: number; unmatched: string[] } {
  const total = rangeSize(startDn, endDn);
  if (!total || detail.hasDefault) return { total, matched: total, unmatched: [] };
  const matches = accountMatcher(detail);
  const unmatched: string[] = [];
  const first = BigInt(startDn);
  let matched = 0;
  for (let offset = 0; offset < total; offset++) {
    const dn = formatDn(first + BigInt(offset), startDn.length);
    if (matches(dn)) matched++;
    else if (unmatched.length < MAX_UNMATCHED) unmatched.push(dn);
  }
  return { total, matched, unmatched };
}

export function coverDns(detail: ProfileAccounts, dns: readonly string[]): { matched: number; unmatched: string[] } {
  const matches = accountMatcher(detail);
  const unmatched = dns.filter((dn) => !matches(dn));
  return { matched: dns.length - unmatched.length, unmatched };
}

export function dnBlocks(detail: ProfileAccounts): ({ count: number } & DnRange)[] {
  const spans: Run[] = [];
  for (const { startDn, endDn } of detail.ranges) {
    if (rangeSize(startDn, endDn)) spans.push({ width: startDn.length, low: BigInt(startDn), high: BigInt(endDn) });
  }
  for (const { dn } of detail.accounts) {
    if (!digitsOnly.test(dn)) continue;
    const value = BigInt(dn);
    spans.push({ width: dn.length, low: value, high: value });
  }
  spans.sort((left, right) => (left.low < right.low ? -1 : left.low > right.low ? 1 : left.width - right.width));

  const runs: Run[] = [];
  const lastByWidth = new Map<number, Run>();
  for (const span of spans) {
    const run = lastByWidth.get(span.width);
    if (run && span.low <= run.high + 1n) {
      if (span.high > run.high) run.high = span.high;
      continue;
    }
    lastByWidth.set(span.width, span);
    runs.push(span);
  }
  return runs.map(({ width, low, high }) => ({
    startDn: formatDn(low, width),
    endDn: formatDn(high, width),
    count: Number(high - low) + 1,
  }));
}
