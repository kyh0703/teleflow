import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { useExecutionStore } from '../store/execution-store';
import type { ActionLogEvent } from '../types/execution';
import { ExecutionLog } from './execution-log';

function log(message: string, overrides: Partial<ActionLogEvent> = {}) {
  useExecutionStore.getState().actions.addActionLog({
    timestamp: 123, instanceId: 'inst-1', instanceLabel: '4300', nodeId: 'answer-1',
    source: 'action', level: 'info', message, ...overrides,
  });
}

function renderLog() {
  render(<ExecutionLog />, { wrapper: I18nProvider });
}

describe('ExecutionLog', () => {
  beforeEach(() => useExecutionStore.getState().actions.reset());

  it('distinguishes library messages and traced SIP directions without repeating protocol summaries', () => {
    log('Network ready', { source: 'library' });
    log('SIP received 100 Trying', {
      source: 'library', instanceLabel: '4604', nodeId: '',
      sipMessage: { direction: 'received', messageType: 'response', responseCode: 100, reasonPhrase: 'Trying', callId: 'sip-call-1' },
    });
    log('SIP sent REGISTER', {
      source: 'sip', nodeId: '',
      sipMessage: { direction: 'sent', messageType: 'request', method: 'REGISTER', callId: 'sip-call-2' },
    });
    renderLog();

    const [library, response, request] = screen.getAllByRole('listitem');
    expect(library).toHaveTextContent('LIB');
    expect(library).toHaveTextContent('4300');
    expect(library).not.toHaveTextContent('inst-1');
    expect(response).toHaveTextContent('SIP');
    expect(response).toHaveTextContent('4604');
    expect(response).toHaveTextContent('Received');
    expect(response).toHaveTextContent('100 Trying');
    expect(response).toHaveTextContent('sip-call-1');
    expect(request).toHaveTextContent('Sent');
    expect(request).toHaveTextContent('REGISTER');
    expect(request).toHaveTextContent('sip-call-2');
    expect(request).not.toHaveTextContent(/System|SIP sent REGISTER/);
  });

  it('filters by actual source and destination rather than SIP header addresses', () => {
    log('SIP received INVITE', { source: 'sip', sipMessage: {
      method: 'INVITE', direction: 'received', sourceAddr: '192.0.2.1:5061', destinationAddr: '192.0.2.2:54000', transport: 'TLS',
    } });
    log('other call');
    renderLog();
    for (const value of ['192.0.2.1', '54000', 'tls']) {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
      expect(screen.getByRole('listitem')).toHaveTextContent('TLS 192.0.2.1:5061 → 192.0.2.2:54000');
    }
  });

  it('combines severity and case-insensitive live search, with counts scoped to the search', () => {
    log('INVITE timed out', { level: 'error', callId: 'Blue-1' });
    log('Retry scheduled', { level: 'warning', callId: 'Blue-1' });
    log('Registration succeeded', { instanceLabel: 'Front desk', instanceId: 'desk-2' });
    renderLog();
    const search = screen.getByRole('searchbox', { name: 'Search logs' });
    const change = (value: string) => fireEvent.change(search, { target: { value } });
    change('  blue-1 ');
    expect(screen.getByRole('button', { name: 'All 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Info 0' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Warnings 1' }));
    expect(screen.getByText('Retry scheduled')).toBeVisible();
    expect(screen.queryByText('INVITE timed out')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Errors 1' }));
    act(() => log('Dialog missing', { level: 'error', callId: 'Blue-1' }));
    expect(screen.getByRole('button', { name: 'Errors 2' })).toHaveAttribute('aria-pressed', 'true');
    change('TIMED OUT');
    expect(screen.getByText('INVITE timed out')).toBeVisible();
    expect(screen.queryByText('Dialog missing')).toBeNull();
    change('desk');
    expect(screen.getByText(/No logs match/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(search).toHaveValue('');
    for (const query of ['desk-2', 'front desk']) {
      change(query);
      expect(screen.getByText('Registration succeeded')).toBeVisible();
      expect(screen.queryByText('Dialog missing')).toBeNull();
    }
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    expect(screen.getByText('Dialog missing')).toBeVisible();
  });

  it('keeps receiving events while paused and resumes at the newest visible row', () => {
    log('Registering');
    renderLog();
    const stream = screen.getByRole('list', { name: 'Execution logs' });
    Object.defineProperties(stream, { scrollHeight: { value: 320 }, clientHeight: { value: 100 } });
    fireEvent.click(screen.getByRole('button', { name: 'Pause auto-scroll' }));
    act(() => log('Received a challenge'));
    expect(within(stream).getByText('Received a challenge')).toBeInTheDocument();
    expect(stream.scrollTop).toBe(0);
    const resume = screen.getByRole('button', { name: 'Resume auto-scroll' });
    expect(resume).toHaveTextContent('+1');
    fireEvent.click(resume);
    expect(stream.scrollTop).toBeGreaterThanOrEqual(220);
    fireEvent.scroll(stream, { target: { scrollTop: 42 } });
    act(() => log('Registered'));
    expect(stream.scrollTop).toBe(42);
    expect(screen.getByRole('button', { name: 'Resume auto-scroll' })).toHaveTextContent('+1');
  });

  it('searches traced methods and Call-IDs but not raw SIP or redacted credentials', () => {
    log('Handshake password=secret-value', { level: 'error' });
    log('Received', { source: 'sip', sipMessage: {
      direction: 'received', responseCode: 401, reasonPhrase: 'Unauthorized', callId: 'dialog-7',
      raw: 'Authorization: Digest response="wire-secret"', note: 'nonce="challenge-value"',
    } });
    renderLog();
    expect(screen.getByText(/Handshake/)).not.toHaveTextContent('secret-value');
    expect(screen.queryByText(/wire-secret|challenge-value/)).toBeNull();
    const search = screen.getByRole('searchbox');
    for (const query of ['401 Unauthorized', 'dialog-7']) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getByText('401 Unauthorized')).toBeVisible();
    }
    for (const query of ['wire-secret', 'secret-value', 'challenge-value']) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    }
  });

  it('distinguishes an idle console from a running scenario awaiting its first event', () => {
    renderLog();
    expect(screen.getByText(/Start a scenario/)).toBeVisible();
    act(() => useExecutionStore.setState({ status: 'running' }));
    expect(screen.getByText(/Waiting for the first log entry/)).toBeVisible();
  });
});
