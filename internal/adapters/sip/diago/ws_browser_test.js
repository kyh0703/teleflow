const { host, incoming, addresses, transport } = document.body.dataset;
const allowed = addresses.split(' ');
const scheme = transport === 'WSS' ? 'sips' : 'sip';
const socketScheme = transport === 'WSS' ? 'wss' : 'ws';
const address = `<${scheme}:200@${host}>`;
const contact = `${scheme}:200@browser.invalid;transport=ws`;
const registration = crypto.randomUUID();
const report = { stage: 'WebSocket upgrade' };
const socket = new WebSocket(`${socketScheme}://${host}/sip`, 'sip');
const messages = new ReadableStream({
  start(controller) {
    socket.onmessage = ({ data }) => controller.enqueue(data);
    socket.onclose = () => controller.close();
  },
}).getReader();
const pc = new RTCPeerConnection({ iceServers: [] });

class PhoneError extends Error {}

function check(ok, reason) {
  if (!ok) throw new PhoneError(reason);
}

function send(lines, body = '') {
  check(socket.readyState === WebSocket.OPEN, 'WebSocket closed before send');
  if (body) lines.push('Content-Type: application/sdp');
  lines.push(`Content-Length: ${new TextEncoder().encode(body).length}`, '', body);
  socket.send(lines.join('\r\n'));
}

function request(method, uri, to, id, body) {
  const lines = [
    `${method} ${uri} SIP/2.0`,
    `Via: SIP/2.0/${transport} browser.invalid;branch=z9hG4bK-${crypto.randomUUID()};rport`,
    'Max-Forwards: 70', `From: ${address};tag=browser`, `To: ${to}`,
    `Call-ID: ${id}`, `CSeq: 1 ${method}`,
  ];
  if (method !== 'ACK') lines.push(`Contact: <${contact}>`);
  if (method === 'REGISTER') lines.push('Expires: 60');
  send(lines, body);
}

function respond({ headers }, status, body) {
  const lines = [`SIP/2.0 ${status}`, `Via: ${headers.via}`, `From: ${headers.from}`,
    `To: ${headers.to}`, `Call-ID: ${headers['call-id']}`, `CSeq: ${headers.cseq}`];
  if (headers.cseq.endsWith(' INVITE')) lines.push(`Contact: <${contact}>`);
  send(lines, body);
}

async function receive(method, status, callID) {
  report.stage = `waiting for ${method} ${status || 'request'}`;
  for (;;) {
    const { value, done } = await messages.read();
    check(!done, 'WebSocket closed');
    check(typeof value === 'string' && value.includes('\r\n\r\n'), 'invalid SIP text frame');
    const [head, body] = value.split('\r\n\r\n');
    const [line, ...fields] = head.split('\r\n');
    const headers = {};
    for (const field of fields) {
      const colon = field.indexOf(':');
      headers[field.slice(0, colon).toLowerCase()] = field.slice(colon + 1).trim();
    }
    const code = Number(/^SIP\/2\.0 (\d{3}) /.exec(line)?.[1] ?? 0);
    if (code === 100) continue;
    check(code === status, `unexpected SIP status ${code}`);
    check(headers.cseq?.endsWith(` ${method}`) && (code || line.startsWith(`${method} `)), 'unexpected SIP method or duplicate frame');
    check(headers['call-id'] && (!callID || headers['call-id'] === callID), 'wrong SIP dialog');
    check(headers.via?.startsWith(`SIP/2.0/${transport} `), 'not a WS transaction');
    return { headers, body, uri: line.split(' ')[1] };
  }
}

function untilState(event, ready) {
  if (ready()) return;
  return new Promise(resolve => {
    pc.addEventListener(event, function changed() {
      if (!ready()) return;
      pc.removeEventListener(event, changed);
      resolve();
    });
  });
}

