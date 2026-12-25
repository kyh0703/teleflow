import { describe, expect, it } from 'vitest';
import { coverGroups } from './register-profile';

const accounts = {
  hasDefault: false,
  accounts: [
    { dn: '99', authId: '' },
    { dn: '100', authId: 'hundred' },
  ],
  ranges: [{ startDn: '1000', endDn: '1099' }],
};

describe('coverGroups', () => {
  it.each([
    ['a range the profile covers in part', [{ startDn: '1098', endDn: '1101' }], { total: 4, matched: 2, unmatched: ['1100', '1101'] }],
    ['a range that grows a digit', [{ startDn: '99', endDn: '100' }], { total: 2, matched: 2, unmatched: [] }],
    ['a growing range past the listed DNs', [{ startDn: '98', endDn: '101' }], { total: 4, matched: 2, unmatched: ['98', '101'] }],
    ['a DN written with other leading zeros', [{ startDn: '099', endDn: '100' }], { total: 2, matched: 1, unmatched: ['099'] }],
    ['an unusable range', [{ startDn: '', endDn: '1005' }], { total: 0, matched: 0, unmatched: [] }],
    [
      'several groups together',
      [{ startDn: '1090', endDn: '1099' }, { startDn: '2000', endDn: '2001' }],
      { total: 12, matched: 10, unmatched: ['2000', '2001'] },
    ],
  ])('counts %s', (_, groups, expected) => {
    expect(coverGroups(accounts, groups)).toEqual(expected);
  });

  it('names at most 20 uncovered DNs across groups and still counts all of them', () => {
    const cover = coverGroups(accounts, [
      { startDn: '2000', endDn: '2014' },
      { startDn: '3000', endDn: '3014' },
    ]);
    expect(cover).toMatchObject({ total: 30, matched: 0 });
    expect(cover.unmatched).toHaveLength(20);
    expect([cover.unmatched[0], cover.unmatched[19]]).toEqual(['2000', '3004']);
  });

  it('treats every DN as covered when the profile has a default account', () => {
    expect(coverGroups({ ...accounts, hasDefault: true }, [{ startDn: '7000', endDn: '7009' }])).toEqual({
      total: 10, matched: 10, unmatched: [],
    });
  });
});
