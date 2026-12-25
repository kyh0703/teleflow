import { describe, expect, it } from 'vitest';
import {
  accountEntries,
  accountRowIssues,
  accountRowsOf,
  emptyAccountRow,
  keepsStoredPassword,
  mergeAccountRows,
  type AccountRow,
} from './account-rows';

function row(dn: string, authId = '', password = '', stored?: string): AccountRow {
  return { ...emptyAccountRow(), dn, authId, password, ...(stored !== undefined && { stored }) };
}

function fields(rows: readonly AccountRow[]) {
  return rows.map(({ id: _id, ...rest }) => rest);
}

function issuesOf(rows: readonly AccountRow[]) {
  const issues = accountRowIssues(rows);
  return rows.map(({ id }) => issues.get(id) ?? null);
}

describe('accountRowsOf', () => {
  it('lists the default account, single DNs and ranges as rows that keep their saved passwords', () => {
    const rows = accountRowsOf({
      hasDefault: true,
      defaultAuthId: 'trunk',
      accounts: [{ dn: '0200', authId: 'alice' }, { dn: '0201', authId: '' }],
      ranges: [{ startDn: '1000', endDn: '1099' }],
    });

    expect(fields(rows)).toEqual([
      { dn: '*', authId: 'trunk', password: '', stored: '*' },
      { dn: '0200', authId: 'alice', password: '', stored: '0200' },
      { dn: '0201', authId: '', password: '', stored: '0201' },
      { dn: '1000~1099', authId: '', password: '', stored: '1000~1099' },
    ]);
    expect(new Set(rows.map(({ id }) => id)).size).toBe(4);
    expect(rows.every((item) => keepsStoredPassword(item))).toBe(true);
  });

  it('has no default row for a profile without a default account', () => {
    const rows = accountRowsOf({ hasDefault: false, defaultAuthId: '', accounts: [{ dn: '0200', authId: '' }], ranges: [] });
    expect(fields(rows)).toEqual([{ dn: '0200', authId: '', password: '', stored: '0200' }]);
  });
});

describe('keepsStoredPassword', () => {
  it('keeps the saved password only while the row still names the DN it was loaded with', () => {
    expect(keepsStoredPassword(row('0200', 'alice', '', '0200'))).toBe(true);
    expect(keepsStoredPassword(row(' 0200 ', 'bob', '', '0200'))).toBe(true);
    expect(keepsStoredPassword(row('1000-1099', '', '', '1000~1099'))).toBe(true);
    expect(keepsStoredPassword(row('0201', 'alice', '', '0200'))).toBe(false);
    expect(keepsStoredPassword(row('1000~1098', '', '', '1000~1099'))).toBe(false);
    expect(keepsStoredPassword(row('', '', '', '0200'))).toBe(false);
    expect(keepsStoredPassword(row('0200'))).toBe(false);
  });
});

describe('accountEntries', () => {
  it('sorts rows into the default account, single DNs and ranges in table order', () => {
    expect(
      accountEntries([
        row(' 0200 ', ' alice ', ' pw 1 '),
        row('1000~1099', 'ignored', 'range-pw'),
        row('*', 'trunk', 'any-pw'),
        row('lobby', '', '', 'lobby'),
        row('2000-2009', '', '', '2000~2009'),
      ]),
    ).toEqual({
      default: { authId: 'trunk', password: 'any-pw' },
      accounts: [
        { dn: '0200', authId: 'alice', password: ' pw 1 ' },
        { dn: 'lobby', authId: '', password: '' },
      ],
      ranges: [
        { startDn: '1000', endDn: '1099', password: 'range-pw' },
        { startDn: '2000', endDn: '2009', password: '' },
      ],
    });
  });

  it('leaves out blank rows and has no default account without a * row', () => {
    expect(accountEntries([row(''), row('0200', '', 'pw'), row('  ', '  ', '')])).toEqual({
      default: null,
      accounts: [{ dn: '0200', authId: '', password: 'pw' }],
      ranges: [],
    });
    expect(accountEntries([])).toEqual({ default: null, accounts: [], ranges: [] });
  });
});

