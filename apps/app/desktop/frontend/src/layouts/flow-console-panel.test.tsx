import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { useAppSettingsStore } from '@/features/settings/store/app-settings-store';
import { I18nProvider } from '@/lib/i18n/provider';
import { FlowConsolePanel } from './flow-console-panel';
import { useWorkspaceConsoleOpen, useWorkspacePanelStore } from './store/workspace-panel-store';

vi.hoisted(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
});
afterAll(() => vi.unstubAllGlobals());

vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ResizableHandle: () => null,
}));

function Workspace() {
  const open = useWorkspaceConsoleOpen();
  return <FlowConsolePanel open={open}><input aria-label="Scenario" /></FlowConsolePanel>;
}

function renderConsole() {
  return render(<Workspace />, { wrapper: I18nProvider });
}

function trace(method: string, callId: string, timestamp: number) {
  useExecutionStore.getState().actions.addActionLog({
    timestamp, instanceId: 'client', instanceLabel: '1000', nodeId: '', message: `Sent ${method}`, level: 'info',
    sipMessage: { method, direction: 'sent', messageType: 'request', callId, from: '1000', to: '1001' },
  });
}

describe('FlowConsolePanel', () => {
  beforeEach(() => {
    useExecutionStore.getState().actions.reset();
    useAppSettingsStore.setState({ locale: 'en' });
    useWorkspacePanelStore.setState({ isConsoleOpen: true, sipFlow: null });
  });

  it('inspects a call without expanding the console or replacing the editor draft', () => {
    trace('INVITE', 'sip-test', 200);
    useWorkspacePanelStore.getState().actions.setConsoleOpen(false);
    renderConsole();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'draft' } });
    act(() => useWorkspacePanelStore.getState().actions.showExecutionTimeline());
    expect(screen.getByRole('dialog', { name: 'SIP ladder' })).toHaveTextContent('INVITE');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('textbox')).toHaveValue('draft');
  });

  it('counts SIP events once across split streams and distinguishes log errors from run state', () => {
    renderConsole();
    act(() => {
      useExecutionStore.setState({ status: 'running' });
      trace('REGISTER', 'registration', 1);
      trace('INVITE', 'call', 2);
      useExecutionStore.getState().actions.addActionLog({
        instanceId: 'client', nodeId: 'invite', timestamp: 3, message: 'Invite declined', level: 'error',
      });
    });
    expect(screen.getByRole('heading', { name: 'Execution logs' })).toHaveAccessibleDescription('Log entries: 3 · Errors: 1');
    expect(screen.getByRole('button', { name: 'SIP ladder' })).toHaveAccessibleDescription('SIP messages: 2');
    expect(screen.getByText('Running')).toBeVisible();
    act(() => useExecutionStore.setState({
      status: 'idle', lastRunResult: {
        outcome: 'failed', scenarioId: 'run-a', finishedAt: 4, failedNodeId: 'cmd-1',
        failureReason: 'Invite failed', nodeStates: {}, instanceStates: {},
      },
    }));
    expect(screen.getByText('Last failed at cmd-1: Invite failed')).toBeInTheDocument();
    act(() => useExecutionStore.getState().actions.reset());
    expect(screen.getByRole('button', { name: 'SIP ladder' })).toHaveAccessibleDescription('SIP messages: 0');
    expect(screen.getByText('Idle')).toBeVisible();
  });

  it('opens a specific dialog from the log without filtering out other calls or losing search', () => {
    trace('INVITE', 'call-1', 1);
    trace('BYE', 'call-10', 2);
    trace('REGISTER', 'reg-1', 3);
    renderConsole();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'call-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show call-1 in SIP ladder' }));
    expect(screen.getByRole('dialog', { name: 'SIP ladder' })).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByTestId('timeline-detail')).toHaveTextContent('INVITE');
    expect(screen.getByRole('button', { name: /call-10/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close SIP ladder' }));
    expect(screen.getByRole('searchbox')).toHaveValue('call-1');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Show reg-1 in SIP ladder' }));
    expect(screen.getByTestId('timeline-detail')).toHaveTextContent('REGISTER');
    fireEvent.click(screen.getByRole('button', { name: 'Close SIP ladder' }));
    act(() => useExecutionStore.setState({ sipMessages: [], registerMessages: [], callMessages: [] }));
    expect(screen.queryByRole('button', { name: /in SIP ladder/ })).toBeNull();
    expect(screen.getByText('reg-1')).toBeVisible();
  });

  it('uses Korean labels for navigation, live filters, and the selected SIP message', () => {
    useAppSettingsStore.setState({ locale: 'ko' });
    trace('REGISTER', 'reg-2', 2);
    renderConsole();
    expect(screen.getByRole('searchbox', { name: '로그 검색' })).toBeVisible();
    expect(screen.getByRole('button', { name: '오류 0' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'SIP 흐름도' }));
    expect(screen.getByRole('dialog', { name: 'SIP 흐름도' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'REGISTER SIP 원문 보기' }));
    expect(screen.getByText('SIP 원문이 없습니다.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'SIP 흐름도 닫기' }));
    fireEvent.click(screen.getByRole('button', { name: '콘솔 접기' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});
