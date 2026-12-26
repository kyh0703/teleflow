import { describe, expect, it } from 'vitest';
import { parseAccountCsv } from './account-csv';

const header = 'dn,authid,password';

function csv(...lines: string[]) {
  return [header, ...lines].join('\n');
}

describe('parseAccountCsv', () => {
  it('reads single DNs, ranges and the default account with quoted values', () => {
    const text = '\uFEFFDN, AuthId ,Password\r\n0200, alice ,"x, y"\r\n\r\n1000-1099,,range-pw\r\n *,trunk," a""b "\r\n   \r\n';

    expect(parseAccountCsv(text)).toEqual({
      accounts: [
        { dn: '0200', authId: 'alice', password: 'x, y' },
        { dn: '1000~1099', authId: '', password: 'range-pw' },
        { dn: '*', authId: 'trunk', password: ' a"b ' },
      ],
    });
  });

  it('reads accounts without a password', () => {
    expect(parseAccountCsv(csv('0200,alice,', '1000~1099,,'))).toEqual({
      accounts: [
        { dn: '0200', authId: 'alice', password: '' },
        { dn: '1000~1099', authId: '', password: '' },
      ],
    });
  });

  it('reads a file without a trailing line break', () => {
    expect(parseAccountCsv(csv('0200,,pw'))).toEqual({ accounts: [{ dn: '0200', authId: '', password: 'pw' }] });
  });

  it.each([
    ['no header line', '0200,alice,pw-1\n0201,bob,pw-2'],
    ['other column names', 'dn,user,password\n0200,alice,pw-1'],
    ['columns in another order', 'dn,password,authid\n0200,pw-1,alice'],
    ['an extra column', 'dn,authid,password,note\n0200,alice,pw-1,x'],
    ['an unclosed quote in the header', '"dn,authid,password\n0200,alice,pw-1'],
    ['nothing', ''],
    ['only blank lines', '\n  \n'],
  ])('refuses a file with %s', (_name, text) => {
    expect(parseAccountCsv(text)).toEqual({ problem: { kind: 'header' } });
  });

  it('refuses a file that has a header and no accounts', () => {
    expect(parseAccountCsv(`${header}\n\n`)).toEqual({ problem: { kind: 'empty' } });
  });

  it('accepts 10000 accounts and refuses one more', () => {
    const lines = Array.from({ length: 10_001 }, (_, index) => `${String(index).padStart(5, '0')},,pw`);

    const accepted = parseAccountCsv(csv(...lines.slice(0, 10_000)));
    expect(accepted.accounts).toHaveLength(10_000);
    expect(accepted.accounts?.[9_999]).toEqual({ dn: '09999', authId: '', password: 'pw' });
    expect(parseAccountCsv(csv(...lines))).toEqual({ problem: { kind: 'tooMany' } });
  });

  it('names every bad line with its reason and imports nothing', () => {
    const text = csv(
      '0200,alice,pw-1',
      ',bob,pw-2',
      '100~1099,,pw-3',
      '0201,carol',
      '0202,carol,pw-4,extra',
      '0203,"da""ve",pw-5',
      '1000~1099,erin,pw-6',
      '0204,frank,"pw\u00006"',
      '0205,gina,"pw\t7"',
      '0200,alice,pw-8',
      '1000-1099,,pw-9',
      '0206,ha"rry,pw-10',
      '0207,"ha"rry,pw-11',
      '0208, "harry",pw-12',
      '0209,ok,pw-13',
    );

    expect(parseAccountCsv(text)).toEqual({
      problem: {
        kind: 'lines',
        lines: [
          { line: 3, reason: 'dn' },
          { line: 4, reason: 'dn' },
          { line: 5, reason: 'columns' },
          { line: 6, reason: 'columns' },
          { line: 7, reason: 'authId' },
          { line: 8, reason: 'authId' },
          { line: 9, reason: 'password' },
          { line: 10, reason: 'password' },
          { line: 11, reason: 'duplicate' },
          { line: 12, reason: 'duplicate' },
          { line: 13, reason: 'quote' },
          { line: 14, reason: 'quote' },
          { line: 15, reason: 'quote' },
        ],
      },
    });
  });

  it('counts the lines inside a quoted value and refuses a password that spans lines', () => {
    const text = csv('0200,alice,"pw\nwith a break"', '0201,bob,pw-2', ',carol,pw-3');

    expect(parseAccountCsv(text)).toEqual({
      problem: { kind: 'lines', lines: [{ line: 2, reason: 'password' }, { line: 5, reason: 'dn' }] },
    });
  });

  it('reports an unclosed quote once, on the line where it starts', () => {
    const text = csv('0200,alice,pw-1', '0201,bob,"pw-2', '0202,carol,pw-3', '0203,dave,pw-4');

    expect(parseAccountCsv(text)).toEqual({ problem: { kind: 'lines', lines: [{ line: 3, reason: 'quote' }] } });
  });

  it('never repeats a value from the file in a problem', () => {
    const secret = 'synthetic-Pa55-word';
    const problems = [
      parseAccountCsv(csv(`,alice,${secret}`, `0200,"${secret}`)),
      parseAccountCsv(`dn,authid\n0200,${secret}`),
    ];

    expect(JSON.stringify(problems)).not.toContain(secret);
    expect(problems.every((result) => result.accounts === undefined)).toBe(true);
  });
});
