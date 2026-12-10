export const MAX_VALUES_BYTES = 1 << 20;
const MAX_VALUES_ROWS = 100_000;

export interface ValuesTable {
  columns: string[];
  rows: string[][];
}

function readRecords(input: string): { records: string[][]; lines: number[] } {
  const text = input.replace(/\r\n/g, '\n').replace(/\r$/, '');
  const records: string[][] = [];
  const lines: number[] = [];
  let line = 1;
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\n') {
      i++;
      line++;
      continue;
    }
    const startLine = line;
    const record: string[] = [];
    let field = '';
    let quoted = false;
    let atFieldStart = true;
    let closedQuote = false;
    for (; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') {
          field += '"';
          i++;
        } else if (char === '"') {
          quoted = false;
          closedQuote = true;
        } else {
          if (char === '\n') line++;
          field += char;
        }
        continue;
      }
      if (closedQuote && char !== ',' && char !== '\n') {
        throw new Error(`line ${line}: unexpected character after a closing quote`);
      }
      if (char === '"' && !atFieldStart) {
        throw new Error(`line ${line}: unexpected quote in an unquoted value`);
      }
      if (char === '"' && atFieldStart) {
        quoted = true;
        atFieldStart = false;
      } else if (char === ',') {
        record.push(field);
        field = '';
        atFieldStart = true;
        closedQuote = false;
      } else if (char === '\n') {
        break;
      } else {
        field += char;
        atFieldStart = false;
      }
    }
    if (quoted) throw new Error(`line ${startLine}: a quoted value is not closed`);
    record.push(field);
    records.push(record);
    lines.push(startLine);
  }
  return { records, lines };
}

export function parseValuesCsv(text: string): ValuesTable {
  if (new TextEncoder().encode(text).length > MAX_VALUES_BYTES) throw new Error('The file is larger than 1 MB.');
  const { records, lines } = readRecords(text.replace(/^\uFEFF/, ''));
  if (records.length === 0) throw new Error('The first line must name the columns.');
  const columns: string[] = [];
  records[0].forEach((raw, index) => {
    const name = raw.trim().toLowerCase();
    if (name === '') throw new Error(`Column ${index + 1} has no name.`);
    if (!/^[\p{L}\p{N} _.-]+$/u.test(name)) throw new Error(`Column "${name}" may only use letters, digits, spaces, _, - and .`);
    if (columns.includes(name)) throw new Error(`Column "${name}" appears twice.`);
    columns.push(name);
  });
  const rows = records.slice(1);
  rows.forEach((row, index) => {
    if (row.length !== columns.length) {
      throw new Error(`Line ${lines[index + 1]} has ${row.length} values; the header has ${columns.length}.`);
    }
  });
  if (rows.length === 0) throw new Error('The file has no rows.');
  if (rows.length > MAX_VALUES_ROWS) throw new Error(`The file has more than ${MAX_VALUES_ROWS} rows.`);
  return { columns, rows };
}

export function isSecretColumn(name: string): boolean {
  return /pass|pwd|secret|token/.test(name);
}
