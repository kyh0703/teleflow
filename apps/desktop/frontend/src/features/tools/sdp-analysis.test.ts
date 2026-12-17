import { describe, expect, it } from 'vitest';
import { analyzeSdp } from './sdp-analysis';

describe('SDP body length', () => {
  it('counts UTF-8 octets after the first SIP boundary, including the final newline', () => {
    const message = 'INVITE sip:lab@example.com SIP/2.0\r\nContent-Length: 15\r\n\r\nv=0\r\ns=서울\r\n';
    expect(analyzeSdp(message, 'CRLF')).toMatchObject({
      bytes: 15, declared: 15, status: 'match', endsWithNewline: true,
    });
    expect(analyzeSdp(message, 'LF')).toMatchObject({ bytes: 13, declared: 15, status: 'mismatch' });
  });

  it('preserves empty lines and spaces in bare bodies without inventing a final newline', () => {
    expect(analyzeSdp('v=0\n\ns=한 ', 'CRLF')).toMatchObject({
      bytes: 13, status: 'body', endsWithNewline: false,
    });
  });

  it('reads a compact header on a response without truncating an oversized body', () => {
    const message = 'SIP/2.0 200 OK\r\nL : 005\r\n\r\n\r\nv=0\r\n';
    expect(analyzeSdp(message, 'CRLF')).toMatchObject({ bytes: 7, declared: 5, status: 'mismatch' });
  });

  it('distinguishes an empty SIP body from a missing separator', () => {
    const message = 'SIP/2.0 200 OK\nContent-Length: 0\n';
    expect(analyzeSdp(message, 'CRLF')).toMatchObject({ bytes: null, status: 'incomplete' });
    expect(analyzeSdp(`${message}\n`, 'CRLF')).toMatchObject({ bytes: 0, status: 'match' });
  });

  it.each(['Content-Length: 5 Bytes', 'Content-Length: 5\nl: 5', 'l: -5'])('rejects ambiguous lengths: %s', (header) => {
    expect(analyzeSdp(`SIP/2.0 200 OK\n${header}\n\nv=0\n`, 'CRLF')).toMatchObject({
      bytes: 5, declared: null, status: 'invalid',
    });
  });

  it('never compares a header inside a multipart body to the whole message', () => {
    const message = 'SIP/2.0 200 OK\nContent-Type: multipart/mixed;boundary=a\n\n--a\nl: 5\n\nv=0\n--a--\n';
    expect(analyzeSdp(message, 'LF')).toMatchObject({ bytes: 20, declared: null, status: 'missing' });
  });
});

describe('SDP media descriptions', () => {
  it('inherits session values, isolates media overrides and maps payloads in offer order', () => {
    const sdp = [
      'v=0', 'c=IN IP4 192.0.2.10', 'a=sendonly',
      'm=audio 49170/2 RTP/AVP 111 0', 'a=rtpmap:111 opus/48000/2',
      'm=video 0 UDP/TLS/RTP/SAVPF 111', 'c=IN IP6 2001:db8::1', 'a=inactive', 'a=rtpmap:111 H264/90000',
      'm=audio 49172 RTP/AVP 111',
    ].join('\r\n');
    expect(analyzeSdp(sdp, 'CRLF').media).toEqual([
      {
        kind: 'audio', port: '49170/2', protocol: 'RTP/AVP', connection: '192.0.2.10', direction: 'sendonly',
        payloads: [{ format: '111', codec: 'opus/48000/2' }, { format: '0', codec: 'PCMU/8000' }],
      },
      {
        kind: 'video', port: '0', protocol: 'UDP/TLS/RTP/SAVPF', connection: '2001:db8::1', direction: 'inactive',
        payloads: [{ format: '111', codec: 'H264/90000' }],
      },
      {
        kind: 'audio', port: '49172', protocol: 'RTP/AVP', connection: '192.0.2.10', direction: 'sendonly',
        payloads: [{ format: '111' }],
      },
    ]);
  });

  it('keeps credentials, keys, malformed fields and unused mappings out of analysis results', () => {
    const message = [
      'INVITE sip:user:private-pass@example.com SIP/2.0', 'Authorization: Digest response="private-auth"',
      'Content-Length: private-length', '', 'v=0', 's=private-title', 'k=clear:private-key',
      'm=audio 4000 RTP/SAVP 111', 'a=ice-pwd:private-ice', 'a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:private-key',
      'a=rtpmap:111 opus/48000/2', 'a=rtpmap:112 private-unused/8000', 'c=IN IP4 192.0.2.1;token=private-token',
      'm=broken', 'a=rtpmap:111 private-other/8000',
    ].join('\n');
    const result = analyzeSdp(message, 'CRLF');
    expect(result.media).toMatchObject([{ direction: 'sendrecv', payloads: [{ format: '111', codec: 'opus/48000/2' }] }]);
    expect(JSON.stringify(result)).not.toContain('private-');
  });
});
