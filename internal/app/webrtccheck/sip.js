const newID = () => crypto.randomUUID().replaceAll('-', '');

export class SipCall {
  constructor(socket, callID) {
    this.socket = socket;
    this.callID = callID;
    this.from = `<sip:chromium@browser.invalid>;tag=${newID()}`;
    this.target = `sip:diago@${new URL(socket.url).host};transport=wss`;
    this.to = `<${this.target}>`;
    socket.addEventListener('message', ({ data }) => this.receive(data));
    socket.addEventListener('error', () => this.pending?.reject(new Error('SIP WSS error')));
    socket.addEventListener('close', () => this.pending?.reject(new Error('SIP WSS closed')));
  }

  async invite(sdp) {
    const response = await this.exchange('INVITE', 1, sdp);
    const to = response.headers.get('to');
    const contact = response.headers.get('contact');
    if (!to?.includes(';tag=') || contact !== `<${this.target}>` ||
        response.headers.has('record-route') || response.headers.get('content-type') !== 'application/sdp') {
      throw new Error(`unexpected INVITE dialog headers (Contact: ${contact ?? 'missing'})`);
    }
    this.to = to;
    this.send('ACK', 1, '');
    return response.body;
  }

  async bye() {
    return (await this.exchange('BYE', 2, '')).status;
  }

  async exchange(method, cseq, body) {
    const branch = this.newBranch();
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        this.pending = { method, cseq, branch, resolve, reject };
        timer = setTimeout(() => reject(new Error(`no final SIP response to ${method}`)), 6000);
        this.send(method, cseq, body, branch);
      });
    } finally {
      clearTimeout(timer);
      this.pending = undefined;
    }
  }

  newBranch() {
    return `z9hG4bK-${newID()}`;
  }

  send(method, cseq, body, branch = this.newBranch()) {
    const lines = [
      `${method} ${this.target} SIP/2.0`,
      `Via: SIP/2.0/WSS browser.invalid;branch=${branch};rport`,
      'Max-Forwards: 70',
      `From: ${this.from}`,
      `To: ${this.to}`,
      `Call-ID: ${this.callID}`,
      `CSeq: ${cseq} ${method}`,
    ];
    if (method === 'INVITE') {
      lines.push('Contact: <sip:chromium@browser.invalid;transport=ws>', 'Content-Type: application/sdp');
    }
    lines.push(`Content-Length: ${new TextEncoder().encode(body).length}`, '', body);
    this.socket.send(lines.join('\r\n'));
  }

  receive(data) {
    try {
      const response = parseResponse(data);
      if (response.headers.get('call-id') !== this.callID) return;
      if (this.ackRetransmission(response)) return;
      const pending = this.pending;
      if (!pending || response.headers.get('cseq') !== `${pending.cseq} ${pending.method}`) return;
      const via = response.headers.get('via');
      if (!via?.split(';').includes(`branch=${pending.branch}`)) return;
      if (response.status < 200) return;
      if (response.status !== 200) throw new Error(`${pending.method} returned SIP ${response.status}`);
      pending.resolve(response);
    } catch (error) {
      this.pending?.reject(error);
    }
  }

  ackRetransmission(response) {
    if (this.to.endsWith('>') || response.status !== 200 || response.headers.get('cseq') !== '1 INVITE' ||
        response.headers.get('to') !== this.to) return false;
    this.send('ACK', 1, '');
    return true;
  }
}

function parseResponse(data) {
  const message = parseMessage(data);
  if (!message.status) throw new Error('expected SIP WebSocket response');
  return message;
}

function parseMessage(data) {
  if (typeof data !== 'string') throw new Error('expected SIP WebSocket text frame');
  const separator = data.indexOf('\r\n\r\n');
  if (separator < 0) throw new Error('malformed SIP WebSocket response');
  const [line, ...headerLines] = data.slice(0, separator).split('\r\n');
  const status = /^SIP\/2\.0 ([1-6]\d\d)(?: |$)/.exec(line);
  const request = !status && /^([A-Z]+) (sips?:\S+) SIP\/2\.0$/.exec(line);
  if (!status && !request) throw new Error('unexpected SIP WebSocket message');
  const headers = new Map();
  for (const header of headerLines) {
    const colon = header.indexOf(':');
    if (colon < 1 || /[\r\n\0]/.test(header)) throw new Error('malformed SIP header');
    const name = header.slice(0, colon).trim().toLowerCase();
    const value = header.slice(colon + 1).trim();
    if (headers.has(name) && ['via', 'record-route', 'contact'].includes(name)) {
      headers.set(name, `${headers.get(name)}, ${value}`);
    } else {
      if (headers.has(name) && ['call-id', 'cseq', 'to', 'from', 'content-length', 'p-asserted-identity', 'remote-party-id'].includes(name)) {
        throw new Error('ambiguous SIP header');
      }
      headers.set(name, value);
    }
  }
  const body = data.slice(separator + 4);
  if (headers.get('content-length') !== String(new TextEncoder().encode(body).length)) {
    throw new Error('SIP response Content-Length does not match');
  }
  if (status) return { status: Number(status[1]), headers, body };
  const sequence = /^(\d+)\s+([A-Z]+)$/.exec(headers.get('cseq'));
  if (sequence?.[2] !== request[1] || !headers.get('call-id') || !headers.get('via') ||
      !headers.get('from') || !headers.get('to')) throw new Error('incomplete SIP request');
  return { method: request[1], uri: request[2], cseq: Number(sequence[1]), headers, body };
}

