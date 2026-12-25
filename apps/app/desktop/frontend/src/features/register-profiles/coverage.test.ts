import { describe, expect, it } from 'vitest';
import { coverDns, coverRange, dnBlocks, parseAccountDn } from './coverage';

const accounts = (...dns: string[]) => dns.map((dn) => ({ dn, authId: '' }));

const lab = {
  hasDefault: false,
  accounts: [{ dn: '0200', authId: 'alice' }, { dn: '0205', authId: '' }, { dn: 'lobby', authId: '' }],
  ranges: [{ startDn: '0210', endDn: '0219' }],
};
const everyDn = { hasDefault: true, accounts: [], ranges: [] };
const nothing = { hasDefault: false, accounts: [], ranges: [] };

describe('parseAccountDn', () => {
  it.each([
    ['*', { kind: 'default' }],
    [' * ', { kind: 'default' }],
    ['0200', { kind: 'account', dn: '0200' }],
    ['  lobby-phone ', { kind: 'account', dn: 'lobby-phone' }],
    ['1000~1099', { kind: 'range', startDn: '1000', endDn: '1099' }],
    ['1000-1099', { kind: 'range', startDn: '1000', endDn: '1099' }],
    [' 0001~0100 ', { kind: 'range', startDn: '0001', endDn: '0100' }],
    ['7~7', { kind: 'range', startDn: '7', endDn: '7' }],
    ['0000~9999', { kind: 'range', startDn: '0000', endDn: '9999' }],
    [
      '12345678901234567000~12345678901234567099',
      { kind: 'range', startDn: '12345678901234567000', endDn: '12345678901234567099' },
    ],
  ])('reads %j', (text, expected) => {
    expect(parseAccountDn(text)).toEqual(expected);
  });

  it.each([
    ['100~1099'],
    ['1099~1000'],
    ['1000-0999'],
    ['00000~10000'],
    ['12345678901234560000~12345678901234570000'],
    ['555-1234'],
    [' 20~7 '],
  ])('rejects %j because it is shaped like a range but is not a valid one', (text) => {
    expect(parseAccountDn(text)).toBeNull();
  });

  it.each([['a~b'], ['1000~'], ['~1099'], ['1000~10a9'], ['10-20-30'], ['1000 ~ 1099']])(
    'keeps %j as a single account DN because it is not shaped like a range',
    (text) => {
      expect(parseAccountDn(text)).toEqual({ kind: 'account', dn: text });
    },
  );

  it.each([[''], ['   '], ['02\u000000'], ['02\n00'], ['\u007f']])('rejects %j', (text) => {
    expect(parseAccountDn(text)).toBeNull();
  });
});

describe('coverRange', () => {
  it('matches exact accounts and ranges and lists the uncovered DNs with their leading zeros', () => {
    expect(coverRange(lab, '0198', '0212')).toEqual({
      total: 15,
      matched: 5,
      unmatched: ['0198', '0199', '0201', '0202', '0203', '0204', '0206', '0207', '0208', '0209'],
    });
  });

  it('lists only the first 20 uncovered DNs while counting all of them', () => {
    expect(coverRange(nothing, '0001', '0100')).toEqual({
      total: 100,
      matched: 0,
      unmatched: [
        '0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010',
        '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0019', '0020',
      ],
    });
  });

  it('covers every DN through the default account', () => {
    expect(coverRange(everyDn, '1000', '1099')).toEqual({ total: 100, matched: 100, unmatched: [] });
  });

  it('does not match a DN whose width differs from the account or range', () => {
    const profile = { hasDefault: false, accounts: accounts('0150'), ranges: [{ startDn: '100', endDn: '199' }] };
    expect(coverRange(profile, '0100', '0102')).toEqual({ total: 3, matched: 0, unmatched: ['0100', '0101', '0102'] });
    expect(coverRange(profile, '149', '151')).toEqual({ total: 3, matched: 3, unmatched: [] });
    expect(coverRange(profile, '0149', '0151')).toEqual({ total: 3, matched: 1, unmatched: ['0149', '0151'] });
  });

  it.each([
    ['0200', '200'],
    ['02a0', '02a9'],
    ['0212', '0200'],
    ['', ''],
    ['00000', '10000'],
  ])('reports nothing for the unusable range %j to %j', (startDn, endDn) => {
    expect(coverRange(everyDn, startDn, endDn)).toEqual({ total: 0, matched: 0, unmatched: [] });
  });

  it('accepts a range of exactly 10000 DNs', () => {
    expect(coverRange(everyDn, '0000', '9999')).toEqual({ total: 10000, matched: 10000, unmatched: [] });
  });

  it('counts DNs that are too long for floating point exactly', () => {
    const profile = { hasDefault: false, accounts: accounts('12345678901234567001'), ranges: [] };
    expect(coverRange(profile, '12345678901234567000', '12345678901234567002')).toEqual({
      total: 3,
      matched: 1,
      unmatched: ['12345678901234567000', '12345678901234567002'],
    });
  });
});

