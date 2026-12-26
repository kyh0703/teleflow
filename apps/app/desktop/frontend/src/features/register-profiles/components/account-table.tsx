import { memo } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { accountOf, keepsStoredPassword, type AccountRow, type AccountRowIssue } from '../account-rows';

export type AccountField = 'dn' | 'authId' | 'password';

export const ACCOUNT_ROWS_PER_PAGE = 200;

export const accountIssueFields: Record<AccountRowIssue, AccountField> = {
  dn: 'dn',
  duplicate: 'dn',
  overlap: 'dn',
  authId: 'authId',
};

export function accountFieldId(rowId: number, field: AccountField): string {
  return `register-account-${rowId}-${field}`;
}

type RowProps = {
  row: AccountRow;
  position: number;
  issue: AccountRowIssue | undefined;
  disabled: boolean;
  onChange: (id: number, patch: Partial<Pick<AccountRow, AccountField>>) => void;
  onRemove: (id: number) => void;
};

const AccountFields = memo(function AccountFields({ row, position, issue, disabled, onChange, onRemove }: RowProps) {
  const copy = useI18n().messages.registerProfiles.page;
  const account = accountOf(row);
  const range = account?.kind === 'range';
  const passwordSaved = row.hasPassword && keepsStoredPassword(row, account);
  const flagged = issue && accountIssueFields[issue];
  const explanation = issue && copy.rowIssues[issue];
  const issueId = `register-account-${row.id}-issue`;
  const explain = (field: AccountField) =>
    flagged === field && (
      <p id={issueId} className="mt-1 text-xs leading-4 text-destructive">
        {explanation}
      </p>
    );
  const control = (field: AccountField, label: string) => ({
    id: accountFieldId(row.id, field),
    'aria-label': formatMessage(copy.rowField, { field: label, row: position }),
    'aria-invalid': flagged === field,
    'aria-describedby': flagged === field ? issueId : undefined,
  });

  return (
    <TableRow className="align-top hover:bg-transparent">
      <TableCell className="p-1.5">
        <Input
          className="h-8 px-2 font-mono text-sm"
          {...control('dn', copy.dn)}
          autoCapitalize="none"
          autoComplete="off"
          placeholder={copy.dnPlaceholder}
          spellCheck={false}
          value={row.dn}
          disabled={disabled}
          onChange={(event) => onChange(row.id, { dn: event.target.value })}
        />
        {explain('dn')}
      </TableCell>
      <TableCell className="p-1.5">
        <Input
          className="h-8 px-2 text-sm"
          {...control('authId', copy.authId)}
          autoCapitalize="none"
          autoComplete="off"
          placeholder={copy.authIdPlaceholder}
          spellCheck={false}
          value={range ? '' : row.authId}
          disabled={disabled || range}
          onChange={(event) => onChange(row.id, { authId: event.target.value })}
        />
        {explain('authId')}
      </TableCell>
      <TableCell className="p-1.5">
        <Input
          className="h-8 px-2 text-sm"
          {...control('password', copy.password)}
          type="password"
          autoComplete="new-password"
          placeholder={passwordSaved ? copy.passwordSaved : copy.passwordPlaceholder}
          value={row.password}
          disabled={disabled}
          onChange={(event) => onChange(row.id, { password: event.target.value })}
        />
      </TableCell>
      <TableCell className="w-10 p-1.5">
        <Button
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={formatMessage(copy.removeAccount, { row: position })}
          disabled={disabled}
          onClick={() => onRemove(row.id)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </TableCell>
    </TableRow>
  );
});

export function AccountTable({
  rows,
  issues,
  limit,
  disabled,
  onChange,
  onRemove,
  onShowMore,
}: Pick<RowProps, 'disabled' | 'onChange' | 'onRemove'> & {
  rows: readonly AccountRow[];
  issues: ReadonlyMap<number, AccountRowIssue>;
  limit: number;
  onShowMore: () => void;
}) {
  const copy = useI18n().messages.registerProfiles.page;
  const hidden = rows.length - limit;

  return (
    <div className="grid min-w-0 gap-2">
      <Table className="min-w-[30rem]" aria-label={copy.accounts}>
        <TableHeader>
          <TableRow className="bg-muted/35 text-xs hover:bg-muted/35">
            <TableHead className="h-8" scope="col">{copy.dn}</TableHead>
            <TableHead className="h-8" scope="col">{copy.authId}</TableHead>
            <TableHead className="h-8" scope="col">{copy.password}</TableHead>
            <TableHead className="h-8 w-10" scope="col">
              <span className="sr-only">{copy.delete}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, limit).map((row, index) => (
            <AccountFields
              key={row.id}
              row={row}
              position={index + 1}
              issue={issues.get(row.id)}
              disabled={disabled}
              onChange={onChange}
              onRemove={onRemove}
            />
          ))}
        </TableBody>
      </Table>
      {hidden > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>{formatMessage(copy.shownRows, { shown: limit, total: rows.length })}</span>
          <Button type="button" variant="outline" size="sm" onClick={onShowMore}>
            {formatMessage(copy.showMore, { count: Math.min(ACCOUNT_ROWS_PER_PAGE, hidden) })}
          </Button>
        </div>
      )}
    </div>
  );
}
