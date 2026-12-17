import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { createPoolStarter } from '@/features/scenario/builder/lib/pool-starter';
import { describeScenario } from '@/features/scenario/components/scenario-outline';
import { chooseOption } from '@/test/choose-option';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { RunSpec } from './session';
import { TemplateSetup } from './template-setup';

vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

const pbx: PbxInstanceSettings = { id: 'lab', name: 'Lab', host: 'pbx.example', port: '5060', transport: 'UDP', registerInterval: '300' };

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
  expect(run.nodes.find(n => n.type === 'phonePool')?.data).toMatchObject({ startDn: '0042', endDn: '0042', pbxHost: pbx.host, maxCall: 1, startPaused: true });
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

it('does not clone credentials, reserve the same DN twice, or send passwords to a new registrar', async () => {
  const second = { ...pbx, name: 'Other PBX', id: 'second', host: 'other.example' };
  const { review, submit } = setup('uas', [pbx, second]);
  await chooseOption(screen.getByRole('combobox', { name: 'PBX' }), 'Lab');
  fireEvent.change(screen.getByLabelText('Start DN'), { target: { value: '5000' } });
  fireEvent.change(screen.getByLabelText('End DN'), { target: { value: '5049' } });
  fireEvent.click(screen.getByRole('button', { name: 'Credentials · CSV' }));
  const editor = within(await screen.findByRole('dialog'));
  fireEvent.change(editor.getByLabelText('Shared password'), { target: { value: 'only-for-lab' } });
  fireEvent.click(editor.getByRole('button', { name: 'Apply' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Duplicate group' }));
  const duplicate = screen.getAllByLabelText('Start DN')[1];
  expect(duplicate).toHaveValue('');
  fireEvent.change(duplicate, { target: { value: '5049' } });
  submit();
  expect(review).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(/overlap/i);
  fireEvent.change(duplicate, { target: { value: '5100' } });
  submit();
  const nodes = review.mock.calls[0][0].flow.nodes.filter(n => n.type === 'phonePool');
  expect(nodes[0].data.authPassword).toBe('only-for-lab');
  expect(nodes[1].data.authPassword).toBeUndefined();
  await chooseOption(screen.getAllByRole('combobox', { name: 'PBX' })[0], 'Other PBX');
  submit();
  expect(JSON.stringify(review.mock.calls[1][0])).not.toContain('only-for-lab');
});
