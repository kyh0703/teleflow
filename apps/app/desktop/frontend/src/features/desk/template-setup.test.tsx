import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { createPoolStarter } from '@/features/scenario/builder/lib/pool-starter';
import { describeScenario } from '@/features/scenario/components/scenario-outline';
import { chooseOption } from '@/test/choose-option';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { RunSpec } from './session';
import { TemplateSetup } from './template-setup';

vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
const backend = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: backend.list,
  GetRegisterProfile: backend.get,
}));

const pbx: PbxInstanceSettings = { id: 'lab', name: 'Lab', host: 'pbx.example', port: '5060', transport: 'UDP', registerInterval: '300' };
const lab = { id: 'lab', revision: 'r1', name: 'Lab A', interval: 0, hasDefault: false, defaultAuthId: '', dnCount: 50 };

beforeEach(() => {
  backend.list.mockReset().mockResolvedValue([]);
  backend.get.mockReset();
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

function setup(role: 'uac' | 'uas', profiles = [pbx]) {
  const flow = createPoolStarter(role, undefined, [], 'en');
  const original = JSON.stringify(flow);
  const source = { id: 'blueprint', name: 'Sales', flow, legs: describeScenario(original, profiles, 'en') };
  const review = vi.fn<(spec: RunSpec) => void>();
  render(<QueryClientProvider client={new QueryClient()}><I18nProvider>
    <TemplateSetup source={source} profiles={profiles} scenarios={[]} onReview={review} />
    <button type="submit" form="bind-roles">Review run</button>
  </I18nProvider></QueryClientProvider>);
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Review run' }));
  return { review, submit, flow, original };
}

it('binds a single extension without an end DN and leaves the MakeCall template untouched', () => {
  const { review, submit, flow, original } = setup('uac');
  fireEvent.change(screen.getByLabelText('Start DN'), { target: { value: '0042' } });
  fireEvent.change(screen.getByLabelText('Destination'), { target: { value: '8000' } });
  submit();
  const [{ flow: run }] = review.mock.calls[0];
  expect(run.nodes.find(n => n.type === 'phonePool')?.data).toMatchObject({
    startDn: '0042', endDn: '0042', pbxHost: pbx.host, maxCall: 1, startPaused: true, registerAuth: false,
  });
  expect(run.nodes.find(n => n.data.command === 'MakeCall')?.data.number).toBe('8000');
  expect(JSON.stringify(flow)).toBe(original);
});

it('plans a call per assigned DN until the operator explicitly sets a different total', () => {
  const { review, submit } = setup('uac');
  fireEvent.change(screen.getByLabelText('Start DN'), { target: { value: '4000' } });
  fireEvent.change(screen.getByLabelText('End DN'), { target: { value: '4099' } });
  fireEvent.change(screen.getByLabelText('Destination'), { target: { value: '8000' } });
  submit();
  expect(review.mock.calls[0][0].flow.nodes[0].data.maxCall).toBe(100);
  fireEvent.click(screen.getByRole('button', { name: /Outbound load/ }));
  fireEvent.change(screen.getByLabelText('Max calls'), { target: { value: '500' } });
  fireEvent.change(screen.getByLabelText('End DN'), { target: { value: '4001' } });
  submit();
  expect(review.mock.calls[1][0].flow.nodes[0].data.maxCall).toBe(500);
});

it('asks for no credentials, and a duplicate keeps the REGISTER auth choice without reserving the same DN twice', async () => {
  const second = { ...pbx, name: 'Other PBX', id: 'second', host: 'other.example' };
  const { review, submit } = setup('uas', [pbx, second]);
  await chooseOption(screen.getByRole('combobox', { name: 'PBX' }), 'Lab');
  fireEvent.change(screen.getByLabelText('Start DN'), { target: { value: '5000' } });
  fireEvent.change(screen.getByLabelText('End DN'), { target: { value: '5049' } });
  expect(screen.queryByRole('button', { name: /credentials|CSV/i })).toBeNull();
  expect(document.querySelector('input[type="password"], input[type="file"]')).toBeNull();
  fireEvent.click(screen.getByRole('switch', { name: 'Use REGISTER auth' }));
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate group' }));
  const duplicate = screen.getAllByLabelText('Start DN')[1];
  expect(duplicate).toHaveValue('');
  expect(screen.getAllByRole('switch', { name: 'Use REGISTER auth' })[1]).toBeChecked();
  fireEvent.change(duplicate, { target: { value: '5049' } });
  submit();
  expect(review).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(/overlap/i);
  fireEvent.change(duplicate, { target: { value: '5100' } });
  fireEvent.click(screen.getAllByRole('switch', { name: 'Use REGISTER auth' })[1]);
  submit();
  const nodes = review.mock.calls[0][0].flow.nodes.filter(n => n.type === 'phonePool');
  expect(nodes.map(n => n.data.registerAuth)).toEqual([true, false]);
  await chooseOption(screen.getAllByRole('combobox', { name: 'PBX' })[0], 'Other PBX');
  submit();
  const moved = review.mock.calls[1][0].flow.nodes.filter(n => n.type === 'phonePool');
  expect(moved.map(n => [n.data.pbxHost, n.data.registerAuth])).toEqual([['other.example', true], ['pbx.example', false]]);
  expect(JSON.stringify(review.mock.calls[1][0])).not.toMatch(/authPassword|dnAccounts/);
});

it('turns REGISTER auth on for the groups of a workspace that has a profile and fills their DNs from it', async () => {
  backend.list.mockResolvedValue([lab]);
  backend.get.mockResolvedValue({ ...lab, accounts: [], ranges: [{ startDn: '5000', endDn: '5049' }] });
  const { review, submit } = setup('uas');
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Use REGISTER auth' })).toBeChecked());
  await chooseOption(await screen.findByRole('combobox', { name: 'Fill DNs from profile' }), '5000–5049 · 50 DNs');
  expect(screen.getByLabelText('Start DN')).toHaveValue('5000');
  expect(screen.getByLabelText('End DN')).toHaveValue('5049');
  expect(screen.getByText('Lab A covers 50 of 50 DNs')).toBeVisible();
  submit();
  expect(review.mock.calls[0][0].flow.nodes.find(n => n.type === 'phonePool')?.data).toMatchObject({
    startDn: '5000', endDn: '5049', registerAuth: true,
  });
});
