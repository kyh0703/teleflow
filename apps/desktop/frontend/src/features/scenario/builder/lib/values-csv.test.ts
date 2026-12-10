import { describe, expect, it } from 'vitest';

import { parseValuesCsv } from './values-csv';

describe('parseValuesCsv', () => {
  it.each([
    ['number\n"ab"\r', [['ab']]],
    ['number\n600\r', [['600']]],
    ['number\r\n"ab\r\ncd"\r\n', [['ab\ncd']]],
    ['number\n"a""b"\n', [['a"b']]],
  ] satisfies Array<[string, string[][]]>)('matches Go CSV values for %j', (csv, rows) => {
    expect(parseValuesCsv(csv).rows).toEqual(rows);
  });

  it.each(['number\n600\n5"\n', 'number\n600\n"ab"cd\n', 'number\n600\n "ab"\n', 'number\n600\n"ab" \n'])(
    'reports stray quotes on their line: %j',
    (csv) => expect(() => parseValuesCsv(csv)).toThrow(/line 3.*quote/i),
  );
});
