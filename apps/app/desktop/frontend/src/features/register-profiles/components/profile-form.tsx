import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
  onSave,
}: {
  formId: string;
  detail: RegisterProfileDetail | undefined;
  disabled: boolean;
  onSave: (input: RegisterProfileInput) => void;
}) {
  const copy = useI18n().messages.registerProfiles.page;
  const [name, setName] = useState(detail?.name ?? '');
  const [rows, setRows] = useState(() => (detail ? accountRowsOf(detail) : [emptyAccountRow()]));
  const [limit, setLimit] = useState(ACCOUNT_ROWS_PER_PAGE);
  const [checked, setChecked] = useState(false);
  const [csvProblem, setCsvProblem] = useState<AccountCsvProblem>();
  const [focusId, setFocusId] = useState<string>();
  const id = useId();
  const nameId = `${id}-name`;

  useEffect(() => {
    if (focusId === undefined) return;
    document.getElementById(focusId)?.focus();
    setFocusId(undefined);
  }, [focusId]);

  const nameMissing = !name.trim();
  const nameFlagged = checked && nameMissing;
  const issues = useMemo(() => (checked ? accountRowIssues(rows) : noIssues), [checked, rows]);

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
    const first = firstRowIssue(rows, accountRowIssues(rows));
    if (nameMissing || first) {
      setChecked(true);
      if (first) reveal(first.position);
      setFocusId(nameMissing ? nameId : first && accountFieldId(first.row.id, accountIssueFields[first.issue]));
      return;
    }
    onSave({
      id: detail?.id ?? '',
      revision: detail?.revision ?? '',
      name: name.trim(),
      ...accountEntries(rows),
    });
  }

  return (
    <form id={formId} className="grid min-w-0 gap-4" noValidate onSubmit={submit}>
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={nameId}>{copy.name}</Label>
        <Input
          id={nameId}
          aria-invalid={nameFlagged}
          aria-describedby={nameFlagged ? `${nameId}-issue` : undefined}
          autoComplete="off"
          autoFocus
          value={name}
          disabled={disabled}
          onChange={(event) => setName(event.target.value)}
        />
        {nameFlagged && (
          <p id={`${nameId}-issue`} className="text-xs leading-4 text-destructive">
            {copy.nameRequired}
          </p>
        )}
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
            className="relative h-8 cursor-pointer rounded-md border bg-card px-3 focus-within:ring-2 focus-within:ring-ring hover:bg-secondary"
          >
            {copy.importCsv}
            <input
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
      </div>
    </form>
  );
}
