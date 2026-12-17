import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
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

const pbx: PbxInstanceSettings = {
  id: 'lab', name: 'Lab', host: '127.0.0.1', port: '5060', transport: 'UDP', registerInterval: '300',
};
const capacity = { access: 'allowed', limitFD: 512, availableFD: 490 };

beforeEach(() => {
  probe.mockReset().mockResolvedValue({ status: 'responded', code: 405, elapsedMs: 3 });
  local.mockReset().mockResolvedValue(capacity);
});

function Review({ flow }: { flow: RunSpec['flow'] }) {
  const [ready, setReady] = useState(false);
  return <I18nProvider><form>
    <DeskPreflight flow={flow} onReady={setReady} />
    <button disabled={!ready}>Register</button>
  </form></I18nProvider>;
}

const register = () => screen.getByRole('button', { name: 'Register' });
const options = () => screen.getByRole('button', { name: /Send OPTIONS/ });

it('checks one shared PBX only on request, omits credentials and retains evidence when pausing', async () => {
  const setup = defaults('load');
  setup.match.target = '8000';
  setup.caller.authPassword = 'private-password';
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
  expect(document.body.textContent).not.toMatch(/private-password|key.pem/);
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
