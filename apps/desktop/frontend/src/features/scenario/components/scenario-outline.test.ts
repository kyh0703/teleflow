import { expect, it } from 'vitest';
import { describeScenario } from './scenario-outline';

function outline(start: Record<string, unknown>, steps: Record<string,unknown>[], type = 'phone') {
  const nodes = [{ id: 'origin', type, data: start }, ...steps.map((data, i) => ({ id: String(i), type: data.command ? 'command' : 'event', data }))];
  const edges = steps.map((_, i) => ({ source: nodes[i].id, target: String(i) }));
  return describeScenario(JSON.stringify({ nodes: nodes.reverse(), edges }), [], 'en');
}

it('follows the actual dial path without showing credentials, DTMF or paths', () => {
  const [leg] = outline({ dn: '4000', pbxHost: 'lab.test', pbxPort: '5060', authPassword: 'secret', codecs: ['PCMA'] }, [
    { command: 'MakeCall', number: '5000' }, { event: 'CONNECTED' }, { command: 'SendDTMF', digits: 'secret' },
    { command: 'PlayAudio', playbackMode: 'loop', filePath: '/secret/test.wav', timeout: 28800000, measureRtp: true }, { command: 'Release' },
  ]);
  expect(leg.origin).toBe('4000');
  expect(leg.destination).toBe('5000');
  expect(leg.steps).toEqual(['MakeCall', 'Connected', 'SendDTMF', 'PlayAudio', 'Release']);
  const text = JSON.stringify(leg);
  for (const detail of ['PCMA', 'test.wav', '8 h', 'lab.test:5060', 'RTP']) expect(text).toContain(detail);
  expect(text).not.toContain('secret');
});

it('shows the first stage, time limit and automatic stop thresholds rather than stale fixed limits', () => {
  const [pool] = outline({ startDn: '4000', endDn: '4099', cps: 10, concurrencyCall: 3, maxCall: 500,
    loadPlan: { repeat: true, durationSeconds: 120, stages: [{ seconds: 15, cps: 5, concurrent: 30 }], minAsr: 98 } }, [{command: 'MakeCall', number: '5000'}], 'phonePool');
  expect(pool.origin).toBe('4000–4099');
  expect(JSON.stringify(pool)).toContain('5 CPS');
  expect(JSON.stringify(pool)).not.toContain('10 CPS');
  expect(JSON.stringify(pool)).toContain('98%');
  expect(JSON.stringify(pool)).toContain('500');
});

it('summarizes the template behavior without inventing an endpoint, target, registration or load', () => {
  const [leg] = outline({ poolRole: 'uac', template: true, label: 'Sales', pbxHost: 'old.test', startDn: '4000', endDn: '4009' }, [
    { command: 'MakeCall', number: '8000' }, { event: 'Connected' }, { event: 'Timeout', timeout: 2500 }, { command: 'Release' },
  ], 'phonePool');
  expect(leg).toMatchObject({ template: true, inbound: false, registered: false, steps: ['MakeCall', 'Connected', 'Timeout', 'Release'] });
  const summary = JSON.stringify(leg);
  for (const detail of ['Sales', 'UAC', '2.5 s']) expect(summary).toContain(detail);
  expect(summary).not.toMatch(/old\.test|4000|8000|CPS|Max calls|Load profile|Automatic start|PCMU/);
  const [receiver] = outline({ poolRole: 'uas', template: true, codecs: ['PCMA'] }, [
    { event: 'Incoming' }, { command: 'Answer' }, { event: 'Disconnected', waitForPeerHangup: true },
  ], 'phonePool');
  expect(receiver).toMatchObject({ template: true, inbound: true, registered: false });
  expect(receiver.facts.flat().join(' ')).toMatch(/UAS.*PCMA.*BYE/);
});

it('still describes the receiving role while its Incoming step is disconnected', () => {
  const [draft] = outline({ poolRole: 'uas', template: true, label: 'Helpdesk' }, [], 'phonePool');
  expect(draft).toMatchObject({ template: true, inbound: true, steps: [], dialed: false, registered: false });
  expect(draft.facts.flat().join(' ')).toContain('Helpdesk');
});

it('describes UAS manual reception without presenting it as a fixed load', () => {
  const [pool] = outline({ poolRole: 'uas', startPaused: true, startDn: '5000', endDn: '5009', pbxHost: 'lab.test' }, [
    { event: 'Incoming' }, { command: 'Answer' }, { event: 'Disconnected', waitForPeerHangup: true },
  ], 'phonePool');
  expect(pool.registered).toBe(true);
  const facts = pool.facts.flat().join(' ');
  expect(facts).toMatch(/UAS/);
  expect(facts).toMatch(/manual/i);
  expect(facts).not.toMatch(/CPS|Max calls|Load profile/);
});

it('distinguishes dual registration from call forwarding and peer-controlled hangup', () => {
  const [leg] = outline({ dn: '100', register: true, registrationPolicy: 'dual', secondaryHost: 'backup.test', secondaryPort: 5060,
    pbxHost: 'primary.test', pbxTransport: 'UDP', pbxPort: '5060', secondaryRegisterIntervalSeconds: 300, manualFailback: true }, [
    { event: 'Incoming', number: '200' }, {command:'Answer'}, { event: 'Disconnected', waitForPeerHangup: true, measureRtp: true },
  ]);
  expect(leg.origin).toBe('200');
  expect(leg.destination).toBe('100');
  for (const detail of ['primary.test:5060', 'backup.test:5060', 'Dual', 'Manual', 'BYE']) expect(JSON.stringify(leg)).toContain(detail);
});

it('keeps both sides of a loopback call distinct from a PBX and ignores unlinked drafts', () => {
  const [leg, receiver] = describeScenario(JSON.stringify({ nodes: [
    { id:'t', type:'trunk', data:{ani:'100',loopbackPeerId:'peer'} }, {id:'c',type:'command',data:{command:'MakeCall',number:'200'}},
    { id:'unused',type:'command',data:{command:'MakeCall',number:'9999'} },
    { id:'peer',type:'trunk',data:{pbxHost:'127.0.0.1'} }, {id:'in',type:'event',data:{event:'Incoming'}},
  ],edges:[{source:'t',target:'c'},{source:'peer',target:'in'}] }), [], 'en');
  expect(leg.via).toBe('Loopback');
  expect(receiver).toMatchObject({via:'Loopback',origin:'100',destination:'200'});
  expect(JSON.stringify(receiver)).not.toContain('PBX');
  expect(JSON.stringify(leg)).not.toContain('9999');
});
