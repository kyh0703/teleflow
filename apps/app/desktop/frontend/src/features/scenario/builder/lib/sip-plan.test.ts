import type { Edge, Node } from '@xyflow/react';
import { expect, it } from 'vitest';
import type { LogEvent } from '@/features/logs/api';
import { buildSipPlan, compareSipPlan, sequenceRows } from './sip-plan';

function node(id: string, type: string, data: Node['data']): Node {
  return { id, type, data, position: { x: 0, y: 0 } };
}

function chain(...ids: string[]): Edge[] {
  return ids.slice(1).map((target, i) => ({ id: `${ids[i]}-${target}`, source: ids[i], target }));
}

const phone = node('a', 'phone', { dn: '301', pbxHost: 'localhost', register: true });
const dial = node('dial', 'command', { command: 'MakeCall', number: '402' });
const connected = node('connected', 'event', { event: 'Connected' });
const answer = node('answer', 'command', { command: 'Answer' });
const incoming = node('incoming', 'event', { event: 'Incoming', matchMode: 'any_caller' });
const release = node('release', 'command', { command: 'Release' });

it('follows connected nodes, keeping a PBX call on its configured side and its fallback separate', () => {
  const plan = buildSipPlan(
    [release, dial, answer, connected, phone, node('backup', 'command', { command: 'MakeCall', number: '503' })],
    [...chain('a', 'dial', 'connected', 'release'), { ...chain('connected', 'backup')[0], data: { branchType: 'failure' } }],
  );
  expect(plan.partial).toBe(true);
  expect(plan.legs).toMatchObject([
    {
      kind: 'registration',
      local: '301',
      route: 'pbx',
      steps: [
        { direction: 'sent', method: 'REGISTER' },
        { direction: 'received', method: 'REGISTER', code: 200 },
      ],
    },
    {
      kind: 'call',
      local: '301',
      peer: '402',
      route: 'pbx',
      steps: [
        { direction: 'sent', method: 'INVITE' },
        { direction: 'received', method: 'INVITE', code: 200 },
        { direction: 'sent', method: 'ACK' },
        { direction: 'sent', method: 'BYE' },
        { direction: 'received', method: 'BYE', code: 200 },
      ],
    },
    { alternative: true, peer: '503', steps: [{ direction: 'sent', method: 'INVITE' }] },
  ]);
});

it('previews template signaling without guessing registration, transport or a destination', () => {
  const template = node('out', 'phonePool', { template: true, poolRole: 'uac' });
  const { legs, partial } = buildSipPlan([template, dial, connected, release], chain('out', 'dial', 'connected', 'release'), [
    { id: 'pbx', name: 'PBX', host: 'lab.test', transport: 'WSS', port: '443', registerInterval: '300' },
  ]);
  expect(partial).toBe(false);
  expect(legs).toMatchObject([{ kind: 'call', local: '', peer: '', incoming: false }]);
  expect(legs[0].transport).toBeUndefined();
  expect(legs[0].steps.map(step => step.method)).toEqual(['INVITE', 'INVITE', 'ACK', 'BYE', 'BYE']);
});

it('reverses REGISTER at a WebSocket listener without reversing the outgoing INVITE', () => {
  const ws = node('a', 'phone', { dn: '301', register: false, wsPeerDn: '402', pbxTransport: 'WSS' });
  const { legs } = buildSipPlan([ws, dial, connected], chain('a', 'dial', 'connected'));
  expect(legs[0]).toMatchObject({
    route: 'handset',
    transport: 'WSS',
    local: '301',
    peer: '402',
    steps: [
      { direction: 'received', method: 'REGISTER' },
      { direction: 'sent', method: 'REGISTER', code: 200 },
    ],
  });
  expect(legs[1].steps[0]).toMatchObject({ direction: 'sent', method: 'INVITE' });
  expect(buildSipPlan([node('a', 'phone', { ...ws.data, wsPeerDn: '' }), dial], chain('a', 'dial'))).toMatchObject({
    legs: [],
    partial: true,
  });
});