export async function openSIPWebSocket(socket) {
  const listeners = new AbortController();
  const { signal } = listeners;
  let timer;
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { signal });
      socket.addEventListener('error', () => reject(new Error('could not open SIP WSS')), { signal });
      socket.addEventListener('close', () => reject(new Error('SIP WSS closed before upgrade')), { signal });
      timer = setTimeout(() => reject(new Error('SIP WSS handshake timed out')), 4000);
    });
    if (socket.protocol !== 'sip') throw new Error('WSS did not negotiate the sip subprotocol');
  } finally {
    listeners.abort();
    clearTimeout(timer);
  }
}

const branchID = () => `z9hG4bK-${newID()}`;
const branchOf = headers => /;branch=([^;,\s]+)/i.exec(headers.get('via'))?.[1];
const addressOf = value => /<([^<>]+)>[^<>]*$/.exec(value)?.[1] ?? value;
const userOf = value => /^sips?:([^@;:\s]+)@/i.exec(addressOf(value))?.[1];
const tagOf = value => /;tag=([^;,\s]+)/i.exec(value?.slice(value.lastIndexOf('>') + 1))?.[1];
const isSDP = message => /^application\/sdp(?:;|$)/i.test(message.headers.get('content-type')) && message.body !== '';

function dialog(from, to, uri) {
  return { from: `${from};tag=${newID()}`, to, uri, callID: newID(), cseq: 0 };
}

function matchesResponse(headers, request) {
  return request && headers.get('call-id') === request.callID &&
    headers.get('cseq') === `${request.cseq} ${request.method}` &&
    branchOf(headers) === request.branch && tagOf(headers.get('from')) === tagOf(request.from) &&
    userOf(headers.get('to')) === userOf(request.to) &&
    (!tagOf(request.to) || tagOf(headers.get('to')) === tagOf(request.to));
}

