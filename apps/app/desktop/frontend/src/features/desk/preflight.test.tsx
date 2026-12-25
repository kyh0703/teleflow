import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pinRegisterProfile } from '@/features/register-profiles/overlay-store';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { formatMessage, getTranslations } from '@/lib/i18n/messages';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { DeskResources } from '../../../bindings/teleflow/internal/adapters/wails/binding/models';
import type { PBXProbeProfile, PBXProbeResult } from '../../../bindings/teleflow/internal/adapters/sip/diago/models';
import { compose, defaults } from './plan';
import type { RunSpec } from './session';
import { DeskPreflight } from './preflight';

const { probe, local } = vi.hoisted(() => ({
  probe: vi.fn<(profile: PBXProbeProfile) => Promise<PBXProbeResult>>(),
  local: vi.fn<() => Promise<DeskResources>>(),
}));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  CheckPbxConnection: probe, PreflightDesk: local,
}));
vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
const vault = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: vault.list,
  GetRegisterProfile: vault.get,
}));

const pbx: PbxInstanceSettings = {
  id: 'lab', name: 'Lab', host: '127.0.0.1', port: '5060', transport: 'UDP', registerInterval: '300',
};
const capacity = { access: 'allowed', limitFD: 512, availableFD: 490 };
const errors = getTranslations('en').registerProfiles.errors;
const lab = { id: 'lab', revision: 'r1', name: 'Lab A', interval: 0, hasDefault: false, defaultAuthId: '', dnCount: 90 };

beforeEach(() => {
  probe.mockReset().mockResolvedValue({ status: 'responded', code: 405, elapsedMs: 3 });
  local.mockReset().mockResolvedValue(capacity);
  vault.list.mockReset().mockResolvedValue([]);
  vault.get.mockReset();
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

afterEach(() => vi.unstubAllGlobals());

function Review({ flow, scenarioId }: { flow: RunSpec['flow']; scenarioId?: string }) {
  const [ready, setReady] = useState(false);
  return <I18nProvider><form>
    <DeskPreflight flow={flow} scenarioId={scenarioId} onReady={setReady} />
    <button disabled={!ready}>Register</button>
  </form></I18nProvider>;
}

const register = () => screen.getByRole('button', { name: 'Register' });
const options = () => screen.getByRole('button', { name: /Send OPTIONS/ });

it('checks one shared PBX only on request, omits credentials and retains evidence when pausing', async () => {
  const setup = defaults('load');
  setup.match.target = '8000';
  const flow = compose(setup, { ...pbx, host: 'sip.example', transport: 'WSS', port: '', wsPath: '/sip',
    tlsCertFile: '/local/cert.pem', tlsKeyFile: '/local/key.pem', natBindIp: '127.0.0.1' });
  const view = render(<Review flow={flow} />);
  await waitFor(() => expect(register()).toBeEnabled());
  expect(screen.getByText(/REGISTER/)).toBeVisible();
  expect(probe).not.toHaveBeenCalled();
  fireEvent.click(options());
  expect(await screen.findByText(/SIP 405/)).toBeVisible();
  expect(register()).toBeEnabled();
  expect(probe).toHaveBeenCalledWith({ host: 'sip.example', port: 443, transport: 'WSS', wsPath: '/sip',
    tlsCertFile: '/local/cert.pem', tlsKeyFile: '/local/key.pem', natBindIp: '127.0.0.1' });
  expect(document.body.textContent).not.toMatch(/key\.pem/);
  view.rerender(<Review flow={{ ...flow, nodes: flow.nodes.map(n => n.id === 'caller'
    ? { ...n, data: { ...n.data, startPaused: !n.data.startPaused } } : n) }} />);
  expect(screen.getByText(/SIP 405/)).toBeVisible();
  expect(probe).toHaveBeenCalledTimes(1);
  expect(register()).toBeEnabled();
});

it('separates routes and ignores late results for a replaced PBX', async () => {
  const pending = Promise.withResolvers<PBXProbeResult>();
  probe.mockReturnValueOnce(pending.promise);
  const setup = defaults('load');
  setup.match.target = '8000';
  const flow = compose(setup, pbx);
  flow.nodes.find(n => n.id === 'receiver')!.data.pbxHost = 'second.example';
  const view = render(<Review flow={flow} />);
  await waitFor(() => expect(register()).toBeEnabled());
  expect(screen.getAllByRole('button', { name: /Send OPTIONS/ })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: /Send OPTIONS.*second.example/ }));
  expect(register()).toBeDisabled();
  view.rerender(<Review flow={compose(defaults('basic'), pbx)} />);
  pending.resolve({ status: 'license', code: 0, elapsedMs: 0 });
  await waitFor(() => expect(register()).toBeEnabled());
  expect(screen.queryByText(/License required/)).not.toBeInTheDocument();
  expect(probe).toHaveBeenCalledTimes(1);
});