it.each([
  [{ loopbackPeerId: 'b' }, {}],
  [{ pbxPort: '5080' }, { useCustomLocalEndpoint: true, localIp: '127.0.0.1', localPort: '5080' }],
])('keeps both loopback observations direct and predicts rejection, not answer or BYE', (source, listener) => {
  const { legs } = buildSipPlan(
    [
      node('a', 'trunk', { ani: '301', pbxHost: '127.0.0.1', ...source }),
      dial,
      node('end', 'event', { event: 'Disconnected', expectedRejectCode: 486 }),
      node('b', 'trunk', { pbxHost: '127.0.0.1', ...listener }),
      incoming,
      node('busy', 'command', { command: 'Reject', responseCode: 486 }),
    ],
    [...chain('a', 'dial', 'end'), ...chain('b', 'incoming', 'busy')],
  );
  expect(legs).toMatchObject([
    {
      route: 'direct',
      steps: [
        { direction: 'sent', method: 'INVITE' },
        { direction: 'received', code: 486 },
        { direction: 'sent', method: 'ACK' },
      ],
    },
    {
      route: 'direct',
      steps: [
        { direction: 'received', method: 'INVITE' },
        { direction: 'sent', code: 486 },
        { direction: 'received', method: 'ACK' },
      ],
    },
  ]);
});

it('tracks pending calls independently, including a cancel with distinct final responses', () => {
  const { legs, partial } = buildSipPlan(
    [
      phone,
      dial,
      connected,
      release,
      node('consult', 'command', { command: 'MakeCall', callId: 'other', number: '505' }),
      node('cancel', 'command', { command: 'Cancel', callId: 'other' }),
    ],
    chain('a', 'dial', 'connected', 'consult', 'cancel', 'release', 'dial'),
  );
  expect(partial).toBe(true);
  expect(legs[1].steps.at(-1)).toMatchObject({ method: 'BYE', code: 200 });
  expect(legs[2].steps).toMatchObject([
    { direction: 'sent', method: 'INVITE' },
    { direction: 'sent', method: 'CANCEL' },
    { direction: 'received', method: 'CANCEL', code: 200 },
    { direction: 'received', method: 'INVITE', code: 487 },
    { direction: 'sent', method: 'ACK' },
  ]);
});

it('never copies credentials, URI secrets, custom labels, audio paths, payloads or DTMF values into predictions', () => {
  const plan = buildSipPlan(
    [
      node('a', 'phone', { ...phone.data, label: 'private', authId: 'private', authPassword: 'private' }),
      incoming,
      node('ring', 'command', { command: 'Ringing', filePath: '/private.mp3' }),
      answer,
      node('tones', 'command', {
        command: 'SendDTMF',
        dtmfMode: 'sip-info',
        digits: '98765',
        label: 'Send 98765',
        sipHeaders: [{ value: 'private' }],
      }),
      node('more', 'event', { event: 'DtmfReceived', expectedDigit: '98765', dtmfMode: 'rtp' }),
      node('raw', 'command', { command: 'MakeCall', targetUri: 'sip:private:secret@example.org' }),
    ],
    chain('a', 'incoming', 'ring', 'answer', 'tones', 'more', 'raw'),
  );
  expect(JSON.stringify(plan)).not.toMatch(/98765|private|secret/);
  expect(plan.legs[1].steps).toMatchObject([
    { direction: 'received', method: 'INVITE' },
    { direction: 'sent', code: 183 },
    { direction: 'sent', code: 200 },
    { direction: 'received', method: 'ACK' },
    { direction: 'sent', method: 'INFO' },
    { direction: 'received', method: 'INFO', code: 200 },
  ]);
});

const outgoing = buildSipPlan([phone, dial, connected, release], chain('a', 'dial', 'connected', 'release')).legs;

const receiver = node('b', 'phone', { dn: '402', pbxHost: 'localhost', pbxPort: '5060' });
const end = node('end', 'event', { event: 'Disconnected' });
const paired = [receiver, incoming, answer, end, phone, dial, connected, release];
const routes = [...chain('b', 'incoming', 'answer', 'end'), ...chain('a', 'dial', 'connected', 'release')];