async function until(promise, signal) {
  signal.throwIfAborted();
  const stopped = Promise.withResolvers();
  const abort = () => stopped.reject(signal.reason);
  signal.addEventListener('abort', abort);
  try {
    const value = await Promise.race([promise, stopped.promise]);
    signal.throwIfAborted();
    return value;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

async function digest(role, challenge, method, uri, body, signal) {
  if (!/^Digest /i.test(challenge)) throw new Error('missing SIP Digest challenge');
  const response = await fetch('digest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, challenge, method, uri, body }),
    signal,
  });
  if (!response.ok) throw new Error('SIP Digest failed');
  const { authorization } = await response.json();
  if (!/^Digest [^\r\n]+$/i.test(authorization)) throw new Error('invalid SIP Digest');
  return authorization;
}

class GatewayPhone {
  constructor(config, role, session) {
    this.role = role;
    this.session = session;
    this.result = {};
    this.user = config[role];
    this.host = `${newID()}.invalid`;
    this.address = `<sip:${this.user}@${config.domain}>`;
    this.contact = `<sip:${this.user}@${this.host};transport=ws>`;
    this.registration = dialog(this.address, this.address, `sip:${config.domain}`);
    this.socket = new WebSocket(config.wssUrl, 'sip');
    this.socket.addEventListener('error', () => session.abort());
    this.socket.addEventListener('close', () => session.abort());
    this.socket.addEventListener('message', ({ data }) => {
      try {
        if (data === '\r\n') return;
        if (data === '\r\n\r\n') return this.socket.send('\r\n');
        const message = parseMessage(data);
        if (message.status) this.receiveResponse(message);
        else this.receiveRequest(message);
      } catch {
        session.abort(new Error('invalid gateway SIP message'));
      }
    });
  }

  send(lines, body = '') {
    if (this.socket.readyState !== WebSocket.OPEN) throw new Error('gateway WSS closed');
    if (body) lines.push('Content-Type: application/sdp');
    lines.push(`Content-Length: ${new TextEncoder().encode(body).length}`, '', body);
    this.socket.send(lines.join('\r\n'));
  }

  request(request, body, expires, authorization) {
    const { method, uri, branch, from, to, callID, cseq, route } = request;
    const lines = [
      `${method} ${uri} SIP/2.0`,
      `Via: SIP/2.0/WSS ${this.host};branch=${branch};rport`,
      'Max-Forwards: 70',
      `From: ${from}`,
      `To: ${to}`,
      `Call-ID: ${callID}`,
      `CSeq: ${cseq} ${method}`,
    ];
    if (route) lines.push(`Route: ${route}`);
    if (method === 'INVITE' || method === 'REGISTER') lines.push(`Contact: ${this.contact}`);
    if (method === 'REGISTER') lines.push(`Expires: ${expires}`);
    if (authorization) lines.push(authorization);
    this.send(lines, body);
  }

  reply({ headers, method }, status, to = headers.get('to'), body = '') {
    const lines = [
      `SIP/2.0 ${status}`,
      `Via: ${headers.get('via')}`,
      `From: ${headers.get('from')}`,
      `To: ${tagOf(to) ? to : `${to};tag=${newID()}`}`,
      `Call-ID: ${headers.get('call-id')}`,
      `CSeq: ${headers.get('cseq')}`,
    ];
    if (method === 'OPTIONS' || method === 'INVITE') lines.push(`Contact: ${this.contact}`);
    if (method === 'INVITE' && headers.has('record-route')) lines.push(`Record-Route: ${headers.get('record-route')}`);
    this.send(lines, body);
  }

  receiveResponse(response) {
    const { status, headers } = response;
    if (status < 200) return;
    const to = headers.get('to');
    if (matchesResponse(headers, this.invite)) {
      if (this.ack) {
        if (status === 200 && tagOf(to) === tagOf(this.ack.to)) this.request(this.ack);
        return;
      }
      if (status >= 300) {
        this.request({ ...this.invite, method: 'ACK', to });
        this.invite = undefined;
      }
    }
    if (matchesResponse(headers, this.pending?.request)) this.pending.resolve(response);
  }

  async exchange(method, target, signal, body = '', expires) {
    let authorization;
    for (;;) {
      signal.throwIfAborted();
      const request = { ...target, method, cseq: ++target.cseq, branch: branchID() };
      const pending = Promise.withResolvers();
      this.pending = { request, resolve: pending.resolve };
      if (method === 'INVITE') this.invite = request;
      let response;
      try {
        this.request(request, body, expires, authorization);
        response = await until(pending.promise, signal);
      } finally {
        if (this.pending?.request === request) this.pending = undefined;
      }
      if (response.status === 200) return response;
      const proxy = response.status === 407;
      if ((!proxy && response.status !== 401) || authorization || method === 'BYE') {
        throw new Error('gateway SIP request rejected');
      }
      const challenge = response.headers.get(proxy ? 'proxy-authenticate' : 'www-authenticate');
      const value = await digest(this.role, challenge, method, target.uri, body, signal);
      authorization = `${proxy ? 'Proxy-' : ''}Authorization: ${value}`;
    }
  }

  async register(expires, signal) {
    const { headers } = await this.exchange('REGISTER', this.registration, signal, '', expires);
    this.bound = expires > 0;
    const contacts = headers.get('contact')?.split(',') ?? [];
    const active = contacts.some(contact => userOf(contact.trim()) === this.user &&
      Number(/;expires=(\d+)/i.exec(contact)?.[1] ?? headers.get('expires') ?? 1) > 0);
    if (active !== (expires > 0)) throw new Error('unexpected gateway registration binding');
    if (expires) this.result.registered = true;
    else this.result.unregistered = true;
  }

  async dial(callee, offer, signal) {
    const uri = addressOf(callee.address);
    const response = await this.exchange('INVITE', dialog(this.address, callee.address, uri), signal, offer);
    const { headers } = response;
    const to = headers.get('to');
    const contact = addressOf(headers.get('contact'));
    if (!tagOf(to) || !/^sips?:[^\s<>]+$/i.test(contact)) throw new Error('invalid gateway dialog');
    const route = headers.get('record-route')?.split(',').reverse().join(',');
    this.ack = { ...this.invite, method: 'ACK', uri: contact, to, route, branch: branchID() };
    this.request(this.ack);
    this.result.ack = true;
    if (!isSDP(response)) throw new Error('missing gateway SDP answer');
    return response.body;
  }

  receiveRequest(request) {
    const { method, headers, cseq } = request;
    if (method === 'OPTIONS') return this.reply(request, '200 OK');
    const leg = this.incoming;
    const invite = leg?.request;
    const sameCaller = invite && headers.get('call-id') === invite.headers.get('call-id') &&
      tagOf(headers.get('from')) === tagOf(invite.headers.get('from'));
    const sameTransaction = sameCaller && cseq === invite.cseq && branchOf(headers) === branchOf(invite.headers);
    const inDialog = sameCaller && leg.answer && tagOf(headers.get('to')) === tagOf(leg.to);
    if (method === 'INVITE') {
      if (sameTransaction) return this.reply(invite, leg.status, leg.to, leg.answer);
      if (!leg?.caller.invite || invite || tagOf(headers.get('to')) || this.session.signal.aborted) {
        return this.reply(request, '486 Busy Here');
      }
      if (userOf(request.uri) !== this.user || userOf(headers.get('to')) !== this.user ||
          !tagOf(headers.get('from')) || !branchOf(headers) ||
          userOf(headers.get('from')) !== leg.caller.user ||
          (headers.has('p-asserted-identity') && userOf(headers.get('p-asserted-identity')) !== leg.caller.user) ||
          (headers.has('remote-party-id') && userOf(headers.get('remote-party-id')) !== leg.caller.user)) {
        return this.reply(request, '403 Forbidden');
      }
      if (!isSDP(request)) return this.reply(request, '488 Not Acceptable Here');
      leg.request = request;
      leg.to = `${headers.get('to')};tag=${newID()}`;
      leg.status = '180 Ringing';
      this.reply(request, leg.status, leg.to);
      return leg.offer.resolve(request.body);
    }
    if (method === 'CANCEL' && sameTransaction) {
      this.reply(request, '200 OK', leg.to);
      if (leg.status === '180 Ringing') {
        leg.status = '487 Request Terminated';
        this.reply(invite, leg.status, leg.to);
        this.session.abort();
      }
      return;
    }
    if (method === 'ACK') {
      if (inDialog && cseq === invite.cseq) {
        this.result.ack = true;
        leg.ack.resolve();
      }
      return;
    }
    if (method === 'BYE' && inDialog && cseq > invite.cseq) {
      this.reply(request, '200 OK');
      this.result.bye = true;
      if (!leg.ending) this.session.abort();
      return leg.bye.resolve();
    }
    this.reply(request, '481 Call/Transaction Does Not Exist');
  }

  async answer(caller, media, stage, signal) {
    const leg = {
      caller,
      offer: Promise.withResolvers(),
      ack: Promise.withResolvers(),
      bye: Promise.withResolvers(),
    };
    this.incoming = leg;
    const offer = await until(leg.offer.promise, signal);
    stage('answer');
    leg.answer = await until(media.answer(offer), signal);
    stage('ack');
    leg.status = '200 OK';
    this.reply(leg.request, leg.status, leg.to, leg.answer);
  }

  async hangup(callee, signal) {
    const leg = callee.incoming;
    if (leg?.status === '180 Ringing') {
      leg.status = '480 Temporarily Unavailable';
      callee.reply(leg.request, leg.status, leg.to);
    }
    if (!this.ack) {
      if (this.invite) this.request({ ...this.invite, method: 'CANCEL' });
      return;
    }
    leg.ending = true;
    await Promise.all([
      this.exchange('BYE', { ...this.ack }, signal),
      until(leg.bye.promise, signal),
    ]);
    this.result.bye = true;
  }
}

function requireSuccess(results) {
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}

export async function runGatewaySIP(config, media, stage) {
  stage('wss');
  const session = new AbortController();
  const deadline = ms => AbortSignal.any([session.signal, AbortSignal.timeout(ms)]);
  const peers = [];
  try {
    for (const role of ['caller', 'callee']) peers.push(new GatewayPhone(config, role, session));
    const [caller, callee] = peers;
    await Promise.all(peers.map(peer => openSIPWebSocket(peer.socket)));
    let verified = false;
    try {
      stage('register');
      const registration = deadline(5000);
      requireSuccess(await Promise.allSettled(peers.map(peer => peer.register(120, registration))));
      const offer = await until(media.offer(), session.signal);
      stage('invite');
      const setup = deadline(12000);
      const [, answer] = await Promise.all([
        callee.answer(caller, media, stage, setup),
        caller.dial(callee, offer, setup),
      ]);
      await until(media.accept(answer), setup);
      if (!callee.result.ack) {
        stage('ack');
        await until(callee.incoming.ack.promise, setup);
      }
      stage('media');
      await until(media.verify(), session.signal);
      verified = true;
    } finally {
      if (!verified) session.abort();
      if (verified) stage('bye');
      const bye = verified ? deadline(4000) : AbortSignal.timeout(1500);
      const [hangup] = await Promise.allSettled([caller.hangup(callee, bye)]);
      const finished = verified && hangup.status === 'fulfilled';
      if (finished) stage('unregister');
      const unregister = finished ? deadline(4000) : AbortSignal.timeout(1500);
      const registrations = peers.filter(peer => peer.bound);
      const results = await Promise.allSettled(registrations.map(peer => peer.register(0, unregister)));
      if (verified) requireSuccess([hangup, ...results]);
    }
    return { caller: caller.result, callee: callee.result, subprotocol: caller.socket.protocol };
  } finally {
    for (const peer of peers) peer.socket.close();
  }
}
