import { parseAccountDn, type AccountDn } from './coverage';
import type { RegisterProfileDetail, RegisterProfileInput } from './types';

export type AccountRow = {
  id: number;
  dn: string;
  authId: string;
  password: string;
  stored?: string;
};

export type AccountRowIssue = 'dn' | 'duplicate' | 'overlap' | 'authId' | 'password';
export type ImportedAccount = Pick<AccountRow, 'dn' | 'authId' | 'password'>;

type DnRange = Extract<AccountDn, { kind: 'range' }>;

const refusedAuthId = /["\\\p{Cc}]/u;
const digitsOnly = /^\d+$/;
let lastRowId = 0;

export function accountKey(account: AccountDn): string {
  if (account.kind === 'default') return '*';
  return account.kind === 'range' ? `${account.startDn}~${account.endDn}` : account.dn;
}

export function emptyAccountRow(): AccountRow {
  return { id: ++lastRowId, dn: '', authId: '', password: '' };
}

function isBlank(row: AccountRow): boolean {
  return !row.password && !row.dn.trim() && !row.authId.trim();
}

function storedRow(dn: string, authId: string): AccountRow {
  return { id: ++lastRowId, dn, authId, password: '', stored: dn };
}

export function accountRowsOf(
  detail: Pick<RegisterProfileDetail, 'hasDefault' | 'defaultAuthId' | 'accounts' | 'ranges'>,
): AccountRow[] {
  const rows = detail.hasDefault ? [storedRow('*', detail.defaultAuthId)] : [];
  for (const { dn, authId } of detail.accounts) rows.push(storedRow(dn, authId));
  for (const { startDn, endDn } of detail.ranges) rows.push(storedRow(`${startDn}~${endDn}`, ''));
  return rows;
}

export function keepsStoredPassword(row: AccountRow, account: AccountDn | null = parseAccountDn(row.dn)): boolean {
  return row.stored !== undefined && account !== null && accountKey(account) === row.stored;
}

export function accountRowIssues(rows: readonly AccountRow[]): Map<number, AccountRowIssue> {
  const issues = new Map<number, AccountRowIssue>();
  const seen = new Set<string>();
  const ranges: DnRange[] = [];
  const accepted: { row: AccountRow; account: AccountDn }[] = [];
  for (const row of rows) {
    if (isBlank(row)) continue;
    const account = parseAccountDn(row.dn);
    if (!account) {
      issues.set(row.id, 'dn');
      continue;
    }
    const key = accountKey(account);
    if (seen.has(key)) {
      issues.set(row.id, 'duplicate');
      continue;
    }
    seen.add(key);
    if (account.kind === 'range') {
      const { startDn, endDn } = account;
      const taken = ranges.some(
        (other) => other.startDn.length === startDn.length && other.startDn <= endDn && startDn <= other.endDn,
      );
      if (taken) {
        issues.set(row.id, 'overlap');
        continue;
      }
      ranges.push(account);
    }
    accepted.push({ row, account });
  }
  for (const { row, account } of accepted) {
    if (account.kind === 'range') {
      if (!row.password && !keepsStoredPassword(row, account)) issues.set(row.id, 'password');
      continue;
    }
    const dn = account.kind === 'account' ? account.dn : '';
    const covered =
      digitsOnly.test(dn) &&
      ranges.some(({ startDn, endDn }) => dn.length === startDn.length && dn >= startDn && dn <= endDn);
    if (covered) issues.set(row.id, 'overlap');
    else if (refusedAuthId.test(row.authId)) issues.set(row.id, 'authId');
    else if (!row.password && !keepsStoredPassword(row, account)) issues.set(row.id, 'password');
  }
  return issues;
}

export function accountEntries(rows: readonly AccountRow[]): Pick<RegisterProfileInput, 'default' | 'accounts' | 'ranges'> {
  const entries: Pick<RegisterProfileInput, 'default' | 'accounts' | 'ranges'> = { default: null, accounts: [], ranges: [] };
  for (const row of rows) {
    const account = isBlank(row) ? null : parseAccountDn(row.dn);
    if (!account) continue;
    const { password } = row;
    if (account.kind === 'range') entries.ranges.push({ startDn: account.startDn, endDn: account.endDn, password });
    else if (account.kind === 'account') entries.accounts.push({ dn: account.dn, authId: row.authId.trim(), password });
    else entries.default = { authId: row.authId.trim(), password };
  }
  return entries;
}

export function mergeAccountRows(rows: readonly AccountRow[], imported: readonly ImportedAccount[]): AccountRow[] {
  const merged = rows.filter((row) => !isBlank(row));
  const positions = new Map<string, number>();
  merged.forEach((row, position) => {
    const account = parseAccountDn(row.dn);
    if (account) positions.set(accountKey(account), position);
  });
  for (const account of imported) {
    const position = positions.get(account.dn);
    if (position === undefined) {
      positions.set(account.dn, merged.length);
      merged.push({ id: ++lastRowId, ...account });
    } else {
      merged[position] = { ...merged[position], ...account };
    }
  }
  return merged;
}