it('interleaves the two PBX legs without collapsing packets or attaching registrations', () => {
  const { legs } = buildSipPlan(paired, routes);
  const caller = legs.find((l) => l.id === 'dial')!;
  const callee = legs.find((l) => l.id === 'incoming')!;
  expect(caller.pairedWith).toBe(callee.id);
  expect(callee.pairedWith).toBe(caller.id);
  expect(legs.filter((l) => l.kind === 'registration' && l.pairedWith)).toHaveLength(0);
  expect(sequenceRows(caller, callee).map(({ leg, step }) => [leg.local, step.method, step.code ?? 0])).toEqual([
    ['301', 'INVITE', 0],
    ['402', 'INVITE', 0],
    ['402', 'INVITE', 200],
    ['301', 'INVITE', 200],
    ['301', 'ACK', 0],
    ['402', 'ACK', 0],
    ['301', 'BYE', 0],
    ['402', 'BYE', 0],
    ['402', 'BYE', 200],
    ['301', 'BYE', 200],
  ]);
});

it('keeps nonunique and unrelated PBX legs separate', () => {
  for (const [nodes, edges] of [
    [paired.map((n) => (n === receiver ? node('b', 'phone', { dn: '402', pbxHost: 'other.example' }) : n)), routes],
    [
      paired.map((n) =>
        n === incoming ? node('incoming', 'event', { event: 'Incoming', matchMode: 'caller_number', number: '999' }) : n,
      ),
      routes,
    ],
    [
      [...paired, node('again', 'command', { command: 'MakeCall', number: '402' })],
      [...routes, ...chain('release', 'again')],
    ],
  ] satisfies [Node[], Edge[]][])
    expect(buildSipPlan(nodes, edges).legs.some((l) => l.pairedWith)).toBe(false);
});

