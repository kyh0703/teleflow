import { useCallback, useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { isValidRegisterInterval } from '@/features/settings/pbx-settings-schema';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { MAX_ACCOUNT_CSV_BYTES, parseAccountCsv, type AccountCsvProblem, type AccountCsvResult } from '../account-csv';
import {
  accountEntries,
  accountRowIssues,
  accountRowsOf,
  emptyAccountRow,
  mergeAccountRows,
  type AccountRow,
  type AccountRowIssue,
} from '../account-rows';
import type { RegisterProfileDetail, RegisterProfileInput } from '../types';
import { ACCOUNT_ROWS_PER_PAGE, AccountTable, accountFieldId, accountIssueFields, type AccountField } from './account-table';

const MAX_CSV_LINES_SHOWN = 5;
const noIssues: ReadonlyMap<number, AccountRowIssue> = new Map();

function sameRows(rows: readonly AccountRow[], saved: readonly AccountRow[]): boolean {
  return (
    rows.length === saved.length &&
    rows.every((row, index) => {
      const other = saved[index];
      return (
        row === other ||
        (row.id === other.id && row.dn === other.dn && row.authId === other.authId && row.password === other.password)
      );
    })
  );
}

function firstRowIssue(rows: readonly AccountRow[], issues: ReadonlyMap<number, AccountRowIssue>) {
  if (issues.size === 0) return;
  for (let position = 0; position < rows.length; position++) {
    const row = rows[position];
    const issue = issues.get(row.id);
    if (issue) return { position, row, issue };
  }
}

export function ProfileForm({
  formId,
  detail,
  disabled,
  quickTest,
  onSave,
}: {
  formId: string;
  detail: RegisterProfileDetail | undefined;
  disabled: boolean;
  quickTest: ReactNode;
  onSave: (input: RegisterProfileInput) => void;
}) {
  const copy = useI18n().messages.registerProfiles.page;
  const [saved] = useState(() => ({
    name: detail?.name ?? '',
    expires: detail?.interval ? String(detail.interval) : '',
    rows: detail ? accountRowsOf(detail) : [emptyAccountRow()],
  }));
  const [name, setName] = useState(saved.name);
  const [expires, setExpires] = useState(saved.expires);
  const [rows, setRows] = useState(saved.rows);
  const [limit, setLimit] = useState(ACCOUNT_ROWS_PER_PAGE);
  const [checked, setChecked] = useState(false);
  const [csvProblem, setCsvProblem] = useState<AccountCsvProblem>();
  const [focusId, setFocusId] = useState<string>();
  const id = useId();
  const nameId = `${id}-name`;
  const expiresId = `${id}-expires`;

  useEffect(() => {
    if (focusId === undefined) return;
    document.getElementById(focusId)?.focus();
    setFocusId(undefined);
  }, [focusId]);

  const seconds = expires.trim();
  const nameMissing = !name.trim();
  const expiresInvalid = seconds !== '' && !isValidRegisterInterval(seconds);
  const issues = useMemo(() => (checked ? accountRowIssues(rows) : noIssues), [checked, rows]);
  const flagged = useMemo(() => firstRowIssue(rows, issues), [rows, issues]);
  const dirty = name !== saved.name || expires !== saved.expires || (rows !== saved.rows && !sameRows(rows, saved.rows));

  const changeRow = useCallback((rowId: number, patch: Partial<Pick<AccountRow, AccountField>>) => {
    setRows((current) => current.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  }, []);
  const removeRow = useCallback((rowId: number) => {
    setRows((current) => current.filter((row) => row.id !== rowId));
  }, []);

  function reveal(position: number) {
    if (position >= limit) setLimit(Math.ceil((position + 1) / ACCOUNT_ROWS_PER_PAGE) * ACCOUNT_ROWS_PER_PAGE);
  }

  function addRow() {
    const row = emptyAccountRow();
    setRows((current) => [...current, row]);
    reveal(rows.length);
    setFocusId(accountFieldId(row.id, 'dn'));
  }

  async function importCsv(file: File) {
    const result: AccountCsvResult =
      file.size > MAX_ACCOUNT_CSV_BYTES
        ? { problem: { kind: 'tooLarge' } }
        : await file.text().then(parseAccountCsv, (): AccountCsvResult => ({ problem: { kind: 'unreadable' } }));
    setCsvProblem(result.problem);
    if (result.problem) return;
    const { accounts } = result;
    setRows((current) => mergeAccountRows(current, accounts));
    toast.success(formatMessage(copy.csvImported, { count: accounts.length }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const first = checked ? flagged : firstRowIssue(rows, accountRowIssues(rows));
    if (nameMissing || expiresInvalid || first) {
      setChecked(true);
      if (first) reveal(first.position);
      setFocusId(
        nameMissing
          ? nameId
          : expiresInvalid
            ? expiresId
            : first && accountFieldId(first.row.id, accountIssueFields[first.issue]),
      );
      return;
    }
    onSave({
      id: detail?.id ?? '',
      revision: detail?.revision ?? '',
      name: name.trim(),
      interval: seconds === '' ? 0 : Number(seconds),
      ...accountEntries(rows),
    });
  }

  return (
    <>
      <form id={formId} className="grid min-w-0 gap-4" noValidate onSubmit={submit}>
        {checked && (nameMissing || expiresInvalid || flagged) && (
          <div role="alert" className="grid gap-1 text-sm text-destructive">
            {nameMissing && <p>{copy.nameRequired}</p>}
            {expiresInvalid && <p>{copy.intervalInvalid}</p>}
            {flagged && (
              <p>{formatMessage(copy.rowIssue, { row: flagged.position + 1, issue: copy.rowIssues[flagged.issue] })}</p>
            )}
          </div>
        )}
        <div className="grid min-w-0 gap-3 @min-[32rem]/profile:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="grid content-start gap-1.5">
            <Label htmlFor={nameId}>{copy.name}</Label>
            <Input
              id={nameId}
              aria-invalid={checked && nameMissing}
              autoComplete="off"
              value={name}
              disabled={disabled}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor={expiresId}>{copy.interval}</Label>
            <Input
              id={expiresId}
              className="tabular-nums"
              aria-invalid={checked && expiresInvalid}
              aria-describedby={`${id}-expires-hint`}
              autoComplete="off"
              inputMode="numeric"
              value={expires}
              disabled={disabled}
              onChange={(event) => setExpires(event.target.value)}
            />
            <p id={`${id}-expires-hint`} className="text-xs text-muted-foreground">
              {copy.intervalHint}
            </p>
          </div>
        </div>
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="operator-section-title mr-auto">{copy.accounts}</h3>
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={addRow}>
              <Plus aria-hidden="true" />
              {copy.addAccount}
            </Button>
            <Label
              htmlFor={`${id}-csv`}
              className="h-8 cursor-pointer rounded-md border bg-card px-3 focus-within:ring-2 focus-within:ring-ring hover:bg-secondary"
            >
              {copy.importCsv}
              <Input
                id={`${id}-csv`}
                className="sr-only"
                type="file"
                accept=".csv,text/csv"
                disabled={disabled}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void importCsv(file);
                }}
              />
            </Label>
          </div>
          {csvProblem && (
            <div role="alert" className="grid gap-1 text-sm text-destructive">
              <p>
                {copy.csvRejected}
                {csvProblem.kind !== 'lines' && ` ${copy.csvProblems[csvProblem.kind]}`}
              </p>
              {csvProblem.kind === 'lines' && (
                <>
                  <ul className="list-disc pl-5">
                    {csvProblem.lines.slice(0, MAX_CSV_LINES_SHOWN).map(({ line, reason }) => (
                      <li key={line}>{formatMessage(copy.csvLine, { line, reason: copy.csvReasons[reason] })}</li>
                    ))}
                  </ul>
                  {csvProblem.lines.length > MAX_CSV_LINES_SHOWN && (
                    <p>{formatMessage(copy.csvMore, { count: csvProblem.lines.length - MAX_CSV_LINES_SHOWN })}</p>
                  )}
                </>
              )}
            </div>
          )}
          <AccountTable
            rows={rows}
            issues={issues}
            limit={limit}
            disabled={disabled}
            onChange={changeRow}
            onRemove={removeRow}
            onShowMore={() => setLimit(limit + ACCOUNT_ROWS_PER_PAGE)}
          />
          <div className="grid gap-0.5 text-xs leading-5 text-muted-foreground">
            <p>{copy.dnHint}</p>
            <p>{copy.authIdHint}</p>
            {detail && <p>{copy.passwordKeep}</p>}
          </div>
        </div>
      </form>
      <section className="grid min-w-0 gap-3 border-t pt-4" aria-labelledby={`${id}-quick-test`}>
        <h3 id={`${id}-quick-test`} className="operator-section-title">
          {copy.quickTest}
        </h3>
        {quickTest && !dirty ? quickTest : <p className="text-sm text-muted-foreground">{copy.quickTestNeedsSave}</p>}
      </section>
    </>
  );
}