it('compares the peak stage including both local media legs against free descriptors, not the process limit', async () => {
  const setup = defaults('stress');
  setup.match = { mode: 'sequential', target: '' };
  local.mockResolvedValue({ ...capacity, availableFD: 300 });
  render(<Review flow={compose(setup, pbx)} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/concurrency/i);
  expect(register()).toBeDisabled();
  expect(options()).toBeDisabled();
});

it('does not reserve RTP or one UDP socket per DN for a registration-only pool', async () => {
  local.mockResolvedValue({ ...capacity, availableFD: 20 });
  render(<Review flow={compose(defaults('register'), pbx)} />);
  await waitFor(() => expect(register()).toBeEnabled());
  expect(screen.getByText(/100 registrations/i)).toBeVisible();
  expect(probe).not.toHaveBeenCalled();
});

it.each(['production', 'license'])('blocks tests and probes when local access is %s', async access => {
  local.mockResolvedValue({ ...capacity, access });
  render(<Review flow={compose(defaults('basic'), pbx)} />);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(register()).toBeDisabled();
  expect(options()).toBeDisabled();
});

it('blocks malformed PBX endpoints without showing or probing them', () => {
  render(<Review flow={compose(defaults('basic'), { ...pbx, host: 'hidden:password@host' })} />);
  expect(screen.getByRole('alert')).toBeVisible();
  expect(register()).toBeDisabled();
  expect(document.body.textContent).not.toContain('hidden:password');
  expect(probe).not.toHaveBeenCalled();
});

it('blocks an invalid manual start on a registration-only group', () => {
  const flow = compose(defaults('register'), pbx);
  flow.nodes[0].data.startPaused = true;
  render(<Review flow={flow} />);
  expect(screen.getByRole('alert')).toBeVisible();
  expect(register()).toBeDisabled();
});

it('stops all probes after license denial and requires a new permission check', async () => {
  const setup = defaults('load');
  setup.match.target = '8000';
  const flow = compose(setup, pbx);
  flow.nodes.find(n => n.id === 'receiver')!.data.pbxHost = 'second.example';
  probe.mockResolvedValue({ status: 'license', code: 0, elapsedMs: 0 });
  render(<Review flow={flow} />);
  await waitFor(() => expect(register()).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: /Send OPTIONS.*second.example/ }));
  expect(await screen.findByText('License required')).toBeVisible();
  const first = screen.getByRole('button', { name: /Send OPTIONS.*127.0.0.1/ });
  expect(first).toBeDisabled();
  expect(register()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Recheck local resources' }));
  await waitFor(() => expect(first).toBeEnabled());
  expect(probe).toHaveBeenCalledTimes(1);
});

it('blocks a zero registration rate before probing', async () => {
  const setup = defaults('register');
  setup.registerCps = '0';
  render(<Review flow={compose(setup, pbx)} />);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(register()).toBeDisabled();
  expect(probe).not.toHaveBeenCalled();
});

