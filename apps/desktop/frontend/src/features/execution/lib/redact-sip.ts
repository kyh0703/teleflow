const credentialHeaders = /\b((?:proxy-)?(?:authorization|authentication-info)|(?:set-)?cookie|(?:x-)?api-key|a=ice-pwd|a=key-mgmt|k=(?:clear|base64))[ \t]*:[^\r\n]*(?:(?:\r\n?|\n)[ \t][^\r\n]*)*/gi;
const parameterName = /(?:next|c)?nonce|opaque|(?:(?:access|auth|refresh)[_-]?)?token|(?:(?:auth|sip)[_-]?)?pass(?:word|wd)|secret|(?:api|srtp|(?:srtp[_-]?)?(?:media|master))[_-]?key/;
const parameterValue = /"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s,;&]+/;
const privateParameter = new RegExp(String.raw`\b((?:${parameterName.source})["']?[ \t]*[:=]\s*)(?:${parameterValue.source})`, 'gi');
const uriPassword = /(\b(?:sips?:|(?:wss?|https?):\/\/)[^\s<>:@/]+:)[^@\s<>]+@/gi;

export function redactSip(raw: string): string {
  if (!raw.includes(':') && !raw.includes('=')) return raw;
  return raw
    .replace(credentialHeaders, '$1: [redacted]')
    .replace(privateParameter, '$1[redacted]')
    .replace(uriPassword, '$1[redacted]@')
    .replace(/\binline:[^\s;|]+/gi, 'inline:[redacted]');
}
