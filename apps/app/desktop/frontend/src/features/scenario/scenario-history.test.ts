import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareRestore, readScenarioHistory, recordScenarioSave } from './scenario-history';

const storage = new Map<string, string>();
const id = 'lab';

function scenario(label: string) {
  const nodes = [{ id: 'phone', type: 'phone', position: { x: 10, y: 50 }, data: { label, register: true } }];
  return { id, project_id: 'local', name: 'Lab', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    flow_data: JSON.stringify({ nodes, edges: [] }) };
}

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('isolates the same scenario ID across workspaces', async () => {
  const saved = scenario('First operator');
  recordScenarioSave(id, scenario('First plan'), saved.flow_data);
  vi.resetModules();
  const { initializeWorkspaceStorage } = await import('@/features/workspaces/storage');
  initializeWorkspaceStorage('5fb3e5d6-e9b1-422d-816e-f8f028339acf');
  const other = await import('./scenario-history');
  const otherSaved = scenario('Second operator');
  other.recordScenarioSave(id, scenario('Second plan'), otherSaved.flow_data);
  expect(readScenarioHistory(id, saved).versions.map(v => v.flow.nodes[0].data.label)).toEqual(['First operator', 'First plan']);
  expect(other.readScenarioHistory(id, otherSaved).versions.map(v => v.flow.nodes[0].data.label)).toEqual(['Second operator', 'Second plan']);
});

it('expires old revisions without renumbering or recording UI measurements', () => {
  for (let i = 0; i < 24; i++) recordScenarioSave(id, scenario(`Name ${i}`), scenario(`Name ${i + 1}`).flow_data);
  const current = scenario('Name 24');
  const measured = JSON.parse(current.flow_data);
  Object.assign(measured.nodes[0], { selected: true, measured: { width: 120, height: 50 } });
  recordScenarioSave(id, current, JSON.stringify(measured));
  const { versions } = readScenarioHistory(id, current);
  expect(versions[0]).toMatchObject({ version: 25, flow: { nodes: [{ data: { label: 'Name 24' } }] } });
  expect(versions.at(-1)).toMatchObject({ version: 6, flow: { nodes: [{ data: { label: 'Name 5' } }] } });
});

it('can restore a flow after saving an empty scenario', () => {
  const blank = { ...scenario('Blank'), flow_data: '{}' };
  recordScenarioSave(id, scenario('Front desk'), blank.flow_data);
  const restored = prepareRestore(readScenarioHistory(id, blank), 1, blank);
  expect(JSON.parse(restored).nodes[0].data.label).toBe('Front desk');
});
it('does not restore inline REGISTER credentials to a phone but preserves other live private inputs', () => {
  function phone(color: string) {
    const item = scenario('Front desk');
    const parsed = JSON.parse(item.flow_data);
    parsed.nodes[0].data = {
      label: 'Front desk', color, dn: '1000', register: true, registerAuth: true, pbxHost: 'pbx.test',
    };
    return { ...item, flow_data: JSON.stringify(parsed) };
  }

  const previous = phone('#111111');
  const current = phone('#222222');
  const live = JSON.parse(current.flow_data);
  Object.assign(live.nodes[0].data, {
    authId: 'alice', authPassword: 'private-password', tlsKeyFile: '/private-key.pem',
  });
  current.flow_data = JSON.stringify(live);
  recordScenarioSave(id, previous, current.flow_data);

  const restored = JSON.parse(prepareRestore(readScenarioHistory(id, current), 1, current));
  expect(restored.nodes[0].data).toMatchObject({ color: '#111111', tlsKeyFile: '/private-key.pem' });
  expect(restored.nodes[0].data).not.toHaveProperty('authId');
  expect(restored.nodes[0].data).not.toHaveProperty('authPassword');
});

it('preserves live pool authentication when restoring another pool-node edit', () => {
  function pool(color: string) {
    const item = scenario('Operators');
    const parsed = JSON.parse(item.flow_data);
    parsed.nodes[0].type = 'phonePool';
    parsed.nodes[0].data = { label: 'Operators', color, startDn: '2000', endDn: '2009', register: true };
    return { ...item, flow_data: JSON.stringify(parsed) };
  }

  const previous = pool('#111111');
  const current = pool('#222222');
  const live = JSON.parse(current.flow_data);
  live.nodes[0].data.authPassword = 'pool-secret';
  current.flow_data = JSON.stringify(live);
  recordScenarioSave(id, previous, current.flow_data);

  const restored = JSON.parse(prepareRestore(readScenarioHistory(id, current), 1, current));
  expect(restored.nodes[0].data).toMatchObject({ color: '#111111', authPassword: 'pool-secret' });
});

