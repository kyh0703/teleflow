import { describe, expect, it } from 'vitest';
import { redactSip } from './redact-sip';

describe('redactSip', () => {
  it('removes mixed-case authentication headers and folded continuation lines without altering SIP framing', () => {
    const start = 'REGISTER sip:pbx.test SIP/2.0\r\nVia:  SIP/2.0/WSS client;branch=z9hG4bK\r\n';
    const end = 'Call-ID: auth-session\r\nContent-Length: 0\r\n\r\n';
    const auth = 'aUtHoRiZaTiOn : Digest username="alice",\r\n\tnonce="n",\r\n response="secret"\r\n';
    expect(redactSip(start + auth + end)).toBe(`${start}aUtHoRiZaTiOn: [redacted]\r\n${end}`);
  });

  it('preserves diagnostic metadata around SDP, SIP-URI and challenge secrets', () => {
    const message = [
      'INVITE sips:alice:private@pbx.test SIP/2.0',
      'WWW-Authenticate: Digest realm="lab", nonce="one,two", algorithm=SHA-256',
      '',
      'a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:first|2^20|1:4;inline:second',
      'a=ice-pwd:transport-token',
      'a=rtpmap:8 PCMA/8000',
    ].join('\n');
    expect(redactSip(message)).toBe([
      'INVITE sips:alice:[redacted]@pbx.test SIP/2.0',
      'WWW-Authenticate: Digest realm="lab", nonce=[redacted], algorithm=SHA-256',
      '',
      'a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:[redacted]|2^20|1:4;inline:[redacted]',
      'a=ice-pwd: [redacted]',
      'a=rtpmap:8 PCMA/8000',
    ].join('\n'));
  });

  it('masks credentials in diagnostic key-value fields while keeping SIP response information', () => {
    const diagnostic = 'response=401 Unauthorized sip_password="test value" srtpKey=key-data authToken=access-value method=REGISTER';
    expect(redactSip(diagnostic)).toBe('response=401 Unauthorized sip_password=[redacted] srtpKey=[redacted] authToken=[redacted] method=REGISTER');
  });
});
