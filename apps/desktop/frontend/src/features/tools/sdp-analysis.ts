const utf8 = new TextEncoder();
const sipStart = /^(?:SIP\/2\.0[ \t]+\d{3}\b|[^\s=]+[ \t]+\S+[ \t]+SIP\/2\.0(?:\s|$)|[\w-]+[ \t]*:)/i;

const staticCodecs: Partial<Record<number, string>> = {
  0: 'PCMU/8000', 3: 'GSM/8000', 4: 'G723/8000', 5: 'DVI4/8000', 6: 'DVI4/16000',
  7: 'LPC/8000', 8: 'PCMA/8000', 9: 'G722/8000', 10: 'L16/44100/2', 11: 'L16/44100',
  12: 'QCELP/8000', 13: 'CN/8000', 14: 'MPA/90000', 15: 'G728/8000', 16: 'DVI4/11025',
  17: 'DVI4/22050', 18: 'G729/8000', 25: 'CelB/90000', 26: 'JPEG/90000', 28: 'nv/90000',
  31: 'H261/90000', 32: 'MPV/90000', 33: 'MP2T/90000', 34: 'H263/90000',
};

type Session = { connection: string | null; direction: string };
type Payload = { format: string; codec?: string };
type Media = Session & { kind: string; port: string; protocol: string; payloads: Payload[] };

export type LineEnding = 'CRLF' | 'LF';
export type SdpAnalysis = {
  status: 'empty' | 'incomplete' | 'body' | 'missing' | 'invalid' | 'match' | 'mismatch' | 'masked';
  sip: boolean;
  bytes: number | null;
  declared: number | null;
  endsWithNewline: boolean;
  media: Media[];
};

function readLength(headers: string): number | 'missing' | 'invalid' {
  let length: number | 'missing' = 'missing';
  for (const line of headers.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const field = /^(?:content-length|l)[ \t]*:(.*)$/i.exec(line);
    if (!field) continue;
    const value = field[1].trim();
    if (length !== 'missing' || !/^\d+$/.test(value)) return 'invalid';
    length = Number(value);
    if (!Number.isSafeInteger(length)) return 'invalid';
  }
  return length;
}

function readMedia(line: string, session: Session): Media | null {
  const match = /^m=(audio|video|text|image|application|message|data|control)\s+(\d{1,5}(?:\/[1-9]\d{0,4})?)\s+([\w./+-]{1,48})\s+(.+)$/i.exec(line);
  if (!match) return null;
  const [, kind, port, protocol, formats] = match;
  if (Number.parseInt(port, 10) > 65535) return null;

  const rtp = /(?:^|\/)RTP\//i.test(protocol);
  const payloads: Payload[] = [];
  for (const format of formats.split(/\s+/)) {
    if (rtp && /^\d{1,3}$/.test(format) && Number(format) <= 127) {
      payloads.push({ format, codec: staticCodecs[Number(format)] });
    } else if (!rtp && /^(?:\d{1,5}|\*|t38|webrtc-datachannel)$/i.test(format)) {
      payloads.push({ format });
    }
  }
  return { ...session, kind: kind.toLowerCase(), port, protocol, payloads };
}

function summarizeMedia(lines: string[]): Media[] {
  const media: Media[] = [];
  const session: Session = { connection: null, direction: 'sendrecv' };
  let scope: Session | Media | null = session;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('m=')) {
      const stream = readMedia(line, session);
      scope = stream;
      if (stream) media.push(stream);
      continue;
    }
    if (!scope) continue;
    if (line.startsWith('c=')) {
      const connection = /^c=IN\s+IP[46]\s+((?:[a-z0-9.-]{1,253}|[\da-f.:]{2,45})(?:\/\d{1,5}){0,2})$/i.exec(line);
      scope.connection = connection?.[1] ?? null;
    } else if (/^a=(sendrecv|sendonly|recvonly|inactive)$/.test(line)) {
      scope.direction = line.slice(2);
    } else if ('payloads' in scope && line.startsWith('a=rtpmap:')) {
      const mapping = /^a=rtpmap:(\d{1,3})\s+([\w.+-]{1,48}\/\d{1,9}(?:\/\d{1,3})?)$/.exec(line);
      if (!mapping) continue;
      const payload = scope.payloads.find(({ format }) => format === mapping[1]);
      if (payload) payload.codec = mapping[2];
    }
  }
  return media;
}

export function analyzeSdp(source: string, ending: LineEnding): SdpAnalysis {
  const normalized = source.replace(/\r\n?/g, '\n');
  const message = normalized.trimStart();
  const sip = sipStart.test(message);
  const boundary = sip ? message.indexOf('\n\n') : -1;
  if (!source || (sip && boundary < 0)) {
    return { status: sip ? 'incomplete' : 'empty', sip, bytes: null, declared: null, endsWithNewline: false, media: [] };
  }

  const header = sip ? readLength(message.slice(0, boundary)) : 'body';
  const body = sip ? message.slice(boundary + 2) : normalized;
  const lines = body.split('\n');
  const bytes = utf8.encode(body).byteLength + (ending === 'CRLF' ? lines.length - 1 : 0);
  let status: SdpAnalysis['status'];
  if (/\[redacted\]/i.test(body)) status = 'masked';
  else if (typeof header === 'number') status = header === bytes ? 'match' : 'mismatch';
  else status = header;

  return {
    status,
    sip,
    bytes,
    declared: typeof header === 'number' ? header : null,
    endsWithNewline: body.endsWith('\n'),
    media: summarizeMedia(lines),
  };
}
