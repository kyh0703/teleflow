import { fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { chooseOption } from '@/test/choose-option';
import type { EventNodeData } from '../../types/scenario';
import { PropertiesPanel } from '../properties-panel';
import { EventNode } from './event-node';

let locale: 'en' | 'ko' = 'en';
const updateNodeData = vi.fn();
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale, messages: getTranslations(locale) }) }));
vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorLoadedScenarioId: () => 'scenario-1',
  useFlowEditorActions: () => ({ updateNodeData }),
  useFlowEditorValidationErrors: () => [],
}));
vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionNodeState: () => undefined, useExecutionStepProgress: () => undefined,
}));
vi.mock('../limit-handle', () => ({ LimitHandle: () => null }));

function inspect(event: EventNodeData['event'], fields: Partial<EventNodeData> = {}) {
  const panel = (data: Partial<EventNodeData>) => <PropertiesPanel node={{
    id: 'event', type: 'event', position: { x: 0, y: 0 }, data: { label: event, event, ...data },
  }} />;
  const { rerender } = render(panel(fields));
  return (data: Partial<EventNodeData>) => rerender(panel(data));
}

function card(data: EventNodeData) {
  return <ReactFlowProvider><EventNode id="event" type="event" selected dragging={false}
    draggable selectable deletable isConnectable positionAbsoluteX={0} positionAbsoluteY={0} zIndex={0} data={data} /></ReactFlowProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  locale = 'en';
});

describe('EventNode summary', () => {
  it('shows the expected disconnect signal without mounting inline editors', () => {
    const data = { label: 'Receiver', event: 'Disconnected' as const };
    const { rerender } = render(card({ ...data, requireCancel: true }));
    expect(screen.getByText('Wait for CANCEL')).toBeVisible();
    expect(screen.queryByRole('checkbox')).toBeNull();
    rerender(card({ ...data, expectedRejectCode: 486 }));
    expect(screen.getByText(/486 Busy Here/)).toBeVisible();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    rerender(card({ ...data, waitForPeerHangup: true }));
    expect(screen.getByText(/BYE/)).toBeVisible();
    expect(screen.queryByText(/CANCEL|486/)).toBeNull();
  });

  it('distinguishes Alerted steps requiring 180 from a generic legacy provisional response', () => {
    locale = 'ko';
    const { rerender } = render(card({ label: 'Alerted', event: 'Alerted', requireRinging: true }));
    expect(screen.getByText('Alerted')).toBeVisible();
    expect(screen.getByText(/180 Ringing.*대기/)).toBeVisible();
    rerender(card({ label: 'Ringing', event: 'RINGING' as EventNodeData['event'] }));
    expect(screen.getByText('Alerted')).toBeVisible();
    expect(screen.queryByText(/180 Ringing/)).toBeNull();
  });

  it('keeps the call and deadline visible for Connected without an inline timer', () => {
    render(card({ label: 'Connected', event: 'Connected', timeout: 30000, callId: 'outbound' }));
    expect(screen.getByText('Connected')).toBeVisible();
    expect(screen.getByText(/30 s/)).toHaveTextContent('outbound');
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });
});