it('uses actual PBX observation order for independent Call-IDs and rejects another incoming caller', () => {
  const { legs } = buildSipPlan(paired, routes);
  const events = [
    wire(1, 'INVITE', 'sent'),
    { ...wire(2, 'INVITE', 'received', undefined, { callId: 'b-side' }), instanceId: 'b' },
    { ...wire(3, 'INVITE', 'sent', 200, { callId: 'b-side' }), instanceId: 'b' },
    { ...wire(4, 'ACK', 'received', undefined, { callId: 'b-side' }), instanceId: 'b' },
    wire(5, 'INVITE', 'received', 200),
    wire(6, 'ACK', 'sent'),
  ];
  const matches = compareSipPlan(legs, events);
  const rows = sequenceRows(legs[3], legs[1], matches[3], matches[1]);
  expect(rows.map((r) => r.actual?.sequence).filter(Boolean)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(rows).toHaveLength(10);
  const times = new Map([
    [1, 1000],
    [2, 1200],
    [3, 1500],
    [4, 1800],
    [5, 1600],
    [6, 1800],
  ]);
  const timed = sequenceRows(legs[3], legs[1], matches[3], matches[1], times);
  expect(timed.flatMap((r) => (r.actual ? [r.actual.sequence] : []))).toEqual([1, 2, 3, 5, 4, 6]);
  expect(
    compareSipPlan(legs, [{ ...wire(1, 'INVITE', 'received', undefined, { from: '999' }), instanceId: 'b' }])[1],
  ).toBeUndefined();
});

function wire(
  sequence: number,
  method: string,
  direction: string,
  responseCode?: number,
  fields: Record<string, unknown> = {},
): LogEvent {
  return {
    instanceId: 'a',
    kind: 'sip',
    source: 'sip',
    sequence,
    timestamp: sequence,
    nodeId: '',
    level: 'info',
    message: 'private',
    sipMessage: {
      direction,
      method,
      messageType: responseCode ? 'response' : 'request',
      responseCode,
      callId: 'wire',
      cseq: 1,
      from: '301',
      to: method === 'REGISTER' ? '301' : '402',
      routeKind: 'pbx',
      ...fields,
    },
  };
}

it('attributes a rejection only to the matching transaction and never borrows evidence from other dialogs', () => {
  const [registration, call] = compareSipPlan(outgoing, [
    wire(1, 'REGISTER', 'sent', undefined, { registrationExpires: 0 }),
    wire(2, 'REGISTER', 'received', 200),
    wire(3, 'INVITE', 'sent'),
    { ...wire(4, 'INVITE', 'received', 200), instanceId: 'b' },
    wire(5, 'INVITE', 'received', 200, { callId: 'other' }),
    wire(6, 'INVITE', 'received', 200, { cseq: 2 }),
    { ...wire(7, 'INVITE', 'received', 200), source: 'action' },
    wire(8, 'INVITE', 'sent', 200),
    wire(9, 'INVITE', 'received', 486),
    wire(10, 'ACK', 'sent'),
  ]);
  expect(registration).toBeUndefined();
  expect(call?.steps).toMatchObject([{ sequence: 3 }, { sequence: 9, code: 486 }, undefined, undefined, undefined]);
});

it('keeps the initial challenge and subsequent unregister separate from the accepted registration', () => {
  const [registration] = compareSipPlan(outgoing, [
    wire(1, 'REGISTER', 'sent'),
    wire(2, 'REGISTER', 'received', 401),
    wire(3, 'REGISTER', 'sent', undefined, { cseq: 2 }),
    wire(4, 'REGISTER', 'received', 200, { cseq: 2 }),
    wire(5, 'REGISTER', 'sent', undefined, { cseq: 3, registrationContacts: [{ expires: 0 }] }),
    wire(6, 'REGISTER', 'received', 200, { cseq: 3 }),
  ]);
  const rows=sequenceRows(outgoing[0],undefined,registration);
  expect(rows.map(row=>row.actual?.sequence)).toEqual([1,2,3,4,5,6]);
  expect(rows.map(row=>row.actual?.phase)).toEqual(['initial','challenge','retry','registered','unregister','removed']);
  expect(registration?.steps.map(step=>step?.sequence)).toEqual([3,4]);
});

it.each([401,407])('shows INVITE %i, its own ACK and retry without copying secrets',code=>{
 const [,call]=compareSipPlan(outgoing,[
   wire(1,'INVITE','sent',undefined,{branch:'first'}),
   wire(2,'INVITE','received',code,{branch:'first',toTag:'challenge',raw:'private-nonce'}),
   wire(3,'ACK','sent',undefined,{branch:'unrelated',toTag:'other'}),
   wire(4,'ACK','sent',undefined,{branch:'first',toTag:'challenge'}),
   wire(5,'INVITE','sent',undefined,{cseq:2,branch:'retry',authorization:'private-authorization'}),
   wire(6,'INVITE','received',200,{cseq:2,branch:'retry'}),
   wire(7,'ACK','sent',undefined,{cseq:2}),
 ]);
 const rows=sequenceRows(outgoing[1],undefined,call);
 expect(rows.map(r=>r.actual?.sequence).filter(Boolean)).toEqual([1,2,4,5,6,7]);
 expect(rows.slice(0,4).map(r=>r.actual?.phase)).toEqual(['initial','challenge','challengeAck','retry']);
 expect(JSON.stringify(call)).not.toContain('private');
});

it('distinguishes retransmissions from repeated authentication failures and forbidden responses',()=>{
 const [reg]=compareSipPlan(outgoing,[
   wire(1,'REGISTER','sent'),wire(2,'REGISTER','received',407),wire(3,'REGISTER','received',407),
   wire(4,'REGISTER','sent',undefined,{cseq:2}),wire(5,'REGISTER','received',407,{cseq:2}),
   wire(6,'REGISTER','sent',undefined,{cseq:3}),wire(7,'REGISTER','received',403,{cseq:3}),
 ]);
 expect(sequenceRows(outgoing[0],undefined,reg).map(r=>r.actual?.phase)).toEqual(['initial','challenge','retransmit','retry','repeated','retry','forbidden']);
});

it('keeps interval negotiation, renewal, and authenticated expiry-zero requests distinct',()=>{
 const reg=(n:number,cseq:number,code?:number,extra={})=>wire(n,'REGISTER',code?'received':'sent',code,{cseq,...extra});
 const [match]=compareSipPlan(outgoing,[
  reg(1,1),reg(2,1,423,{registrationMinExpires:600}),reg(3,2),reg(4,2,200),reg(5,3),reg(6,3,200),
  reg(7,4,undefined,{registrationExpires:0}),reg(8,4,401),reg(9,5,undefined,{registrationExpires:0}),reg(10,5,200)
 ]);
 const rows=sequenceRows(outgoing[0],undefined,match);
 expect(rows.map(r=>r.actual?.phase)).toEqual(['initial','interval','intervalRetry','registered','refresh','renewed','unregister','challenge','unregisterRetry','removed']);
 expect(rows[1].actual?.minExpires).toBe(600);
});

it('keeps an ACK for another fork out of the selected dialog', () => {
  const [, call] = compareSipPlan(outgoing, [
    wire(1, 'INVITE', 'sent'),
    wire(2, 'INVITE', 'received', 200, { toTag: 'accepted' }),
    wire(3, 'ACK', 'sent', undefined, { toTag: 'other' }),
    wire(4, 'ACK', 'sent', undefined, { toTag: 'accepted' }),
    wire(5, 'BYE', 'sent', undefined, { toTag: 'accepted', cseq: 2 }),
    wire(6, 'BYE', 'received', 200, { toTag: 'accepted', cseq: 2 }),
  ]);
  expect(call?.steps.map((item) => item?.sequence)).toEqual([1, 2, 4, 5, 6]);
});

it('matches an inbound re-INVITE and its ACK on an outgoing call without assuming hold or resume', () => {
  const wait = node('wait', 'event', { event: 'ReInviteReceived' });
  const { legs, partial } = buildSipPlan([phone, dial, connected, wait, release], chain('a', 'dial', 'connected', 'wait', 'release'));
  expect(partial).toBe(false);
  const [, call] = compareSipPlan(legs, [
    wire(1, 'INVITE', 'sent'),
    wire(2, 'INVITE', 'received', 200),
    wire(3, 'ACK', 'sent'),
    wire(4, 'INVITE', 'received', undefined, { cseq: 2 }),
    wire(5, 'INVITE', 'received', undefined, { cseq: 3, inDialog: true }),
    wire(6, 'INVITE', 'sent', 200, { cseq: 3 }),
    wire(7, 'ACK', 'received', undefined, { cseq: 2 }),
    wire(8, 'ACK', 'received', undefined, { cseq: 3 }),
    wire(9, 'BYE', 'sent', undefined, { cseq: 4 }),
    wire(10, 'BYE', 'received', 200, { cseq: 4 }),
  ]);
  expect(call?.steps.map((item) => item?.sequence)).toEqual([1, 2, 3, 5, 6, 8, 9, 10]);
});

it('does not attach an incomplete second call to the previous dialog', () => {
  const { legs, partial } = buildSipPlan(
    [phone, dial, connected, node('blank', 'command', { command: 'MakeCall' }), release],
    chain('a', 'dial', 'connected', 'blank', 'release'),
  );
  expect(partial).toBe(true);
  expect(legs[1].steps.at(-1)).toMatchObject({ method: 'ACK' });
});

it('does not assign a call by method alone when the destination, route, or dialog is ambiguous', () => {
  expect(
    compareSipPlan(outgoing, [
      wire(1, 'INVITE', 'sent', undefined, { to: '503' }),
      wire(2, 'INVITE', 'sent', undefined, { routeKind: 'direct' }),
      wire(3, 'INVITE', 'sent', undefined, { inDialog: true }),
    ])[1],
  ).toBeUndefined();
  expect(
    compareSipPlan(outgoing, [wire(1, 'INVITE', 'sent'), wire(2, 'INVITE', 'sent', undefined, { callId: 'other' })])[1],
  ).toBeUndefined();
});
