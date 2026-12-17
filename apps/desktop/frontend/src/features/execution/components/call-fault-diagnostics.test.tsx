import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { useAppSettingsStore } from '@/features/settings/store/app-settings-store';
import type { ActionLog } from '../types/execution';
import { analyzeSignals } from '../lib/signal-diagnostics';
import { buildRegisterGroups, partitionPbxFlows } from './execution-timeline-model';
import { CallDiagnostics } from './call-diagnostics';

vi.hoisted(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
});
afterAll(() => vi.unstubAllGlobals());

function register(sequence: number, responseCode?: number): ActionLog {
  return { id: String(sequence), timestamp: 1000 + sequence * 1000, sequence, instanceId: 'phone', instanceLabel: '100', nodeId: '', message: '', level: 'info', source: 'sip',
    sipMessage: { callId: 'registration', method: 'REGISTER', cseq: sequence, branch: `branch-${sequence}`, direction: responseCode ? 'received' : 'sent', responseCode, from: '100', to: '100' } };
}
afterEach(() => useAppSettingsStore.setState({ locale: 'en' }));

it('shows REGISTER authentication evidence separately from possible causes and jumps to the chosen message', () => {
  const messages = [register(1, 401), register(2, 401)];
  const group = buildRegisterGroups(messages)[0];
  const jump = vi.fn();
  render(<CallDiagnostics group={group} signals={analyzeSignals(group)} logs={[]} saved={{}} running={false} onJump={jump} onClose={() => {}} />, { wrapper: I18nProvider });
  const diagnosis = screen.getByRole('region', { name: 'Automatic fault diagnosis' });
  expect(diagnosis).toHaveTextContent('Repeated REGISTER authentication challenges');
  expect(diagnosis).toHaveTextContent('Observed evidence');
  expect(diagnosis).toHaveTextContent('Possible causes');
  expect(diagnosis).toHaveTextContent(/does not prove invalid credentials/);
  const buttons = within(diagnosis).getAllByRole('button', { name: /Jump to message/ });
  fireEvent.click(buttons[1]);
  expect(jump).toHaveBeenCalledWith(group.rows[1].id);
  expect(screen.queryByText('RTP path')).toBeNull();
});

it('renders Korean findings and does not describe a normal challenge as a detected fault', () => {
  useAppSettingsStore.setState({ locale: 'ko' });
  const messages = [register(1, 401)];
  const group = buildRegisterGroups(messages)[0];
  const view = render(<CallDiagnostics group={group} signals={analyzeSignals(group)} logs={[]} saved={{}} running={false} onJump={() => {}} onClose={() => {}} />, { wrapper: I18nProvider });
  expect(screen.getByRole('region', { name: '자동 장애 진단' })).toHaveTextContent('일치하는 장애 패턴이 없습니다');
  expect(screen.queryByText('REGISTER 인증 요구 반복')).toBeNull();
  const repeated = buildRegisterGroups([...messages, register(2, 401)])[0];
  view.rerender(<CallDiagnostics group={repeated} signals={analyzeSignals(repeated)} logs={[]} saved={{}} running={false} onJump={() => {}} onClose={() => {}} />);
  const diagnosis = screen.getByRole('region', { name: '자동 장애 진단' });
  expect(diagnosis).toHaveTextContent('REGISTER 인증 요구 반복');
  expect(diagnosis).toHaveTextContent('관측 근거');
  expect(diagnosis).toHaveTextContent('가능한 원인');
  expect(within(diagnosis).getAllByRole('button', { name: /메시지로 이동/ })).toHaveLength(2);
});

it('keeps SDP rejection evidence visible even when no RTP was observed', () => {
  const log = register(1, 488);
  log.sipMessage = { ...log.sipMessage!, method: 'INVITE', routeKind: 'pbx', pbxId: 'lab' };
  const group = partitionPbxFlows([], [log], []).flows[0];
  render(<CallDiagnostics group={group} signals={analyzeSignals(group)} logs={[]} saved={{}} running={false} onJump={() => {}} onClose={() => {}} />, { wrapper: I18nProvider });
  expect(screen.getByRole('region', { name: 'Automatic fault diagnosis' })).toHaveTextContent('488 · SDP offer rejected');
});