it('does not accept credentials injected into a stored revision', () => {
  const current = scenario('Current');
  recordScenarioSave(id, scenario('Old'), current.flow_data);
  const [[key, value]] = storage;
  const entries = JSON.parse(value);
  Object.assign(entries[1].flow.nodes[0].data, { authPassword: 'stale-password', sipHeaders: [{ name: 'X-Secret', value: 'secret-value' }] });
  storage.set(key, JSON.stringify(entries));
  const restored = prepareRestore(readScenarioHistory(id, current), 1, current);
  expect(JSON.parse(restored).nodes[0].data).toEqual({ label: 'Old', register: true });
});

it('preserves normal SIP targets but does not archive embedded URI credentials', () => {
  function target(uri: string) {
    const item = scenario('Outbound');
    const parsed = JSON.parse(item.flow_data);
    parsed.nodes.push({ id: 'start', type: 'command', position: { x: 220, y: 50 }, data: { command: 'MakeCall', targetUri: uri } });
    parsed.edges = [{ source: 'phone', target: 'start' }];
    return { ...item, flow_data: JSON.stringify(parsed) };
  }
  const current = target('sips:4000@pbx.test;transport=ws');
  recordScenarioSave(id, target('sip:4000:private-password@pbx.test'), current.flow_data);
  const view = readScenarioHistory(id, current);
  expect(view.versions[0].flow.nodes[1].data.targetUri).toBe('sips:4000@pbx.test;transport=ws');
  expect([...storage.values()].join('')).not.toContain('private-password');
});

it('prevents current SIP headers from following a step into a different calling route', () => {
  function call(host: string) {
    const item = scenario('Caller');
    const parsed = JSON.parse(item.flow_data);
    parsed.nodes[0].data.pbxHost = host;
    parsed.nodes.push({ id: 'start', type: 'command', position: { x: 220, y: 50 }, data: {
      command: 'MakeCall', number: '3000', sipHeaders: [{ name: 'X-Account', value: 'private-value' }],
    } });
    parsed.edges = [{ source: 'phone', target: 'start' }];
    return { ...item, flow_data: JSON.stringify(parsed) };
  }
  const current = call('new.test');
  recordScenarioSave(id, call('old.test'), current.flow_data);
  const view = readScenarioHistory(id, current);
  expect(() => prepareRestore(view, 1, current)).toThrow('inputs');
});

it('strips materialized account and dial fields from restored reusable templates', () => {
  function template(label: string) {
    const item = scenario(label);
    const parsed = JSON.parse(item.flow_data);
    parsed.nodes[0].type = 'phonePool';
    Object.assign(parsed.nodes[0].data, { template: true, poolRole: 'uac', authPassword: 'not-for-template', pbxHost: 'old.test' });
    parsed.nodes.push({ id: 'step', type: 'command', position: { x: 240, y: 50 }, data: { command: 'MakeCall', number: '3100' } });
    parsed.edges = [{ source: 'phone', target: 'step' }];
    return { ...item, flow_data: JSON.stringify(parsed) };
  }
  const current = template('Current');
  recordScenarioSave(id, template('Original'), current.flow_data);
  const restored = JSON.parse(prepareRestore(readScenarioHistory(id, current), 1, current));
  expect(restored.nodes[0].data).toEqual({ label: 'Original', poolRole: 'uac', template: true });
  expect(restored.nodes[1].data).toEqual({ command: 'MakeCall' });
});

it('restores a historical PBX without restoring current phone credentials', () => {
  function bound(host: string) {
    const item = scenario('Front desk');
    const parsed = JSON.parse(item.flow_data);
    Object.assign(parsed.nodes[0].data, { registerAuth: true, authPassword: 'secret-value', pbxHost: host });
    return { ...item, flow_data: JSON.stringify(parsed) };
  }
  const current = bound('new.test');
  recordScenarioSave(id, bound('old.test'), current.flow_data);

  const restored = JSON.parse(prepareRestore(readScenarioHistory(id, current), 1, current));
  expect(restored.nodes[0].data.pbxHost).toBe('old.test');
  expect(restored.nodes[0].data).not.toHaveProperty('authPassword');
});
