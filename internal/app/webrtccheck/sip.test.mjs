import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import * as sip from './sip.js';

const config = { wssUrl: 'wss://pbx.test/ws', domain: 'teleflow.test', caller: '8101', callee: '8102' };
const challenge = 'Digest realm="teleflow.test",nonce="nonce",algorithm=MD5,qop="auth"';

class Socket extends EventTarget {
  frames = [];
  readyState = 1;

  send(data) {
    const [head, body] = data.split('\r\n\r\n');
    const [start, ...lines] = head.split('\r\n');
    const headers = Object.fromEntries(lines.map(line => line.split(/: (.*)/s).slice(0, 2)));
    assert.equal(Number(headers['Content-Length']), Buffer.byteLength(body));
    this.frames.push({ start, ...headers, body });
  }

  take(prefix) {
    const frame = this.frames.shift();
    assert.ok(frame?.start.startsWith(prefix), `expected ${prefix}`);
    return frame;
  }

  receive(lines, body = '') {
    const data = [...lines, `Content-Length: ${Buffer.byteLength(body)}`, '', body].join('\r\n');
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  reply(request, status, headers = [], body = '') {
    const to = request.To.includes(';tag=') ? request.To : `${request.To};tag=remote`;
    this.receive([`SIP/2.0 ${status}`, `Via: ${request.Via};received=127.0.0.1`, `From: ${request.From}`,
      `To: ${to}`, `Call-ID: ${request['Call-ID']}`, `CSeq: ${request.CSeq}`, ...headers], body);
  }

  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

test('same-host SIP ignores a different transaction and re-ACKs a repeated answer during BYE', async () => {
  const socket = new Socket();
  socket.url = config.wssUrl;
  const call = new sip.SipCall(socket, 'same-host');
  const answer = call.invite('local');
  const invite = socket.take('INVITE sip:diago@pbx.test;transport=wss ');
  socket.reply({ ...invite, Via: 'SIP/2.0/WSS pbx.test;branch=other' }, '403 Forbidden');
  const accept = () => socket.reply(invite, '200 OK', [`Contact: ${invite.To}`, 'Content-Type: application/sdp'], 'remote');
  accept();
  assert.equal(await answer, 'remote');
  socket.take('ACK ');
  const ended = call.bye();
  const bye = socket.take('BYE ');
  accept();
  assert.equal(socket.take('ACK ').To, bye.To);
  socket.reply(bye, '200 OK');
  assert.equal(await ended, 200);
});

async function start(t, overrides = {}) {
  const sockets = [];
  const stages = [];
  const digest = [];
  const original = globalThis.WebSocket;
  globalThis.WebSocket = class extends Socket {
    static OPEN = 1;
    constructor(url, protocol) {
      super();
      assert.equal(url, config.wssUrl);
      this.protocol = protocol;
      sockets.push(this);
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
  };
  t.after(() => {
    globalThis.WebSocket = original;
    for (const socket of sockets) if (socket.readyState === 1) socket.close();
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'digest');
    assert.equal(options.method, 'POST');
    const request = JSON.parse(options.body);
    digest.push(request);
    return Response.json({ authorization: `Digest username="${config[request.role]}"` });
  });
  const audio = [];
  const media = {
    offer: async () => { stages.push('turn'); return 'local offer'; },
    answer: async sdp => { stages.push('turn'); audio.push(sdp); return 'local answer'; },
    accept: async sdp => { stages.push('answer'); audio.push(sdp); },
    verify: async () => { audio.push('verified'); },
    ...overrides,
  };
  const done = Promise.resolve().then(() => sip.runGatewaySIP(config, media, name => stages.push(name)))
    .then(result => ({ result }), error => ({ error }));
  await tick();
  assert.equal(sockets.length, 2);
  const [caller, callee] = sockets;
  const registrations = sockets.map(socket => socket.take('REGISTER sip:teleflow.test SIP/2.0'));
  registrations.forEach((request, i) => sockets[i].reply(request, '401 Unauthorized', [`WWW-Authenticate: ${challenge}`]));
  await tick();
  for (const [i, socket] of sockets.entries()) {
    const request = socket.take('REGISTER ');
    assert.equal(request['Call-ID'], registrations[i]['Call-ID']);
    assert.equal(Number.parseInt(request.CSeq), Number.parseInt(registrations[i].CSeq) + 1);
    assert.equal(request.Authorization, `Digest username="${i ? '8102' : '8101'}"`);
    socket.reply(request, '200 OK', [`Contact: ${request.Contact};expires=120`]);
  }
  await tick();
  assert.equal(stages.at(-1), 'invite');
  const invite = caller.take('INVITE sip:8102@teleflow.test SIP/2.0');
  caller.reply(invite, '407 Proxy Authentication Required', [`Proxy-Authenticate: ${challenge}`]);
  await tick();
  const ack = caller.take('ACK ');
  assert.equal(ack.Via, invite.Via);
  const authenticated = caller.take('INVITE ');
  assert.notEqual(authenticated.Via, invite.Via);
  assert.equal(authenticated['Proxy-Authorization'], 'Digest username="8101"');
  assert.deepEqual(digest.at(-1), { role: 'caller', challenge, method: 'INVITE', uri: 'sip:8102@teleflow.test', body: 'local offer' });
  caller.reply(authenticated, '100 Trying');
  function incoming(method, { to = '<sip:8102@pbx.test>', from = '8101', id = 'pbx-leg', cseq = 32, headers = [] } = {}) {
    const sdp = method === 'INVITE';
    callee.receive([`${method} sip:8102@pbx.test;transport=ws SIP/2.0`, 'Via: SIP/2.0/WSS pbx.test;branch=z9hG4bKin',
      `From: "8101" <sip:${from}@pbx.test>;tag=pbx`, `To: ${to}`, `Call-ID: ${id}`, `CSeq: ${cseq} ${method}`,
      'Contact: <sip:asterisk@pbx.test;transport=ws>', ...headers, ...(sdp ? ['Content-Type: application/sdp'] : [])],
    sdp ? 'gateway offer' : '');
  }
  async function unregister() {
    await tick();
    for (const [i, socket] of sockets.entries()) {
      const request = socket.take('REGISTER ');
      assert.equal(request.Expires, '0');
      assert.equal(request.Contact, registrations[i].Contact);
      socket.reply(request, '401 Unauthorized', [`WWW-Authenticate: ${challenge}`]);
    }
    await tick();
    for (const socket of sockets) {
      const request = socket.take('REGISTER ');
      assert.equal(request.Expires, '0');
      assert.ok(request.Authorization);
      socket.reply(request, '200 OK');
    }
    const outcome = await done;
    for (const socket of sockets) assert.equal(socket.readyState, 3);
    return outcome;
  }
  return { caller, callee, authenticated, incoming, stages, audio, unregister };
}

test('matches both PBX dialogs before verifying audio and unregistering', async t => {
  const { caller, callee, authenticated, incoming, stages, audio, unregister } = await start(t);
  incoming('OPTIONS');
  callee.take('SIP/2.0 200');
  incoming('INVITE', { from: '9999' });
  callee.take('SIP/2.0 4');
  for (const header of ['P-Asserted-Identity', 'Remote-Party-ID']) {
    incoming('INVITE', { headers: [`${header}: <sip:9999@pbx.test>`] });
    callee.take('SIP/2.0 4');
  }
  incoming('INVITE');
  await tick();
  callee.take('SIP/2.0 1');
  const { To: to, body } = callee.take('SIP/2.0 200');
  assert.match(to, /;tag=.+/);
  assert.equal(body, 'local answer');
  const accept = () => caller.reply(authenticated, '200 OK', ['Contact: <sip:asterisk@pbx.test;transport=ws>',
    'Content-Type: application/sdp'], 'gateway answer');
  accept();
  await tick();
  const ack = caller.take('ACK sip:asterisk@pbx.test;transport=ws ');
  assert.notEqual(ack.Via, authenticated.Via);
  accept();
  await tick();
  caller.take('ACK ');
  incoming('ACK', { to, id: 'wrong' });
  incoming('ACK', { to: `${to}wrong` });
  incoming('ACK', { to, cseq: 31 });
  await tick();
  assert.deepEqual(audio, ['gateway offer', 'gateway answer']);
  assert.equal(stages.at(-1), 'ack');
  incoming('ACK', { to });
  await tick();
  assert.equal(audio.at(-1), 'verified');
  const bye = caller.take('BYE sip:asterisk@pbx.test;transport=ws ');
  assert.equal(bye.To, ack.To);
  accept();
  assert.equal(caller.take('ACK ').CSeq, ack.CSeq);
  caller.reply({ ...bye, Via: 'SIP/2.0/WSS pbx.test;branch=other' }, '200 OK');
  incoming('BYE', { to, cseq: 33, id: 'wrong' });
  callee.take('SIP/2.0 481');
  incoming('BYE', { to, cseq: 33 });
  assert.equal(callee.take('SIP/2.0 200')['Call-ID'], 'pbx-leg');
  await tick();
  assert.equal(stages.at(-1), 'bye');
  caller.reply(bye, '200 OK');
  const success = { registered: true, ack: true, bye: true, unregistered: true };
  assert.deepEqual(await unregister(), { result: { caller: success, callee: success, subprotocol: 'sip' } });
  assert.equal(stages.at(-1), 'unregister');
});

test('a matched CANCEL terminates a pending answer without sending a late 200 or losing the failure stage', async t => {
  const answer = Promise.withResolvers();
  const { caller, callee, authenticated, incoming, stages, unregister } = await start(t, { answer: () => answer.promise });
  incoming('INVITE');
  await tick();
  callee.take('SIP/2.0 1');
  incoming('CANCEL', { id: 'other' });
  callee.take('SIP/2.0 481');
  incoming('CANCEL');
  assert.equal(callee.take('SIP/2.0 200').CSeq, '32 CANCEL');
  assert.equal(callee.take('SIP/2.0 487').CSeq, '32 INVITE');
  incoming('INVITE');
  callee.take('SIP/2.0 487');
  caller.reply(authenticated, '487 Request Terminated');
  answer.resolve('late answer');
  await tick();
  caller.take('ACK ');
  const { error } = await unregister();
  assert.ok(error);
  assert.equal(stages.at(-1), 'answer');
});

test('a stalled BYE during media failure still allows independent registration cleanup', async t => {
  const timers = [];
  t.mock.method(AbortSignal, 'timeout', () => {
    const timer = new AbortController();
    timers.push(timer);
    return timer.signal;
  });
  const failure = new Error('media failed');
  const { caller, callee, authenticated, incoming, stages, unregister } = await start(t, {
    verify: async () => { throw failure; },
  });
  incoming('INVITE');
  await tick();
  callee.take('SIP/2.0 1');
  const { To: to } = callee.take('SIP/2.0 200');
  incoming('ACK', { to });
  caller.reply(authenticated, '200 OK', ['Contact: <sip:asterisk@pbx.test>', 'Content-Type: application/sdp'], 'gateway answer');
  await tick();
  caller.take('ACK ');
  caller.take('BYE ');
  for (const timer of timers) timer.abort();
  const { error } = await unregister();
  assert.equal(error, failure);
  assert.equal(stages.at(-1), 'media');
});
