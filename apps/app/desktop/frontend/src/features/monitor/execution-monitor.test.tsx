import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import type { ActionLogEvent } from '@/features/execution/types/execution';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { ExecutionMonitor } from './execution-monitor';

const { actions } = useExecutionStore.getState();

function log(message: string, fields: Partial<ActionLogEvent>) {
  actions.addActionLog({
    timestamp: 120, instanceId: 'phone-1', instanceLabel: 'Front desk', nodeId: '',
    source: 'sip', level: 'info', message, ...fields,
  });
}

function distribution(label: RegExp) {
  const table = screen.getByRole('table', { name: 'SIP distribution' });
  const row = within(table).getByRole('row', { name: label });
  return within(row).getAllByRole('cell').map((cell) => cell.textContent);
}

describe('ExecutionMonitor', () => {
  beforeEach(() => actions.reset());

  it('distinguishes a new workspace, a running scenario and action summaries without traffic', () => {
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(screen.getByText(/No scenario activity yet/)).toBeVisible();
    act(() => {
      actions.syncEngineRunningState(true, 'outbound');
      log('Waiting for a call', {
        nodeId: 'receive', source: 'action', sipMessage: { direction: 'received', method: 'INVITE' },
      });
    });
    expect(screen.getByText('Running')).toBeVisible();
    expect(screen.getByText(/Waiting for the first SIP message/)).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
    act(() => log('SIP received INVITE', { sipMessage: { direction: 'received', method: 'INVITE' } }));
    expect(distribution(/^INVITE/)).toEqual(['0', '1']);
    expect(screen.getByRole('button', { name: 'Messages for No Call-ID' })).toBeVisible();
  });

  it('follows registration into the live call and keeps the inspected packet through completion', () => {
    actions.syncEngineRunningState(true, 'outbound');
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    const ladder = within(screen.getByRole('region', { name: 'SIP ladder' }));
    expect(ladder.getByRole('status')).toHaveTextContent(/Waiting for the first SIP message/);

    act(() => log('SIP sent REGISTER', { callId: 'reg', sipMessage: { direction: 'sent', method: 'REGISTER' } }));
    expect(ladder.getByRole('button', { name: 'REGISTER raw SIP message' })).toBeVisible();

    act(() => log('SIP sent INVITE', { timestamp: 130, callId: 'call', sipMessage: {
      direction: 'sent', method: 'INVITE', raw: 'INVITE sip:200@example.test SIP/2.0\r\nCall-ID: call\r\n\r\n',
    } }));
    expect(ladder.queryByRole('button', { name: 'REGISTER raw SIP message' })).toBeNull();
    fireEvent.click(ladder.getByRole('button', { name: 'INVITE raw SIP message' }));
    act(() => log('SIP received 180', { timestamp: 140, callId: 'call', sipMessage: {
      direction: 'received', messageType: 'response', method: 'INVITE', responseCode: 180, reasonPhrase: 'Ringing',
    } }));
    expect(ladder.getByRole('button', { name: '180 Ringing raw SIP message' })).toBeVisible();
    expect(ladder.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('sip:200@example.test');

    act(() => actions.syncEngineRunningState(false, 'outbound'));
    expect(ladder.getByRole('button', { name: 'INVITE raw SIP message', pressed: true })).toBeVisible();
    expect(ladder.getByRole('button', { name: '180 Ringing raw SIP message' })).toBeVisible();
  });

  it('keeps an explicitly selected registration visible when a call receives more signals', () => {
    actions.syncEngineRunningState(true, 'outbound');
    log('SIP sent REGISTER', { callId: 'reg', sipMessage: { direction: 'sent', method: 'REGISTER' } });
    log('SIP sent INVITE', { timestamp: 130, callId: 'call', sipMessage: { direction: 'sent', method: 'INVITE' } });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    const ladder = within(screen.getByRole('region', { name: 'SIP ladder' }));
    fireEvent.click(within(ladder.getByRole('group', { name: 'Register' })).getByRole('button'));
    act(() => log('SIP received 200', { timestamp: 140, callId: 'call', sipMessage: {
      direction: 'received', messageType: 'response', method: 'INVITE', responseCode: 200, reasonPhrase: 'OK',
    } }));
    expect(ladder.getByRole('button', { name: 'REGISTER raw SIP message' })).toBeVisible();
    expect(ladder.queryByRole('button', { name: '200 OK raw SIP message' })).toBeNull();
    fireEvent.click(within(ladder.getByRole('group', { name: 'Calls' })).getByRole('button'));
    expect(ladder.getByRole('button', { name: '200 OK raw SIP message' })).toBeVisible();
    expect(screen.getByRole('button', { name: /SIP ladder/ })).toBeVisible();
  });

  it('counts retained registration and call traces once, including retransmissions but not action summaries', () => {
    log('SIP sent REGISTER', { callId: 'reg', sipMessage: { direction: 'sent', messageType: 'request' } });
    log('SIP received 401', { callId: 'reg', sipMessage: { direction: 'received', responseCode: 401 } });
    const invite = { direction: 'sent', method: 'INVITE', callId: 'blue' } as const;
    log('SIP sent INVITE', { sipMessage: invite, sequence: 1 });
    log('SIP sent INVITE', { sipMessage: invite, sequence: 2 });
    log('Outgoing call', { nodeId: 'send', source: 'action', sipMessage: invite });
    log('SIP received 200', {
      sipMessage: { direction: 'received', method: 'INVITE', responseCode: 200, reasonPhrase: 'OK', callId: 'blue' },
    });
    useExecutionStore.setState(({ sipMessages }) => ({ sipMessages: sipMessages.slice(-2), actionLogs: [] }));
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(distribution(/^REGISTER/)).toEqual(['1', '0']);
    expect(distribution(/^401/)).toEqual(['0', '1']);
    expect(distribution(/^INVITE/)).toEqual(['2', '0']);
    expect(distribution(/^200/)).toEqual(['0', '1']);
    expect(screen.getByRole('row', { name: /blue/ })).toHaveTextContent('200 OK');
    act(() => useExecutionStore.setState({ registerMessages: [], callMessages: [] }));
    expect(distribution(/^INVITE/)).toEqual(['1', '0']);
    expect(screen.queryByRole('row', { name: /^REGISTER/ })).toBeNull();
  });

  it('isolates a Call-ID from similarly named dialogs and orders same-time events by sequence', () => {
    log('SIP received 486', { sequence: 3, sipMessage: {
      direction: 'received', callId: 'blue-1', responseCode: 486, reasonPhrase: 'Busy Here', raw: 'Authorization: leak',
    } });
    log('SIP sent INVITE', { sequence: 1, callId: 'blue-1', sipMessage: { direction: 'sent', method: 'INVITE' } });
    log('SIP sent BYE', { sequence: 2, sipMessage: { direction: 'sent', method: 'BYE', callId: 'blue-10' } });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    fireEvent.click(screen.getByRole('button', { name: 'Messages for blue-1' }));
    const trace = screen.getByRole('list', { name: 'Messages for blue-1' });
    expect(trace).toHaveTextContent(/INVITE.*486 Busy Here/);
    expect(trace).not.toHaveTextContent(/BYE|leak/);
    const dialogs = within(screen.getByRole('region', { name: 'Traffic by Call-ID' }));
    fireEvent.change(dialogs.getByRole('searchbox'), { target: { value: 'blue-10' } });
    expect(dialogs.queryByText('blue-1')).toBeNull();
    expect(dialogs.getByText('blue-10')).toBeVisible();
    expect(distribution(/^486/)).toEqual(['0', '1']);
  });

  it('finds a response hidden by a later ACK while keeping the complete matching dialog', async () => {
    log('SIP received 486', { callId: 'leg-1', sipMessage: { direction: 'received', responseCode: 486, method: 'INVITE' } });
    log('SIP sent ACK', { timestamp: 130, callId: 'leg-1', sipMessage: { direction: 'sent', method: 'ACK' } });
    log('SIP sent ACK', { callId: 'leg-10', sipMessage: { direction: 'sent', method: 'ACK' } });
    log('Action summary', { source: 'action', callId: 'leg-10', sipMessage: { direction: 'received', responseCode: 486 } });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    const dialogs = within(screen.getByRole('region', { name: 'Traffic by Call-ID' }));
    await chooseOption(dialogs.getByRole('combobox', { name: 'Method / code' }), '486');
    expect(dialogs.queryByText('leg-10')).toBeNull();
    fireEvent.click(dialogs.getByRole('button', { name: 'Messages for leg-1' }));
    expect(dialogs.getByRole('list')).toHaveTextContent(/486.*ACK/);
  });

  it('shows the failed snapshot first with node context, excluding old labels and credentials', () => {
    log('Stale failure', { timestamp: 15, nodeId: 'old', source: 'action', level: 'error' });
    log('INVITE rejected: nonce=private', { nodeId: 'invite', source: 'action', level: 'error' });
    log('Closing transaction', { timestamp: 125, nodeId: 'invite', source: 'action' });
    useExecutionStore.setState({ lastRunResult: {
      outcome: 'failed', scenarioId: 'inbound', finishedAt: 140,
      failedNodeId: 'invite', failureReason: 'Timeout password=hidden',
      nodeStates: {
        old: { nodeId: 'old', status: 'completed', startedAt: 100, completedAt: 110 },
        invite: { nodeId: 'invite', status: 'failed', startedAt: 111, completedAt: 130 },
      },
      instanceStates: { 'phone-1': { instanceId: 'phone-1', phase: 'register', status: 'completed' } },
    } });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    const progress = screen.getByRole('list', { name: 'Node progress' });
    const [failed] = within(progress).getAllByRole('listitem');
    expect(failed).toHaveTextContent('INVITE rejected');
    expect(failed).toHaveTextContent('Front desk');
    expect(failed).toHaveTextContent('Failed');
    expect(progress).toHaveTextContent('REGISTER');
    expect(screen.getByText(/Timeout/)).toBeVisible();
    expect(screen.queryByText(/Stale failure|private|hidden/)).toBeNull();
    act(() => actions.syncEngineRunningState(true, 'outbound'));
    expect(screen.queryByText(/Timeout|INVITE rejected/)).toBeNull();
    expect(screen.getByText('outbound')).toBeVisible();
  });
});
