import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { createPoolStarter } from '@/features/scenario/builder/lib/pool-starter';
import { describeScenario } from '@/features/scenario/components/scenario-outline';
import { chooseOption } from '@/test/choose-option';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { FlowSetup } from './configurations';
import type { RunSpec } from './session';
import { TemplateSetup } from './template-setup';

vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

const pbx: PbxInstanceSettings = { id: 'lab', name: 'Lab', host: 'pbx.example', port: '5060', transport: 'UDP', registerInterval: '300' };

function setup(role: 'uac' | 'uas', profiles = [pbx], registerAuth = false) {
  const flow = createPoolStarter(role, undefined, [], 'en');
  const original = JSON.stringify(flow);
  const source = { id: 'blueprint', name: 'Sales', flow, legs: describeScenario(original, profiles, 'en') };
  const review = vi.fn<(spec: RunSpec) => void>();
  const save = vi.fn<(setup: FlowSetup) => void>();
  const client = new QueryClient();
  const desk = (auth: boolean) => <QueryClientProvider client={client}><I18nProvider>
    <TemplateSetup source={source} profiles={profiles} scenarios={[]} registerAuth={auth} onReview={review} onSave={save} />
    <button type="submit" form="bind-roles">Review run</button>
  </I18nProvider></QueryClientProvider>;
  const view = render(desk(registerAuth));
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Review run' }));
  return { review, save, submit, flow, original, setRegisterAuth: (auth: boolean) => view.rerender(desk(auth)) };
}

it('binds a single extension without an end DN and leaves the MakeCall template untouched', () => {
  const { review, submit, flow, original } = setup('uac');
  fireEvent.change(screen.getByLabelText('Start DN'), { target: { value: '0042' } });
  fireEvent.change(screen.getByLabelText('Destination'), { target: { value: '8000' } });
  submit();
  const [{ flow: run, registerScenarioId }] = review.mock.calls[0];
  expect(registerScenarioId).toBe('desk');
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

it('asks each group for its PBX and DNs only and applies the desk REGISTER setting to all of them, duplicates included', async () => {
  const second = { ...pbx, name: 'Other PBX', id: 'second', host: 'other.example' };
  const { review, submit } = setup('uas', [pbx, second], true);
  await chooseOption(screen.getByRole('combobox', { name: 'PBX' }), 'Lab');
  fireEvent.change(screen.getByLabelText('Start DN'), { target: { value: '5000' } });
  fireEvent.change(screen.getByLabelText('End DN'), { target: { value: '5049' } });
  expect(screen.getAllByRole('switch').map(control => control.closest('label')?.textContent)).toEqual(['Start manually after registration']);
  expect(screen.getAllByRole('combobox').map(control => control.getAttribute('aria-label'))).toEqual(['PBX']);
  expect(screen.queryByRole('status')).toBeNull();
  expect(document.querySelector('input[type="password"], input[type="file"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate group' }));
  const duplicate = screen.getAllByLabelText('Start DN')[1];
  expect(duplicate).toHaveValue('');
  fireEvent.change(duplicate, { target: { value: '5049' } });
  submit();
  expect(review).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(/overlap/i);
  fireEvent.change(duplicate, { target: { value: '5100' } });
  submit();
  const nodes = review.mock.calls[0][0].flow.nodes.filter(n => n.type === 'phonePool');
  expect(nodes.map(n => [n.data.startDn, n.data.registerAuth])).toEqual([['5000', true], ['5100', true]]);
  await chooseOption(screen.getAllByRole('combobox', { name: 'PBX' })[0], 'Other PBX');
  submit();
  const moved = review.mock.calls[1][0].flow.nodes.filter(n => n.type === 'phonePool');
  expect(moved.map(n => [n.data.pbxHost, n.data.registerAuth])).toEqual([['other.example', true], ['pbx.example', true]]);
  expect(JSON.stringify(review.mock.calls[1][0])).not.toMatch(/authPassword|dnAccounts/);
});

it('follows the desk REGISTER setting when it changes without losing the assigned DNs, and saves it with the configuration', () => {
  const { review, save, submit, setRegisterAuth } = setup('uas', [pbx], true);
  fireEvent.change(screen.getByLabelText('Start DN'), { target: { value: '5000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save configuration' }));
  expect(save.mock.calls[0][0]).toMatchObject({ registerAuth: true, groups: [{ group: { startDn: '5000' } }] });
  expect(save.mock.calls[0][0].groups[0]).not.toHaveProperty('requireAuth');

  setRegisterAuth(false);
  expect(screen.getByLabelText('Start DN')).toHaveValue('5000');
  submit();
  expect(review.mock.calls[0][0].flow.nodes.find(n => n.type === 'phonePool')?.data).toMatchObject({
    startDn: '5000', endDn: '5000', registerAuth: false,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save configuration' }));
  expect(save.mock.calls[1][0].registerAuth).toBe(false);
});
