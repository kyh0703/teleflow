import { parseAccountDn, type AccountDn } from './coverage';
import type { RegisterProfileDetail, RegisterProfileInput } from './types';

export type AccountRow = {
  id: number;
  dn: string;
  authId: string;
  password: string;
  stored?: string;
  hasPassword?: boolean;
};

export type AccountRowIssue = 'dn' | 'duplicate' | 'overlap' | 'authId';
export type ImportedAccount = Pick<AccountRow, 'dn' | 'authId' | 'password'>;

type AccountEntries = Pick<RegisterProfileInput, 'default' | 'accounts' | 'ranges'>;
type DnRange = Extract<AccountDn, { kind: 'range' }>;

const EVERY_DN = '*';
const refusedAuthId = /["\\\p{Cc}]/u;
const digitsOnly = /^\d+$/;
let lastRowId = 0;

export function accountKey(account: AccountDn): string {
  if (account.kind === 'default') return EVERY_DN;
  return account.kind === 'range' ? `${account.startDn}~${account.endDn}` : account.dn;
}

export function accountOf({ dn }: Pick<AccountRow, 'dn'>): AccountDn | null {
  return dn.trim() ? parseAccountDn(dn) : { kind: 'default' };
}

export function emptyAccountRow(): AccountRow {
  return { id: ++lastRowId, dn: '', authId: '', password: '' };
}

function dnText(key: string): string {
  return key === EVERY_DN ? '' : key;
}

function isBlank(row: AccountRow): boolean {
  return !row.password && !row.dn.trim() && !row.authId.trim() && row.stored !== EVERY_DN;
}

function enteredRows(rows: readonly AccountRow[]): readonly AccountRow[] {
  const entered = rows.filter((row) => !isBlank(row));
  return entered.length > 0 ? entered : rows.slice(0, 1);
}

function storedRow(key: string, authId: string, hasPassword: boolean): AccountRow {
  return { id: ++lastRowId, dn: dnText(key), authId, password: '', stored: key, hasPassword };
}

export function accountRowsOf(
  detail: Pick<RegisterProfileDetail, 'hasDefault' | 'defaultAuthId' | 'defaultHasPassword' | 'accounts' | 'ranges'>,
): AccountRow[] {
  const rows = detail.hasDefault ? [storedRow(EVERY_DN, detail.defaultAuthId, detail.defaultHasPassword)] : [];
  for (const { dn, authId, hasPassword } of detail.accounts) rows.push(storedRow(dn, authId, hasPassword));
  for (const { startDn, endDn, hasPassword } of detail.ranges) rows.push(storedRow(`${startDn}~${endDn}`, '', hasPassword));
  return rows;
}

export function keepsStoredPassword(row: AccountRow, account: AccountDn | null = accountOf(row)): boolean {
  return row.stored !== undefined && account !== null && accountKey(account) === row.stored;
}

export function accountRowIssues(rows: readonly AccountRow[]): Map<number, AccountRowIssue> {
  const issues = new Map<number, AccountRowIssue>();
  const seen = new Set<string>();
  const ranges: DnRange[] = [];
  const singles: { row: AccountRow; dn: string }[] = [];
  for (const row of enteredRows(rows)) {
    const account = accountOf(row);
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
    if (account.kind !== 'range') {
      singles.push({ row, dn: key });
      continue;
    }
    const { startDn, endDn } = account;
    const taken = ranges.some(
      (other) => other.startDn.length === startDn.length && other.startDn <= endDn && startDn <= other.endDn,
    );
    if (taken) issues.set(row.id, 'overlap');
    else ranges.push(account);
  }
  for (const { row, dn } of singles) {
    const covered =
      digitsOnly.test(dn) &&
      ranges.some(({ startDn, endDn }) => dn.length === startDn.length && dn >= startDn && dn <= endDn);
    if (covered) issues.set(row.id, 'overlap');
    else if (refusedAuthId.test(row.authId)) issues.set(row.id, 'authId');
  }
  return issues;
}

export function accountEntries(rows: readonly AccountRow[]): AccountEntries {
  const entries: AccountEntries = { default: null, accounts: [], ranges: [] };
  for (const row of enteredRows(rows)) {
    const account = accountOf(row);
    if (!account) continue;
    const { password } = row;
    const secret = !password && keepsStoredPassword(row, account) ? { password, keepPassword: true } : { password };
    const authId = row.authId.trim();
    if (account.kind === 'range') entries.ranges.push({ startDn: account.startDn, endDn: account.endDn, ...secret });
    else if (account.kind === 'account') entries.accounts.push({ dn: account.dn, authId, ...secret });
    else entries.default = { authId, ...secret };
  }
  return entries;
}

export function mergeAccountRows(rows: readonly AccountRow[], imported: readonly ImportedAccount[]): AccountRow[] {
  const merged = rows.filter((row) => !isBlank(row));
  const positions = new Map<string, number>();
  merged.forEach((row, position) => {
    const account = accountOf(row);
    if (account) positions.set(accountKey(account), position);
  });
  for (const { dn: key, authId, password } of imported) {
    const account = { dn: dnText(key), authId, password };
    const position = positions.get(key);
    if (position === undefined) {
      positions.set(key, merged.length);
      merged.push({ id: ++lastRowId, ...account });
    } else {
      merged[position] = { ...merged[position], ...account };
    }
  }
  return merged;
}