describe('accountRowIssues', () => {
  it('accepts new rows with passwords, saved rows without them and blank rows', () => {
    expect(
      issuesOf([
        row('*', '', 'any-pw'),
        row('0200', 'alice', 'pw'),
        row('1000~1099', '', 'range-pw'),
        row('0300', 'carol', '', '0300'),
        row('2000-2009', '', '', '2000~2009'),
        row(''),
        row('  ', ' ', ''),
      ]),
    ).toEqual([null, null, null, null, null, null, null]);
  });

  it.each([['100~1099'], ['1099~1000'], ['555-1234'], ['02\u000000']])('flags the DN cell %j', (dn) => {
    expect(issuesOf([row(dn, '', 'pw')])).toEqual(['dn']);
  });

  it('flags a row that has an account but no DN', () => {
    expect(issuesOf([row('', 'alice', ''), row(' ', '', 'pw')])).toEqual(['dn', 'dn']);
  });

  it('asks for a password on a new row and on a saved row that now names another DN', () => {
    expect(
      issuesOf([
        row('0200', 'alice'),
        row('0301', 'carol', '', '0300'),
        row('1000~1098', '', '', '1000~1099'),
        row('*', '', '', '0400'),
        row('0500', '', 'new-pw', '0400'),
      ]),
    ).toEqual(['password', 'password', 'password', 'password', null]);
  });

  it('flags the later row when a DN, a range or the default account appears twice', () => {
    expect(
      issuesOf([
        row('0200', '', 'pw'),
        row(' 0200', 'other', 'pw'),
        row('1000~1099', '', 'pw'),
        row('1000-1099', '', 'pw'),
        row('*', '', 'pw'),
        row('*', '', 'pw'),
      ]),
    ).toEqual([null, 'duplicate', null, 'duplicate', null, 'duplicate']);
  });

  it('flags a single DN that sits inside a range of the same width, whichever comes first', () => {
    expect(
      issuesOf([
        row('1050', '', 'pw'),
        row('1000~1099', '', 'pw'),
        row('1099', '', 'pw'),
        row('1100', '', 'pw'),
        row('01050', '', 'pw'),
        row('105#', '', 'pw'),
      ]),
    ).toEqual(['overlap', null, 'overlap', null, null, null]);
  });

  it('flags the later of two ranges that share a DN and accepts ranges that only touch or differ in width', () => {
    expect(
      issuesOf([
        row('1000~1099', '', 'pw'),
        row('1099~1199', '', 'pw'),
        row('1100~1199', '', 'pw'),
        row('100~199', '', 'pw'),
      ]),
    ).toEqual([null, 'overlap', null, null]);
  });

  it('flags an auth ID the backend refuses, except on a range row where it is not used', () => {
    expect(
      issuesOf([
        row('0200', 'al"ice', 'pw'),
        row('0201', 'al\\ice', 'pw'),
        row('0202', 'al\tice', 'pw'),
        row('*', '"', 'pw'),
        row('1000~1099', '"', 'pw'),
      ]),
    ).toEqual(['authId', 'authId', 'authId', 'authId', null]);
  });

  it('reports the DN problem first, then the auth ID, then the missing password', () => {
    expect(
      issuesOf([
        row('1000~1099', '', 'pw'),
        row('0200', '', 'pw'),
        row('0200', '"', ''),
        row('1050', '"', ''),
        row('0300', '"', ''),
      ]),
    ).toEqual([null, null, 'duplicate', 'overlap', 'authId']);
  });
});

describe('mergeAccountRows', () => {
  it('replaces the rows that name the same DN and appends the rest', () => {
    const saved = row('0200', 'alice', '', '0200');
    const range = row('1000-1099', '', '', '1000~1099');
    const fallback = row('*', 'old-trunk', 'old');
    const untouched = row('0300', 'carol', 'pw');

    const merged = mergeAccountRows(
      [saved, row(''), range, fallback, untouched],
      [
        { dn: '0200', authId: 'alice2', password: 'pw-0200' },
        { dn: '0400', authId: '', password: 'pw-0400' },
        { dn: '1000~1099', authId: '', password: 'pw-range' },
        { dn: '*', authId: 'trunk', password: 'pw-any' },
      ],
    );

    expect(fields(merged)).toEqual([
      { dn: '0200', authId: 'alice2', password: 'pw-0200', stored: '0200' },
      { dn: '1000~1099', authId: '', password: 'pw-range', stored: '1000~1099' },
      { dn: '*', authId: 'trunk', password: 'pw-any' },
      { dn: '0300', authId: 'carol', password: 'pw' },
      { dn: '0400', authId: '', password: 'pw-0400' },
    ]);
    expect(merged.slice(0, 4).map(({ id }) => id)).toEqual([saved.id, range.id, fallback.id, untouched.id]);
    expect(merged[3]).toBe(untouched);
    expect(new Set(merged.map(({ id }) => id)).size).toBe(5);
  });

  it('keeps rows it cannot read and still appends', () => {
    const broken = row('100~1099', '', 'pw');
    const merged = mergeAccountRows([broken], [{ dn: '0200', authId: '', password: 'pw-0200' }]);
    expect(fields(merged)).toEqual([
      { dn: '100~1099', authId: '', password: 'pw' },
      { dn: '0200', authId: '', password: 'pw-0200' },
    ]);
  });
});