it('does not present a successful local snapshot until a failed permission check is retried', async () => {
  local.mockRejectedValueOnce(new Error('private-path'));
  render(<Review flow={compose(defaults('basic'), pbx)} />);
  expect(await screen.findByRole('alert')).not.toHaveTextContent('private-path');
  expect(register()).toBeDisabled();
  expect(options()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Recheck local resources' }));
  await waitFor(() => expect(register()).toBeEnabled());
  expect(probe).not.toHaveBeenCalled();
});

it('counts independent listening lines even without a local caller', async () => {
  const setup = defaults('load');
  setup.match = { mode: 'listen', target: '' };
  local.mockResolvedValue({ ...capacity, availableFD: 160 });
  render(<Review flow={compose(setup, pbx)} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/listening lines/i);
  expect(register()).toBeDisabled();
});

it('blocks the start and names the DNs of an auth group that the applied profile does not cover', async () => {
  vault.list.mockResolvedValue([lab]);
  vault.get.mockResolvedValue({ ...lab, accounts: [], ranges: [{ startDn: '4000', endDn: '4089' }] });
  render(<Review flow={compose(defaults('register', true), pbx)} />);
  const dns = '4090, 4091, 4092, 4093, 4094, 4095, 4096, 4097, 4098, 4099';
  expect(await screen.findByRole('alert')).toHaveTextContent(formatMessage(errors.unmatched, { dns }));
  expect(screen.getByRole('region', { name: 'Preflight' })).toHaveTextContent('Lab A');
  expect(register()).toBeDisabled();
});

it('names at most 20 uncovered DNs across groups and counts the rest', async () => {
  vault.list.mockResolvedValue([lab]);
  vault.get.mockResolvedValue({ ...lab, accounts: [{ dn: '5000', authId: '' }], ranges: [] });
  const setup = defaults('load', true);
  setup.match = { mode: 'sequential', target: '' };
  setup.caller.endDn = '4014';
  setup.receiver.endDn = '5014';
  setup.load.concurrencyCall = 10;
  render(<Review flow={compose(setup, pbx)} />);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('4000, 4001, 4002');
  expect(alert).toHaveTextContent('4014, 5001, 5002, 5003, 5004, 5005 (+9)');
  expect(alert).not.toHaveTextContent('5006');
  expect(register()).toBeDisabled();
});

it('passes when the applied profile has an account for every DN of the groups that use auth', async () => {
  vault.list.mockResolvedValue([lab]);
  vault.get.mockResolvedValue({ ...lab, accounts: [], ranges: [{ startDn: '4000', endDn: '4099' }] });
  const setup = defaults('load', true);
  setup.match.target = '8000';
  setup.receiver.registerAuth = false;
  render(<Review flow={compose(setup, pbx)} />);
  await waitFor(() => expect(register()).toBeEnabled());
  expect(screen.getByRole('region', { name: 'Preflight' })).toHaveTextContent(/Lab A.*100 DNs/);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('blocks an auth group when no REGISTER profile applies', async () => {
  vault.list.mockResolvedValue([lab, { ...lab, id: 'uat', name: 'UAT' }]);
  render(<Review flow={compose(defaults('register', true), pbx)} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(errors.required);
  expect(register()).toBeDisabled();
  expect(vault.get).not.toHaveBeenCalled();
});

it('blocks an auth group while the profile store cannot be read', async () => {
  vault.list.mockRejectedValue(new Error('register_profile_unavailable'));
  render(<Review flow={compose(defaults('register', true), pbx)} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(errors.unavailable);
  expect(register()).toBeDisabled();
});

it('passes without a profile when no group uses REGISTER auth', async () => {
  render(<Review flow={compose(defaults('register'), pbx)} />);
  await waitFor(() => expect(register()).toBeEnabled());
  expect(screen.queryByText(/REGISTER profile/)).toBeNull();
  expect(vault.list).not.toHaveBeenCalled();
});

it('checks the profile pinned to the saved scenario rather than the only other candidate', async () => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  pinRegisterProfile('scenario-1', 'uat');
  vault.list.mockResolvedValue([lab, { ...lab, id: 'uat', name: 'UAT' }]);
  vault.get.mockImplementation(async (_workspace: string, id: string) => ({
    ...lab, id, name: id === 'uat' ? 'UAT' : 'Lab A', accounts: [],
    ranges: id === 'uat' ? [{ startDn: '4000', endDn: '4099' }] : [],
  }));
  render(<Review flow={compose(defaults('register', true), pbx)} scenarioId="scenario-1" />);
  await waitFor(() => expect(register()).toBeEnabled());
  expect(screen.getByRole('region', { name: 'Preflight' })).toHaveTextContent('UAT');
  expect(vault.get).toHaveBeenCalledWith('workspace-a', 'uat');
});

it.each(['timeout', 'invalid', 'license'])('reports unavailable capacity separately from an OPTIONS %s', async status => {
  local.mockResolvedValue({ ...capacity, availableFD: null, limitFD: 0, access: 'unverified' });
  probe.mockResolvedValue({ status, code: 0, elapsedMs: 10 });
  render(<Review flow={compose(defaults('basic'), pbx)} />);
  await waitFor(() => expect(register()).toBeEnabled());
  expect(screen.getByText(/unknown/i)).toBeVisible();
  fireEvent.click(options());
  await screen.findByText(/No OPTIONS response|Invalid settings|License required/);
  if (status === 'timeout') expect(register()).toBeEnabled();
  else expect(register()).toBeDisabled();
});
