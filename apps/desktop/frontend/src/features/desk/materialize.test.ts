import type { Edge, Node } from '@xyflow/react';
import { expect, it } from 'vitest';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { materialize, type RoleBinding } from './materialize';

const profile: PbxInstanceSettings = {
  id: 'lab', name: 'Lab', host: 'pbx.example', port: '', transport: 'WS', wsPath: '/sip', registerInterval: '180',
};
const caller: RoleBinding = {
  id: 'a', scenarioId: 'example', rootId: 'out', label: 'Sales', profileId: 'lab',
  group: { startDn: '0007', endDn: '0007', authPassword: 'current' },
  target: '+1202', registerCps: '5', startPaused: true,
  load: { cps: '2', concurrencyCall: '1', maxCall: '8', continueOnCallFailure: true },
};

function node(id: string, type: string, data: Node['data']): Node {
  return { id, type, position: { x: 4, y: 8 }, data: { label: id, ...data } };
}

function link(source: string, target: string): Edge {
  return { id: `${source}-${target}`, source, target };
}

function scenario() {
  const nodes = [
    node('in', 'phonePool', { poolRole: 'uas', template: true, color: 'red' }),
    node('incoming', 'event', { event: 'Incoming', matchMode: 'caller_number', number: '007' }),
    node('reject', 'command', { command: 'Reject', responseCode: 486 }),
    node('end', 'command', { command: 'Release' }),
    node('out', 'phonePool', { poolRole: 'uac', template: true, color: 'blue', codecs: ['PCMA'] }),
    node('dial', 'command', {
      command: 'MakeCall', timeout: 17100, sipInstanceId: 'out', sipHeaders: [{ name: 'X-Case', value: 'sales' }],
    }),
    node('connected', 'event', { event: 'Connected', timeout: 21000 }),
    node('failed', 'command', { command: 'Cancel', timeout: 3000 }),
    node('other', 'phone', { authPassword: 'unrelated-secret' }),
  ];
  const edges: Edge[] = [
    link('in', 'incoming'), link('incoming', 'reject'), link('out', 'dial'), link('dial', 'connected'),
    link('connected', 'end'), { ...link('connected', 'failed'), sourceHandle: 'failure', data: { branchType: 'failure' } },
  ];
  return { nodes, edges };
}

function run(bindings: RoleBinding[], source = scenario(), profiles = [profile]) {
  return materialize(bindings, new Map([['example', source]]), profiles, 'en');
}

it('registers one DN and dials the run target without importing saved endpoints, credentials or unrelated steps', () => {
  const source = scenario();
  const root = source.nodes.find(n => n.id === 'out')!;
  Object.assign(root.data, {
    authPassword: 'stale-secret', pbxHost: 'stale.example', localPort: '7000',
    dispatch: { peerId: 'in' }, managedReceiver: true, dnAccounts: [{ password: 'stale-row' }],
  });
  const dial = source.nodes.find(n => n.id === 'dial')!;
  Object.assign(dial.data, { targetUri: 'sip:old@stale.example', authPassword: 'stale-step', number: '999' });
  dial.data['__proto__'] = { password: 'inherited-secret' };
  const binding = { ...caller, load: { ...caller.load, register: false, authPassword: 'stale-load', dispatch: {} } };
  const { nodes, edges } = run([binding], source);
  const pool = nodes.find(n => n.type === 'phonePool')!;
  expect(pool.data).toMatchObject({
    label: 'Sales', poolRole: 'uac', color: 'blue', codecs: ['PCMA'], startDn: '0007', endDn: '0007',
    pbxInstanceId: 'lab', pbxHost: 'pbx.example', pbxPort: '80', pbxTransport: 'WS', wsPath: '/sip',
    registerIntervalSeconds: 180, register: true, registerCps: 5, registerAuth: true, authPassword: 'current',
    startPaused: true, cps: 2, concurrencyCall: 1, maxCall: 8, continueOnCallFailure: true,
  });
  for (const key of ['template', 'dispatch', 'managedReceiver', 'localPort', 'dnAccounts']) expect(pool.data).not.toHaveProperty(key);
  const call = nodes.find(n => n.data.command === 'MakeCall')!;
  expect(call.data).toMatchObject({ number: '+1202', timeout: 17100, sipInstanceId: pool.id });
  expect(call.data).not.toHaveProperty('targetUri');
  expect(call.data.password).toBeUndefined();
  expect(JSON.stringify({ nodes, edges })).not.toMatch(/stale|unrelated|inherited-secret|Incoming|Reject/);
  expect(root.data).toMatchObject({ template: true, authPassword: 'stale-secret' });
  expect(dial.data).toMatchObject({ number: '999', sipInstanceId: 'out' });
});

it('registers the whole padded UAS range with its own CSV and preserves caller filters without adding load', () => {
  const dnAccounts = [
    { dn: '0099', authId: 'alex', password: 'first' }, { dn: '0100', authId: 'lee', password: 'second' },
  ];
  const group = { startDn: '0099', endDn: '0100', authPassword: '', dnAccounts };
  const { nodes } = run([{ ...caller, rootId: 'in', group, target: '', load: { cps: 0 }, startPaused: false }]);
  const pool = nodes.find(n => n.type === 'phonePool')!;
  expect(pool.data).toMatchObject({
    poolRole: 'uas', startDn: '0099', endDn: '0100', register: true, registerAuth: true, dnAccounts, startPaused: false,
  });
  for (const key of ['authPassword', 'cps', 'concurrencyCall', 'maxCall', 'loadPlan', 'dispatch', 'managedReceiver']) {
    expect(pool.data).not.toHaveProperty(key);
  }
  expect(nodes.find(n => n.data.event === 'Incoming')?.data).toMatchObject({ matchMode: 'caller_number', number: '007' });
  expect(nodes.find(n => n.data.command === 'Reject')?.data.responseCode).toBe(486);
  dnAccounts[0].password = 'edited';
  expect(pool.data.dnAccounts).toMatchObject([{ password: 'first' }, { password: 'second' }]);
});