async function localSDP(transceiver) {
  report.stage = 'PCMU and local ICE gathering';
  const codecs = RTCRtpSender.getCapabilities('audio').codecs.filter(codec =>
    codec.mimeType.toLowerCase() === 'audio/pcmu' && codec.clockRate === 8000);
  check(codecs.length, 'PCMU/8000 not available');
  transceiver.direction = 'sendrecv';
  transceiver.setCodecPreferences(codecs);
  await pc.setLocalDescription();
  await untilState('icegatheringstatechange', () => pc.iceGatheringState === 'complete');
  const lines = pc.localDescription.sdp.split('\r\n');
  const candidates = lines.filter(line => /^a=candidate:\S+ 1 udp \d+ \S+ \d+ typ host\b/i.test(line));
  for (const ip of allowed) {
    const local = candidates.find(line => line.split(' ')[4] === ip);
    if (local) return lines.filter(line => !line.startsWith('a=candidate:') || line === local).join('\r\n');
  }
  throw new PhoneError('no local IPv4 host UDP candidate');
}

async function remoteSDP(type, sdp) {
  report.stage = `remote WebRTC ${type}`;
  check(/^a=rtpmap:0 PCMU\/8000\b/im.test(sdp), 'missing PCMU/8000');
  const candidates = sdp.split('\r\n').filter(line => line.startsWith('a=candidate:'));
  check(candidates.length && candidates.every(line => allowed.includes(line.split(' ')[4])), 'missing or non-local ICE candidate');
  await pc.setRemoteDescription({ type, sdp });
}

async function dial() {
  const callID = crypto.randomUUID();
  const target = `${scheme}:100@${host};transport=ws`;
  const offer = await localSDP(pc.addTransceiver('audio'));
  request('INVITE', target, `<${scheme}:100@${host}>`, callID, offer);
  await receive('INVITE', 180, callID);
  const { headers, body } = await receive('INVITE', 200, callID);
  const uri = /<([^>]+)>/.exec(headers.contact)?.[1];
  check(uri && headers.to.includes(';tag='), 'incomplete INVITE dialog');
  request('ACK', uri, headers.to, callID);
  await remoteSDP('answer', body);
  return callID;
}

async function answer() {
  const invite = await receive('INVITE', 0);
  const callID = invite.headers['call-id'];
  check(invite.uri === contact && callID !== registration, 'INVITE did not target the registered Contact on a new dialog');
  invite.headers.to += ';tag=browser';
  respond(invite, '180 Ringing');
  await remoteSDP('offer', invite.body);
  respond(invite, '200 OK', await localSDP(pc.getTransceivers()[0]));
  const ack = await receive('ACK', 0, callID);
  check(ack.headers.cseq === invite.headers.cseq.replace('INVITE', 'ACK'), 'ACK CSeq did not match INVITE');
  return callID;
}

async function call() {
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new PhoneError('WebSocket upgrade failed'));
  });
  check(socket.protocol === 'sip', 'sip subprotocol not negotiated');
  request('REGISTER', `${scheme}:${host}`, address, registration);
  const ok = await receive('REGISTER', 200, registration);
  check(ok.headers.contact?.includes(contact), 'missing REGISTER binding');
  const callID = incoming === 'true' ? await dial() : await answer();
  report.stage = 'ICE and DTLS-SRTP';
  await untilState('connectionstatechange', () => ['connected', 'failed', 'closed'].includes(pc.connectionState));
  check(pc.connectionState === 'connected', 'peer connection failed');
  const stats = await pc.getStats();
  const transport = [...stats.values()].find(record => record.type === 'transport');
  const pair = stats.get(transport?.selectedCandidatePairId);
  report.ice = pair?.state;
  report.dtls = transport?.dtlsState;
  report.codec = pc.getReceivers()[0].getParameters().codecs[0]?.mimeType;
  check(stats.get(pair?.localCandidateId)?.protocol === 'udp' && stats.get(pair?.remoteCandidateId)?.protocol === 'udp', 'no selected UDP candidate pair');
  const bye = await receive('BYE', 0, callID);
  respond(bye, '200 OK');
  report.stage = 'complete';
}

let timer;
try {
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new PhoneError(`timeout (ICE: ${pc.iceConnectionState}, peer: ${pc.connectionState})`)), 12000);
  });
  await Promise.race([call(), timeout]);
} catch (error) {
  report.failure = error instanceof PhoneError ? error.message : error.name;
} finally {
  clearTimeout(timer);
  await fetch('result', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) });
  pc.close();
  socket.close();
}