describe('Event properties', () => {
  it('explains automatic re-INVITE handling and lets the user target a call and deadline', () => {
    inspect('ReInviteReceived', { callId: 'consult' });
    expect(screen.getByText(/re-INVITE.*ACK/)).toBeVisible();
    const timeout = screen.getByRole('spinbutton');
    expect(timeout).toHaveValue(10000);
    fireEvent.change(timeout, { target: { value: '2800' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { timeout: 2800 });
    fireEvent.change(screen.getByDisplayValue('consult'), { target: { value: 'primary' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { callId: 'primary' });
  });

  it('keeps CANCEL and INVITE rejection conditions mutually exclusive', () => {
    const change = inspect('Disconnected', { requireCancel: true });
    const wait = screen.getByRole('checkbox', { name: 'Wait for CANCEL' });
    expect(wait).toBeChecked();
    expect(screen.queryByLabelText('Expected INVITE rejection')).toBeNull();
    fireEvent.click(wait);
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { requireCancel: false });
    change({});
    expect(screen.getByLabelText('Expected INVITE rejection')).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wait for CANCEL' }));
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { requireCancel: true });
    change({ expectedRejectCode: 486 });
    expect(screen.queryByRole('checkbox', { name: 'Wait for CANCEL' })).toBeNull();
    const rejection = screen.getByLabelText('Expected INVITE rejection');
    expect(rejection).toHaveValue(486);
    fireEvent.change(rejection, { target: { value: '603' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { expectedRejectCode: 603 });
    fireEvent.change(rejection, { target: { value: '' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { expectedRejectCode: undefined });
  });

  it('keeps peer hangup free of local timers and pre-answer conditions', () => {
    inspect('Disconnected', { waitForPeerHangup: true, measureRtp: true });
    expect(screen.getByText('Until the other party hangs up')).toBeVisible();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByLabelText('Wait for CANCEL')).toBeNull();
    fireEvent.click(screen.getByLabelText('Measure inbound RTP'));
    expect(updateNodeData).toHaveBeenCalledWith('event', { measureRtp: false });
  });

  it('updates timeouts in milliseconds and clamps non-positive values', () => {
    inspect('Timeout', { timeout: 5000 });
    const input = screen.getByLabelText('Timeout delay');
    expect(input).toHaveValue(5000);
    expect(input).toHaveAttribute('min', '1');
    fireEvent.change(input, { target: { value: '750' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { timeout: 750 });
    fireEvent.change(input, { target: { value: '0' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { timeout: 1 });
  });

  it('edits incoming call filters and wait time independently', async () => {
    const change = inspect('Incoming');
    expect(screen.getByLabelText('Incoming delay')).toHaveValue(10000);
    const match = screen.getByRole('combobox', { name: 'Incoming match mode' });
    expect(match).toHaveTextContent('Any');
    expect(screen.queryByLabelText('Incoming caller number')).toBeNull();
    await chooseOption(match, 'Specific');
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { matchMode: 'caller_number' });
    change({ matchMode: 'caller_number', number: '4300', timeout: 5000 });
    expect(match).toHaveTextContent('Specific');
    expect(screen.getByLabelText('Incoming caller number')).toHaveValue('4300');
    expect(screen.getByLabelText('Incoming delay')).toHaveValue(5000);
    fireEvent.change(screen.getByLabelText('Incoming caller number'), { target: { value: '4605' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { matchMode: 'caller_number', number: '4605' });
    await chooseOption(match, 'Any');
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { matchMode: 'any_caller' });
    fireEvent.change(screen.getByLabelText('Incoming delay'), { target: { value: '1200' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { timeout: 1200 });
  });

  it('keeps a cleared legacy caller filter distinct from the called extension in Korean', () => {
    locale = 'ko';
    inspect('Incoming', { number: '4300', calledNumber: '100' });
    expect(screen.getByRole('combobox', { name: /발신 번호 필터/ })).toHaveTextContent('특정 번호');
    const caller = screen.getByRole('textbox', { name: /발신 번호/ });
    expect(caller).toHaveValue('4300');
    const extension = screen.getByRole('textbox', { name: /착신 내선/ });
    expect(extension).toHaveValue('100');
    fireEvent.change(extension, { target: { value: '101' } });
    expect(updateNodeData).toHaveBeenCalledExactlyOnceWith('event', { calledNumber: '101' });
    fireEvent.change(caller, { target: { value: '' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { matchMode: 'caller_number', number: '' });
    expect(screen.getByRole('button', { name: '속성 닫기' })).toBeVisible();
  });

  it('edits one DTMF digit or placeholder, its transport and timeout', async () => {
    inspect('DtmfReceived', { expectedDigit: '5', dtmfMode: 'inband', timeout: 3200 });
    expect(screen.queryByLabelText('Timeout delay')).toBeNull();
    expect(screen.queryByLabelText('Incoming caller number')).toBeNull();
    const transport = screen.getByLabelText('Receive DTMF transport');
    expect(transport).toHaveTextContent('In-band audio (G.711)');
    const input = screen.getByLabelText('DTMF expected digit');
    expect(input).toHaveValue('5');
    expect(screen.getByLabelText('DTMF timeout')).toHaveValue(3200);
    await chooseOption(transport, 'SIP INFO');
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { dtmfMode: 'sip-info' });
    fireEvent.change(input, { target: { value: 'Da' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { expectedDigit: 'D' });
    for (const value of ['{', '{{', '{{c', '{{choice', '{{choice}', '{{choice}}']) {
      fireEvent.change(input, { target: { value } });
      expect(updateNodeData).toHaveBeenLastCalledWith('event', { expectedDigit: value });
    }
    fireEvent.change(input, { target: { value: '{{choice}}#' } });
    expect(updateNodeData).toHaveBeenLastCalledWith('event', { expectedDigit: '{{choice}}' });
  });
});