it('isolates duplicated branches, step references and editable settings with stable IDs regardless of group order', () => {
  const source = scenario();
  const step = source.nodes.find(n => n.id === 'end')!;
  Object.assign(step.data, { afterSignalNodeId: 'connected', afterDtmfNodeId: 'dial' });
  const group = { startDn: '7', endDn: '8', authPassword: '' };
  const load = { cps: 2, concurrencyCall: 2, maxCall: 5, loadPlan: { stages: [{ cps: 2, concurrent: 2, seconds: 10 }] } };
  const other = { ...caller, id: 'b', label: 'Support', target: '*81#', group, load };
  const { nodes, edges } = run([caller, other], source);
  const reversed = run([other, caller], source);
  const byId = new Map(nodes.map(n => [n.id, n]));
  expect(byId.size).toBe(nodes.length);
  expect(new Set(edges.map(e => e.id)).size).toBe(edges.length);
  function next(id: string, failure = false) {
    const edge = edges.find(e => e.source === id && (e.data?.branchType === 'failure') === failure)!;
    return byId.get(edge.target)!;
  }
  for (const binding of [caller, other]) {
    const root = nodes.find(n => n.data.label === binding.label)!;
    expect(reversed.nodes.find(n => n.data.label === binding.label)?.id).toBe(root.id);
    const dial = next(root.id);
    expect(dial.data).toMatchObject({ number: binding.target, sipInstanceId: root.id });
    const connected = next(dial.id);
    expect(next(connected.id, true).data).toMatchObject({ command: 'Cancel', timeout: 3000 });
    expect(next(connected.id).data).toMatchObject({ command: 'Release', afterSignalNodeId: connected.id, afterDtmfNodeId: dial.id });
  }
  const support = nodes.find(n => n.data.label === 'Support')!;
  expect(support.data).toMatchObject({ ...load, registerAuth: false });
  expect(support.data).not.toHaveProperty('authPassword');
  const headers = nodes.filter(n => n.data.command === 'MakeCall').map(n => n.data.sipHeaders as { value: string }[]);
  headers[0][0].value = 'changed';
  expect(headers[1][0].value).toBe('sales');
  expect(source.nodes.find(n => n.id === 'dial')?.data.sipHeaders).toMatchObject([{ value: 'sales' }]);
});

it.each([
  { registerCps: '1001' }, { registerCps: '1.5' }, { target: 'sip:200@pbx.example' }, { target: '' },
  { group: { ...caller.group, endDn: '8' } }, { group: { ...caller.group, authPassword: '\n' } },
  { group: { ...caller.group, authPassword: '', dnAccounts: [] } }, { load: { ...caller.load, cps: '1.5' } },
  { load: { ...caller.load, maxCall: 100001 } }, { load: { ...caller.load, concurrencyCall: 2 } },
  { load: { ...caller.load, loadPlan: { stages: [{ seconds: 1, cps: 1, concurrent: 2 }] } } },
  { load: { ...caller.load, loadPlan: { repeat: true } } },
  { profileId: 'missing' }, { scenarioId: 'missing' }, { rootId: 'other' }, { id: '__proto__' },
])('identifies the affected group for invalid inputs: %o', patch => {
  expect(() => run([{ ...caller, ...patch }])).toThrow(/Sales/);
});

it('refuses duplicate group IDs, overlapping DNs and invalid or redundant registrars', () => {
  const second = { ...caller, rootId: 'in', group: { ...caller.group, startDn: '0001' } };
  expect(() => run([caller, second])).toThrow(/group/i);
  expect(() => run([caller, { ...second, id: 'b' }])).toThrow(/overlap/i);
  expect(() => run([caller], scenario(), [{ ...profile, registrationPolicy: 'dual' }])).toThrow(/PBX/i);
  expect(() => run([caller], scenario(), [{ ...profile, port: '65536' }])).toThrow(/PBX/i);
});

it('rejects foreign references, shared steps, missing nodes and credentials in SIP headers', () => {
  const source = scenario();
  const dial = source.nodes.find(n => n.id === 'dial')!;
  dial.data.afterSignalNodeId = 'incoming';
  expect(() => run([caller], source)).toThrow(/Sales/);
  delete dial.data.afterSignalNodeId;
  source.edges.push(link('incoming', 'connected'));
  expect(() => run([caller], source)).toThrow(/Sales/);
  source.edges.pop();
  source.edges.push(link('end', 'unknown'));
  expect(() => run([caller], source)).toThrow(/Sales/);
  source.edges.pop();
  dial.data.sipHeaders = [{ name: 'Authorization', value: 'private' }];
  expect(() => run([caller], source)).toThrow(/Sales/);
});

it('does not turn an existing concrete pool into a template and localizes the error', () => {
  const source = scenario();
  delete source.nodes.find(n => n.id === 'out')!.data.template;
  expect(() => materialize([caller], new Map([['example', source]]), [profile], 'ko')).toThrow(/Sales.*[가-힣]/);
});
