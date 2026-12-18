type TokenKind = 'method' | 'status' | 'header' | 'ip' | 'port' | 'sdp' | 'attribute' | 'media';
type Token = { kind: TokenKind; start: number; end: number };
export type SipLine = { text: string; ending: string; field: string; tokens: Token[] };
export type SipRow = { left?: SipLine; right?: SipLine; change: 'same' | 'changed' | 'added' | 'removed' };

function parseLine(text: string, ending: string): SipLine {
  const tokens: Token[] = [];
  let field = text ? 'plain' : 'blank';
  let valueStart = 0;
  const status = /^SIP\/2\.0[ \t]+(\d{3})\b/i.exec(text);
  const request = /^([\w.!%*+'`~-]+)[ \t]+(?:sips?:|tel:|urn:|\*|\S+[ \t]+SIP\/2\.0\b)/i.exec(text);
  const header = /^(?![\da-f]{1,4}:[\da-f]{0,4}:)([a-z][\w.!%*+'`~-]*)[ \t]*:/i.exec(text);
  const sdp = /^(?:[am]=[^:\s]+|[a-z]=)/i.exec(text);
  if (status) {
    field = 'start';
    tokens.push({ kind: 'status', start: status[0].length - 3, end: status[0].length });
  } else if (request) {
    field = 'start';
    tokens.push({ kind: 'method', start: 0, end: request[1].length });
  } else if (header) {
    field = `header:${header[1].toLowerCase()}`;
    valueStart = header[0].length;
    tokens.push({ kind: 'header', start: 0, end: header[1].length });
    if (field === 'header:cseq') {
      const method = /^cseq[ \t]*:[ \t]*\d+[ \t]+([\w.!%*+'`~-]+)/i.exec(text);
      if (method) tokens.push({ kind: 'method', start: method[0].length - method[1].length, end: method[0].length });
    }
  } else if (sdp) {
    field = sdp[0].toLowerCase();
    const kind = field[0] === 'm' ? 'media' : field[0] === 'a' ? 'attribute' : 'sdp';
    valueStart = sdp[0].length;
    tokens.push({ kind, start: 0, end: valueStart });
    if (kind === 'media') {
      const port = /^m=\S+[ \t]+(\d{1,5})\b/i.exec(text);
      if (port) tokens.push({ kind: 'port', start: port[0].length - port[1].length, end: port[0].length });
    } else if (kind === 'attribute') {
      if (/^a=(?:sendonly|recvonly|sendrecv|inactive)$/.test(field)) field = 'a=direction';
      const payload = /^a=(?:rtpmap|fmtp|rtcp-fb):\d+\b/i.exec(text);
      if (payload) field = payload[0].toLowerCase();
      if (text[valueStart] === ':' && field !== 'a=rtcp' && field !== 'a=sctp-port') valueStart++;
    }
  }

  const endpoint = /\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[\da-f]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[\da-f]{0,4})(?![\w:])|(?:\br?port[= \t]+|:)(\d{1,5})(?![\w.@])|\b(\d{1,5})(?=[ \t]+typ\b)/gi;
  endpoint.lastIndex = valueStart;
  for (let match; (match = endpoint.exec(text));) {
    const port = match[1] ?? match[2];
    const end = endpoint.lastIndex;
    if (port) tokens.push({ kind: 'port', start: end - port.length, end });
    else if (!match[0].includes(':') || match[0].includes('::') || match[0].split(':').length === 8) {
      tokens.push({ kind: 'ip', start: match.index, end });
    }
  }
  return { text, ending, field, tokens };
}

function parseLines(source: string) {
  const lines: SipLine[] = [];
  for (const match of source.matchAll(/([^\r\n]*)(\r\n?|\n|$)/g)) {
    if (match[0]) lines.push(parseLine(match[1], match[2]));
  }
  return lines;
}

type Anchor = { left: number; right: number; previous?: Anchor };
type MatchBy = 'text' | 'field';

function orderedMatches(left: SipLine[], right: SipLine[], from: number, to: number, start: number, end: number, by: MatchBy) {
  const positions = new Map<string, number[]>();
  for (let j = end - 1; j >= start; j--) {
    const key = right[j][by];
    const occurrences = positions.get(key);
    if (occurrences) occurrences.push(j);
    else positions.set(key, [j]);
  }
  const tails: Anchor[] = [];
  for (let i = from; i < to; i++) {
    const j = positions.get(left[i][by])?.pop();
    if (j === undefined) continue;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (tails[mid].right < j) low = mid + 1;
      else high = mid;
    }
    tails[low] = { left: i, right: j, previous: tails[low - 1] };
  }
  const pairs: Anchor[] = [];
  for (let pair = tails.at(-1); pair; pair = pair.previous) pairs.push(pair);
  return pairs.reverse();
}

export function sipSourceRows(source: string, comparison?: string) {
  const left = parseLines(source);
  const rows: SipRow[] = [];
  const counts = { added: 0, removed: 0, changed: 0 };
  if (comparison === undefined) {
    for (const line of left) rows.push({ left: line, change: 'same' });
    return { rows, counts };
  }
  const right = parseLines(comparison);
  let i = 0;
  let j = 0;
  function append(before?: SipLine, after?: SipLine) {
    const change = !before ? 'added' : !after ? 'removed' : before.text === after.text ? 'same' : 'changed';
    if (change !== 'same') counts[change]++;
    rows.push({ left: before, right: after, change });
  }
  function align(to: number, end: number, by: MatchBy | null) {
    while (i < to && j < end && left[i].text === right[j].text) append(left[i++], right[j++]);
    if (by && i < to && j < end) {
      const next = by === 'text' ? 'field' : null;
      for (const pair of orderedMatches(left, right, i, to, j, end, by)) {
        align(pair.left, pair.right, next);
        append(left[i++], right[j++]);
      }
      align(to, end, next);
      return;
    }
    while (i < to) append(left[i++]);
    while (j < end) append(undefined, right[j++]);
  }
  align(left.length, right.length, 'text');
  return { rows, counts };
}
