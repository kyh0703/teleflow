import { accountKey, type ImportedAccount } from './account-rows';
import { parseAccountDn } from './coverage';

export const MAX_ACCOUNT_CSV_BYTES = 2 * 1024 * 1024;
const MAX_ACCOUNT_CSV_ROWS = 10_000;

export type AccountCsvLineReason = 'quote' | 'columns' | 'dn' | 'authId' | 'password' | 'duplicate';

export type AccountCsvProblem =
  | { kind: 'header' | 'empty' | 'tooMany' | 'tooLarge' | 'unreadable' }
  | { kind: 'lines'; lines: { line: number; reason: AccountCsvLineReason }[] };

export type AccountCsvResult =
  | { accounts: ImportedAccount[]; problem?: undefined }
  | { accounts?: undefined; problem: AccountCsvProblem };

type CsvRecord = { line: number; values: string[] | null };

const columns = ['dn', 'authid', 'password'];
const refusedAuthId = /["\\\p{Cc}]/u;
const controlCharacter = /\p{Cc}/u;

function readRecords(source: string): CsvRecord[] {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const records: CsvRecord[] = [];
  let line = 1;
  let index = 0;
  while (index < text.length) {
    const startLine = line;
    const values: string[] = [];
    let value = '';
    let state: 'start' | 'plain' | 'quoted' | 'closed' = 'start';
    let broken = false;
    for (; index < text.length; index++) {
      const char = text[index];
      if (state === 'quoted') {
        if (char !== '"') {
          if (char === '\n') line++;
          value += char;
        } else if (text[index + 1] === '"') {
          value += '"';
          index++;
        } else {
          state = 'closed';
        }
      } else if (char === '\n') {
        break;
      } else if (char === ',') {
        values.push(value);
        value = '';
        state = 'start';
      } else if (char === '"' && state === 'start') {
        state = 'quoted';
      } else if (char === '"' || state === 'closed') {
        broken = true;
      } else {
        value += char;
        state = 'plain';
      }
    }
    values.push(value);
    index++;
    line++;
    if (state === 'quoted' || broken) records.push({ line: startLine, values: null });
    else if (values.length > 1 || value.trim()) records.push({ line: startLine, values });
  }
  return records;
}

function readAccount(values: string[] | null, seen: Set<string>): ImportedAccount | AccountCsvLineReason {
  if (!values) return 'quote';
  if (values.length !== columns.length) return 'columns';
  const account = parseAccountDn(values[0]);
  if (!account) return 'dn';
  const dn = accountKey(account);
  if (seen.has(dn)) return 'duplicate';
  seen.add(dn);
  const authId = values[1].trim();
  if (refusedAuthId.test(authId) || (account.kind === 'range' && authId)) return 'authId';
  const password = values[2];
  if (!password || controlCharacter.test(password)) return 'password';
  return { dn, authId, password };
}

export function parseAccountCsv(text: string): AccountCsvResult {
  const [header, ...records] = readRecords(text);
  const named = header?.values?.map((name) => name.trim().toLowerCase());
  if (named?.length !== columns.length || named.some((name, position) => name !== columns[position])) {
    return { problem: { kind: 'header' } };
  }
  if (records.length === 0) return { problem: { kind: 'empty' } };
  if (records.length > MAX_ACCOUNT_CSV_ROWS) return { problem: { kind: 'tooMany' } };

  const accounts: ImportedAccount[] = [];
  const lines: { line: number; reason: AccountCsvLineReason }[] = [];
  const seen = new Set<string>();
  for (const { line, values } of records) {
    const account = readAccount(values, seen);
    if (typeof account === 'string') lines.push({ line, reason: account });
    else accounts.push(account);
  }
  return lines.length > 0 ? { problem: { kind: 'lines', lines } } : { accounts };
}