describe('coverDns', () => {
  it('compares each DN as text against exact accounts first and ranges second', () => {
    expect(coverDns(lab, ['0200', '200', '0215', '0220', 'lobby', 'Lobby'])).toEqual({
      matched: 3,
      unmatched: ['200', '0220', 'Lobby'],
    });
  });

  it('matches every DN through the default account', () => {
    expect(coverDns(everyDn, ['0200', 'lobby'])).toEqual({ matched: 2, unmatched: [] });
  });

  it('never matches an empty DN', () => {
    expect(coverDns(everyDn, ['0200', ''])).toEqual({ matched: 1, unmatched: [''] });
    expect(coverDns(lab, [''])).toEqual({ matched: 0, unmatched: [''] });
  });

  it('does not cover non-numeric text that merely sorts inside a range', () => {
    const profile = { hasDefault: false, accounts: [], ranges: [{ startDn: '0200', endDn: '0299' }] };
    expect(coverDns(profile, ['025a', '0250'])).toEqual({ matched: 1, unmatched: ['025a'] });
  });

  it('keeps every unmatched DN', () => {
    const dns = Array.from({ length: 25 }, (_, index) => String(index));
    expect(coverDns(nothing, dns).unmatched).toHaveLength(25);
  });
});

describe('dnBlocks', () => {
  it('joins accounts and ranges into ascending contiguous blocks and skips non-numeric DNs', () => {
    const profile = {
      hasDefault: false,
      accounts: accounts('0203', 'lobby', '0201', '100', '0200'),
      ranges: [{ startDn: '1000', endDn: '1099' }, { startDn: '0204', endDn: '0209' }],
    };
    expect(dnBlocks(profile)).toEqual([
      { startDn: '100', endDn: '100', count: 1 },
      { startDn: '0200', endDn: '0201', count: 2 },
      { startDn: '0203', endDn: '0209', count: 7 },
      { startDn: '1000', endDn: '1099', count: 100 },
    ]);
  });

  it('keeps numerically adjacent DNs of different widths in separate blocks', () => {
    expect(dnBlocks({ hasDefault: false, accounts: accounts('0100', '099', '0101'), ranges: [] })).toEqual([
      { startDn: '099', endDn: '099', count: 1 },
      { startDn: '0100', endDn: '0101', count: 2 },
    ]);
  });

  it('extends a range with the account right after it', () => {
    const profile = { hasDefault: false, accounts: accounts('0210'), ranges: [{ startDn: '0200', endDn: '0209' }] };
    expect(dnBlocks(profile)).toEqual([{ startDn: '0200', endDn: '0210', count: 11 }]);
  });

  it('has no blocks for a profile with only a default account', () => {
    expect(dnBlocks(everyDn)).toEqual([]);
  });

  it('orders blocks by number before width and keeps long DNs exact', () => {
    const profile = {
      hasDefault: false,
      accounts: accounts('100', '0050', '12345678901234567001', '12345678901234567000'),
      ranges: [],
    };
    expect(dnBlocks(profile)).toEqual([
      { startDn: '0050', endDn: '0050', count: 1 },
      { startDn: '100', endDn: '100', count: 1 },
      { startDn: '12345678901234567000', endDn: '12345678901234567001', count: 2 },
    ]);
  });
});
