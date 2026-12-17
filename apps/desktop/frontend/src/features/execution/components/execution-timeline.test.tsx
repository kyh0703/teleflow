import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { ExecutionTimeline, SipTimeline } from './execution-timeline';
import { buildCallGroups } from './execution-timeline-model';
import type { ActionLog, SIPMessageDetail } from '../types/execution';
import { useExecutionStore } from '../store/execution-store';

function handsetSignal(sequence: number, message: SIPMessageDetail): ActionLog {
  const callId = message.method === 'REGISTER' ? 'device-reg' : 'device-call';
  return {
    id: String(sequence), sequence, timestamp: 100, nodeId: '', instanceId: 'listener', instanceLabel: '100',
    message: '', source: 'sip', level: 'info',
    sipMessage: {
      routeKind: 'handset', callId, raw: `Call-ID: ${callId}`, messageType: message.responseCode ? 'response' : 'request',
      from: message.method === 'REGISTER' ? '200' : '100', to: '200', ...message,
    },
  };
}

const handsetRegistration = [
  handsetSignal(1, { direction: 'received', method: 'REGISTER' }),
  handsetSignal(2, { direction: 'sent', method: 'REGISTER', responseCode: 200, reasonPhrase: 'OK' }),
];

describe('ExecutionTimeline', () => {
  beforeEach(() => {
    useExecutionStore.setState((state) => ({
      ...state,
      status: 'idle',
      activeScenarioId: null,
      timelinePrimedForRun: false,
      nodeStates: {},
      actionLogs: [],
      sipMessages: [],
      registerMessages: [],
      callMessages: [],
      edgeAnimations: [],
      scenarioError: null,
    }));
  });

  it('takes the selected SDP to the calculator without exposing authorization or losing the trace', async () => {
    const raw = 'INVITE sip:b@example.test SIP/2.0\r\nAuthorization: Digest password=private\r\nContent-Type: application/sdp\r\nContent-Length: 999\r\n\r\nv=0\r\nm=audio 39000 RTP/AVP 0\r\n';
    useExecutionStore.setState({ callMessages: [{
      id: 'rx', timestamp: 100, nodeId: '', instanceId: 'alice', message: 'received INVITE', level: 'info', source: 'sip',
      sipMessage: { direction: 'received', method: 'INVITE', callId: 'sdp-call', raw },
    }] });
    render(<ExecutionTimeline />, { wrapper: I18nProvider });
    fireEvent.click(screen.getByLabelText('INVITE raw SIP message'));
    fireEvent.click(screen.getByRole('button', { name: 'SDP tools' }));
    expect(await screen.findByText('Length mismatch')).toBeVisible();
    const input = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(input.value).toContain('m=audio 39000');
    expect(input.value).not.toContain('private');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('m=audio 39000');
  });

  it('distinguishes a matched cancellation from an unsolicited 487 on a different branch', () => {
    const trace = (branch: string) => ([
      { direction: 'sent', method: 'INVITE' },
      { direction: 'sent', method: 'CANCEL' },
      { direction: 'received', method: 'INVITE', responseCode: 487, reasonPhrase: 'Request Terminated' },
      { direction: 'sent', method: 'ACK' },
      { direction: 'received', method: 'CANCEL', responseCode: 200, reasonPhrase: 'OK' },
    ] as const).map((signal, index) => ({
      id: String(index), timestamp: 100 + index, nodeId: '', instanceId: 'client', message: '', source: 'sip' as const, level: 'info' as const,
      sipMessage: { ...signal, messageType: signal.direction === 'sent' ? 'request' as const : 'response' as const,
        callId: 'outbound', cseq: 3, branch: signal.method === 'CANCEL' ? branch : 'initial' },
    }));
    useExecutionStore.setState({ callMessages: trace('other') });
    render(<ExecutionTimeline />, { wrapper: I18nProvider });
    expect(screen.queryByText('Cancelled')).toBeNull();
    act(() => useExecutionStore.setState({ callMessages: trace('initial') }));
    expect(screen.getByText('Cancelled')).toBeVisible();
    expect(screen.getByTestId('timeline-detail')).toHaveTextContent('200 OK (CANCEL)');
  });

  it('keeps different transactions separate and shows elapsed time from the first visible message', () => {
    useExecutionStore.setState({ callMessages: (['sent', 'received'] as const).map((direction, i) => ({
      id: `invite-${i}`, timestamp: 300 + 153 * i, nodeId: '', instanceId: `ep-${i}`, message: '', source: 'sip', level: 'info',
      sipMessage: { method: 'INVITE', direction, callId: 'retry', cseq: i + 1, branch: `leg-${i}` },
    })) });
    render(<ExecutionTimeline />, { wrapper: I18nProvider });
    expect(screen.getAllByRole('button', { name: 'INVITE raw SIP message' })).toHaveLength(2);
    expect(screen.getByText('PBX')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Show elapsed time' }));
    expect(screen.getByText('+153 ms')).toBeVisible();
  });

  it('keeps each legacy endpoint observation in timestamp order across the PBX', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'sip-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP sent INVITE',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'INVITE',
            callId: 'sip-call-1',
            from: '4604',
            to: '4603',
          },
        },
        {
          id: 'sip-2',
          timestamp: 101,
          nodeId: '',
          instanceId: 'inst-2',
          instanceLabel: '4603',
          message: 'SIP received INVITE',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            messageType: 'request',
            method: 'INVITE',
            callId: 'sip-call-1',
            from: '4604',
            to: '4603',
          },
        },
        {
          id: 'sip-3',
          timestamp: 102,
          nodeId: '',
          instanceId: 'inst-2',
          instanceLabel: '4603',
          message: 'SIP sent 180 Ringing',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'response',
            responseCode: 180,
            reasonPhrase: 'Ringing',
            callId: 'sip-call-1',
            from: '4604',
            to: '4603',
          },
        },
        {
          id: 'sip-4',
          timestamp: 103,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP received 180 Ringing',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            messageType: 'response',
            responseCode: 180,
            reasonPhrase: 'Ringing',
            callId: 'sip-call-1',
            from: '4604',
            to: '4603',
          },
        },
      ],
    }));

    const { container } = render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByText('4604')).toBeInTheDocument();
    expect(screen.getByText('PBX')).toBeVisible();
    expect(screen.getByText('4603')).toBeInTheDocument();
    expect(screen.getAllByText('INVITE')).toHaveLength(2);
    expect(screen.getAllByText('180 Ringing')).toHaveLength(2);
    expect([...container.querySelectorAll('g[role=button] desc')].map(node => node.textContent)).toEqual([
      '4604 → PBX', 'PBX → 4603', '4603 → PBX', 'PBX → 4604',
    ]);
    expect(container.querySelector('.fill-amber-700')).toBeNull();
    expect(container.querySelector('.fill-teal-700')).toBeNull();
    expect(container.querySelector('.fill-slate-700')).toBeNull();
  });

  it('renders response status lines and request methods from traced SIP messages', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'sip-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP received 100 Trying',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            messageType: 'response',
            responseCode: 100,
            reasonPhrase: 'Trying',
            callId: 'sip-call-1',
          },
        },
        {
          id: 'sip-2',
          timestamp: 101,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP sent ACK',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'ACK',
            callId: 'sip-call-1',
          },
        },
      ],
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByText('100 Trying')).toBeVisible();
    expect(screen.getByText('ACK')).toBeVisible();
  });

  it('opens raw SIP text when a timeline row is clicked', () => {
    const rawInvite = [
      'INVITE sip:4603@pbx.example.com SIP/2.0',
      'Via: SIP/2.0/UDP 127.0.0.1:15060;branch=z9hG4bK-raw',
      'Call-ID: raw-call-1',
      'Content-Length: 0',
      '',
      '',
    ].join('\r\n');

    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'sip-raw-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP sent INVITE',
          level: 'info',
          source: 'sip',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'INVITE',
            callId: 'raw-call-1',
            from: '4604',
            to: '4603',
            raw: rawInvite,
          },
        },
      ],
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.queryByText('Raw SIP Message')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('INVITE raw SIP message'));

    expect(screen.getByText('Raw SIP Message')).toBeInTheDocument();
    expect(screen.getByText(/Sent · INVITE/)).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: 'Raw SIP Message' });
    expect(panel).toHaveTextContent('INVITE sip:4603@pbx.example.com SIP/2.0');
    expect(panel).toHaveTextContent('Via: SIP/2.0/UDP 127.0.0.1:15060');
  });

  it('hides credentials and media keys without stripping adjacent diagnostic lines from SIP details', () => {
    const raw = [
      'REGISTER sip:pbx.example SIP/2.0',
      'Proxy-Authorization: Digest username="private-user",',
      '  response="digest-secret"',
      'WWW-Authenticate: Digest realm="pbx.example", nonce="challenge-data", qop="auth"',
      'Call-ID: auth-1',
      '',
      'a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:media-secret',
      'a=sendrecv',
    ].join('\r\n');
    useExecutionStore.getState().actions.addActionLog({
      timestamp: 34, nodeId: '', instanceId: 'client', level: 'info', message: 'REGISTER',
      sipMessage: { direction: 'sent', method: 'REGISTER', callId: 'auth-1', raw },
    });

    render(<ExecutionTimeline />, { wrapper: I18nProvider });
    const trigger = screen.getByLabelText('REGISTER raw SIP message');
    fireEvent.keyDown(trigger, { key: 'Enter' });

    const panel = screen.getByRole('region', { name: 'Raw SIP Message' });
    expect(panel).toHaveTextContent(/Call-ID: auth-1.*a=sendrecv/);
    expect(panel).toHaveTextContent(/realm="pbx.example".*qop="auth"/);
    expect(panel).not.toHaveTextContent(/private-user|digest-secret|challenge-data|media-secret/);
    fireEvent.click(screen.getByRole('button', { name: 'Close SIP message' }));
    expect(panel).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('shows an unavailable raw state for legacy timeline rows', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'sip-legacy-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP sent ACK',
          level: 'info',
          source: 'sip',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'ACK',
            callId: 'legacy-call-1',
          },
        },
      ],
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    fireEvent.click(screen.getByLabelText('ACK raw SIP message'));

    expect(screen.getByText('Raw SIP Message')).toBeInTheDocument();
    expect(screen.getByText('Raw SIP unavailable')).toBeInTheDocument();
  });

  it('shows the remote peer with one local instance', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'sip-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP sent INVITE',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'INVITE',
            callId: 'single-leg-call-1',
            from: '4604',
            to: '4603',
          },
        },
        {
          id: 'sip-2',
          timestamp: 101,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP received 180 Ringing',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            messageType: 'response',
            responseCode: 180,
            reasonPhrase: 'Ringing',
            callId: 'single-leg-call-1',
            from: '4604',
            to: '4603',
          },
        },
      ],
    }));

    const { container } = render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('4604')).toBeInTheDocument();
    expect(screen.queryByText('PBX')).toBeNull();
    expect(screen.getAllByText('4603').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('INVITE');
    expect(container.textContent).toContain('180 Ringing');
  });

  it('distinguishes equal minute and second offsets in different hours on the live ladder', () => {
    for (const hour of [9, 10]) {
      useExecutionStore.getState().actions.addActionLog({
        timestamp: new Date(2026, 0, 1, hour, 5, 8, 12).getTime(), nodeId: '', instanceId: 'caller',
        message: 'INVITE', level: 'info', sipMessage: {
          direction: 'sent', method: 'INVITE', callId: 'long-session', from: '1000', to: '1001',
        },
      });
    }
    render(<ExecutionTimeline />, { wrapper: I18nProvider });
    const ladder = screen.getByTestId('timeline-detail');
    expect(ladder).toHaveTextContent('09:05:08.012');
    expect(ladder).toHaveTextContent('10:05:08.012');
  });

  it('uses traced sequence to preserve observed order when timestamps are identical', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'sip-1',
          timestamp: 100,
          sequence: 12,
          nodeId: '',
          instanceId: 'inst-2',
          instanceLabel: '4603',
          message: 'SIP sent BYE',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'BYE',
            callId: 'very-long-call-id-1',
            from: '4604',
            to: '4603',
          },
        },
        {
          id: 'sip-2',
          timestamp: 100,
          sequence: 11,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP received ACK',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            messageType: 'request',
            method: 'ACK',
            callId: 'very-long-call-id-1',
            from: '4604',
            to: '4603',
          },
        },
      ],
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });
    const textContent = screen.getByTestId('timeline-detail').textContent || '';

    expect(textContent.indexOf('ACK')).toBeGreaterThan(-1);
    expect(textContent.indexOf('BYE')).toBeGreaterThan(-1);
    expect(textContent.indexOf('ACK')).toBeLessThan(textContent.indexOf('BYE'));
    expect(textContent).not.toContain('very-long-call-id-1');
  });

  it('shows calls grouped by call-id and switches the selected call', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'call-a-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP sent INVITE',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'INVITE',
            callId: 'call-a-1234567890',
            from: '4604',
            to: '4603',
          },
        },
        {
          id: 'call-b-1',
          timestamp: 200,
          nodeId: '',
          instanceId: 'inst-3',
          instanceLabel: '4700',
          message: 'SIP sent INVITE',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'INVITE',
            callId: 'call-b-1234567890',
            from: '4700',
            to: '4701',
          },
        },
        {
          id: 'call-b-2',
          timestamp: 201,
          nodeId: '',
          instanceId: 'inst-4',
          instanceLabel: '4701',
          message: 'SIP received 480 Temporarily Unavailable',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            messageType: 'response',
            responseCode: 480,
            reasonPhrase: 'Temporarily unavailable',
            callId: 'call-b-1234567890',
            from: '4700',
            to: '4701',
          },
        },
      ],
    }));

    const { container } = render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByRole('button', { name: /4700 -> 4701/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /4604 -> 4603/i })).toBeInTheDocument();

    let detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('480 Temporarily unavailable');

    fireEvent.click(screen.getByRole('button', { name: /4604 -> 4603/i }));

    detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('INVITE');
    expect(detailText).not.toContain('480 Temporarily unavailable');
  });

  it('shows inbound ringing and answer responses from separated call traces', () => {
    const callMessages = [
      {
        id: 'inbound-call-1',
        timestamp: 100,
        nodeId: 'incoming-node',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'SIP received INVITE',
        level: 'info' as const,
        source: 'sip' as const,
        sipMessage: {
          direction: 'received' as const,
          messageType: 'request' as const,
          method: 'INVITE',
          callId: 'inbound-call-id-1',
          from: '1000',
          to: '1001',
        },
      },
      {
        id: 'inbound-call-2',
        timestamp: 101,
        nodeId: 'ringing-node',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'Ringing response sent',
        level: 'info' as const,
        source: 'sip' as const,
        sipMessage: {
          direction: 'sent' as const,
          messageType: 'response' as const,
          method: 'INVITE',
          responseCode: 180,
          reasonPhrase: 'Ringing',
          callId: 'inbound-call-id-1',
          from: '1000',
          to: '1001',
        },
      },
      {
        id: 'inbound-call-3',
        timestamp: 102,
        nodeId: 'answer-node',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'Answer succeeded',
        level: 'info' as const,
        source: 'sip' as const,
        sipMessage: {
          direction: 'sent' as const,
          messageType: 'response' as const,
          method: 'INVITE',
          responseCode: 200,
          reasonPhrase: 'OK',
          callId: 'inbound-call-id-1',
          from: '1000',
          to: '1001',
        },
      },
    ];

    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: callMessages,
      callMessages,
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByRole('button', { name: /1000 -> 1001/i })).toHaveTextContent('Answered');

    const detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('INVITE');
    expect(detailText).toContain('180 Ringing');
    expect(detailText).toContain('200 OK');
  });

  it('separates register groups from call groups in the timeline list', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'register-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP sent REGISTER',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'REGISTER',
            callId: 'register-call-1',
            from: '1000',
            to: 'pbx',
          },
        },
        {
          id: 'register-2',
          timestamp: 101,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP received 200 OK',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            messageType: 'response',
            responseCode: 200,
            reasonPhrase: 'OK',
            callId: 'register-call-1',
            from: '1000',
            to: 'pbx',
          },
        },
        {
          id: 'call-1',
          timestamp: 200,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP sent INVITE',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'INVITE',
            callId: 'call-1',
            from: '1000',
            to: '1001',
          },
        },
      ],
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByText('Register')).toBeInTheDocument();
    expect(screen.getByText('Calls')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1000 Register/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1000 -> 1001/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /1000 Register/i }));

    const detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('REGISTER');
    expect(detailText).toContain('200 OK');
    expect(detailText).not.toContain('INVITE');
  });

  it('treats REGISTER traces without explicit messageType as register groups', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'register-no-type-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP sent REGISTER',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            method: 'REGISTER',
            callId: 'register-call-no-type',
            from: '1000',
            to: 'pbx',
          },
        },
        {
          id: 'register-no-type-2',
          timestamp: 101,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP received 401 Unauthorized',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            responseCode: 401,
            reasonPhrase: 'Unauthorized',
            callId: 'register-call-no-type',
            from: '1000',
            to: 'pbx',
          },
        },
      ],
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByText('Register')).toBeInTheDocument();
    expect(screen.queryByText('Calls')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1000 Register/i })).toBeInTheDocument();
    expect(screen.getByTestId('timeline-detail').textContent || '').toContain('REGISTER');
    expect(screen.getByTestId('timeline-detail').textContent || '').toContain('401 Unauthorized');
  });

  it('automatically opens the first live handset call and stays on it through cleanup', () => {
    useExecutionStore.setState({ registerMessages: handsetRegistration, status: 'running' });
    const selections: string[] = [];
    render(<ExecutionTimeline onSelectGroup={(id) => selections.push(id)} />, { wrapper: I18nProvider });
    expect(screen.getByLabelText('REGISTER raw SIP message')).toHaveAccessibleDescription('200 → 100');
    expect(screen.queryByRole('group', { name: 'Calls' })).toBeNull();
    act(() => useExecutionStore.setState({ callMessages: [
      handsetSignal(3, { direction: 'sent', method: 'INVITE' }),
      handsetSignal(4, { direction: 'received', method: 'INVITE', responseCode: 180, reasonPhrase: 'Ringing' }),
    ] }));
    expect(screen.getByRole('group', { name: 'Calls' })).toAppearBefore(screen.getByRole('group', { name: 'Register' }));
    expect(screen.getByLabelText('INVITE raw SIP message')).toHaveAccessibleDescription('100 → 200');
    expect(screen.queryByLabelText('REGISTER raw SIP message')).toBeNull();
    act(() => useExecutionStore.setState((state) => {
      state.callMessages.push(
        handsetSignal(5, { direction: 'received', method: 'INVITE', responseCode: 200, reasonPhrase: 'OK' }),
        handsetSignal(6, { direction: 'sent', method: 'ACK' }),
        handsetSignal(7, { direction: 'sent', method: 'BYE' }),
        handsetSignal(8, { direction: 'received', method: 'BYE', responseCode: 200, reasonPhrase: 'OK' }),
      );
      state.registerMessages.push({ ...handsetSignal(9, { direction: 'received', method: 'REGISTER' }), timestamp: 200 });
    }));
    const ladder = screen.getByTestId('timeline-detail');
    expect([...ladder.querySelectorAll('g[role=button]')].map((row) => row.getAttribute('aria-label'))).toEqual([
      'INVITE', '180 Ringing (INVITE)', '200 OK (INVITE)', 'ACK', 'BYE', '200 OK (BYE)',
    ].map((label) => `${label} raw SIP message`));
    fireEvent.click(screen.getByLabelText('200 OK (INVITE) raw SIP message'));
    expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('Call-ID: device-call');
    expect(screen.getByRole('button', { name: 'RTP quality' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /200 Register/ }));
    expect(screen.getAllByLabelText('REGISTER raw SIP message')).toHaveLength(2);
    expect(screen.queryByLabelText('INVITE raw SIP message')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Raw SIP Message' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'RTP quality' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /device-call/ }));
    expect(selections).toEqual(['register:listener', 'device-call']);
  });

  it.each(['sidebar', 'raw message', 'log link'])('keeps a registration selected via %s when a live call arrives', (source) => {
    useExecutionStore.setState({ registerMessages: handsetRegistration, status: 'running' });
    render(<ExecutionTimeline initialSelection={source === 'log link' ? 'device-reg' : null} />, { wrapper: I18nProvider });
    if (source === 'sidebar') fireEvent.click(screen.getByRole('button', { name: /200 Register/ }));
    if (source === 'raw message') fireEvent.click(screen.getByLabelText('REGISTER raw SIP message'));
    act(() => useExecutionStore.setState({ callMessages: [handsetSignal(3, { direction: 'sent', method: 'INVITE' })] }));
    expect(screen.getByRole('button', { name: /200 Register/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('200 OK (REGISTER) raw SIP message')).toBeVisible();
    expect(screen.queryByLabelText('INVITE raw SIP message')).toBeNull();
    if (source === 'raw message') expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('Call-ID: device-reg');
  });

  it.each(['split', 'legacy'])('isolates PBX registration, methodless replies and cleanup in a %s trace', (source) => {
    const route = { routeKind: 'pbx', pbxId: 'office' } as const;
    const register = handsetSignal(1, { ...route, direction: 'sent', method: 'REGISTER', from: '100' });
    const accepted = handsetSignal(2, { ...route, direction: 'received', callId: 'device-reg', responseCode: 200, reasonPhrase: 'OK' });
    const invite = handsetSignal(3, { ...route, direction: 'sent', method: 'INVITE' });
    const cleanup = handsetSignal(4, { ...route, direction: 'sent', method: 'REGISTER', callId: 'cleanup' });
    const failure = handsetSignal(5, { ...route, direction: 'received', callId: 'cleanup', responseCode: 403, reasonPhrase: 'Forbidden' });
    const trace = [accepted, register, invite, cleanup, failure];
    render(<SipTimeline sipMessages={trace} registerMessages={source === 'split' ? [register] : []}
      callMessages={source === 'split' ? [accepted, invite, cleanup, failure] : []} />, { wrapper: I18nProvider });
    expect(screen.getByText('100 → 200')).toBeVisible();
    expect(screen.getByLabelText('INVITE raw SIP message')).toBeVisible();
    expect(screen.getByTestId('timeline-detail')).not.toHaveTextContent(/REGISTER|200 OK|403 Forbidden/);
    const button = screen.getByRole('button', { name: /100 Register/ });
    expect(button).toHaveTextContent('4 msgs');
    fireEvent.click(button);
    expect(screen.getByTestId('timeline-detail')).toHaveTextContent(/REGISTER.*200 OK.*REGISTER.*403 Forbidden/);
    expect(screen.queryByLabelText('INVITE raw SIP message')).toBeNull();
    expect(screen.queryByRole('button', { name: 'RTP quality' })).toBeNull();
  });

  it('filters saved calls and registration refreshes by their own Call-IDs', () => {
    const trace = [
      ...handsetRegistration,
      handsetSignal(3, { direction: 'received', method: 'INVITE', from: '200', to: '100' }),
      handsetSignal(4, { direction: 'sent', method: 'INVITE', from: '200', to: '100', responseCode: 200, reasonPhrase: 'OK' }),
      handsetSignal(5, { direction: 'received', method: 'ACK', from: '200', to: '100' }),
      handsetSignal(6, { direction: 'received', method: 'REGISTER' }),
      handsetSignal(7, { direction: 'sent', method: 'REGISTER', responseCode: 200, reasonPhrase: 'OK' }),
    ];
    const monitor = (query: string) => <SipTimeline callMessages={[]} sipMessages={trace} query={query} noMatchingCalls="No match" />;
    const { rerender } = render(monitor('device-reg'), { wrapper: I18nProvider });
    const registrations = screen.getAllByLabelText('REGISTER raw SIP message');
    expect(registrations).toHaveLength(2);
    expect(screen.queryByLabelText('INVITE raw SIP message')).toBeNull();
    fireEvent.click(registrations[1]);
    rerender(monitor('device-call'));
    expect(screen.getByLabelText('INVITE raw SIP message')).toHaveAccessibleDescription('200 → 100');
    expect(screen.getByLabelText('ACK raw SIP message')).toBeVisible();
    expect(screen.queryByLabelText('REGISTER raw SIP message')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Raw SIP Message' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /200 Register/ }));
    expect(screen.getAllByLabelText('REGISTER raw SIP message')).toHaveLength(2);
    expect(screen.queryByLabelText('ACK raw SIP message')).toBeNull();
    rerender(monitor('unrelated'));
    expect(screen.getByText('No match')).toBeVisible();
  });

  it.each(['shared', undefined])('separates explicit REGISTERs from legacy calls with Call-ID %s', (callId) => {
    const trace = [
      handsetSignal(1, { direction: 'received', method: 'REGISTER', callId }),
      handsetSignal(2, { direction: 'sent', method: 'REGISTER', callId, responseCode: 403, reasonPhrase: 'Forbidden' }),
      handsetSignal(3, { direction: 'sent', method: 'INVITE', callId }),
    ];
    render(<SipTimeline callMessages={[]} sipMessages={trace} />, { wrapper: I18nProvider });
    expect(screen.getByLabelText('INVITE raw SIP message')).toBeVisible();
    expect(screen.getByTestId('timeline-detail')).not.toHaveTextContent(/REGISTER|403 Forbidden/);
    fireEvent.click(screen.getByRole('button', { name: /200 Register/ }));
    expect(screen.getByTestId('timeline-detail')).toHaveTextContent('403 Forbidden');
    expect(screen.queryByLabelText('INVITE raw SIP message')).toBeNull();
  });

  it.each(['another phone', 'another number', 'failed registration', 'ambiguous calls'])('does not attach a registration to %s', (reason) => {
    const invite = handsetSignal(3, { direction: 'sent', method: 'INVITE', to: reason === 'another number' ? '201' : '200' });
    if (reason === 'another phone') invite.instanceId = 'another';
    const registrations = reason === 'failed registration'
      ? [handsetRegistration[0], handsetSignal(2, { direction: 'sent', method: 'REGISTER', responseCode: 403 })]
      : handsetRegistration;
    const calls = reason === 'ambiguous calls'
      ? [invite, handsetSignal(4, { direction: 'sent', method: 'INVITE', callId: 'other' })]
      : [invite];
    render(<SipTimeline callMessages={calls} registerMessages={registrations} />, { wrapper: I18nProvider });
    expect(screen.getByRole('group', { name: 'Register' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Calls' })).toBeVisible();
    expect(screen.queryByLabelText('REGISTER raw SIP message')).toBeNull();
  });

  it('labels an inbound REGISTER with the registering handset instead of a PBX', () => {
    useExecutionStore.setState({ registerMessages: ([
      { direction: 'received', messageType: 'request' },
      { direction: 'sent', messageType: 'response', responseCode: 200, reasonPhrase: 'OK' },
    ] as const).map((signal, i) => ({
      id: String(i), timestamp: i, nodeId: '', instanceId: 'ws-phone', instanceLabel: '100',
      message: '', level: 'info', source: 'sip', sipMessage: { ...signal, from: '200', method: 'REGISTER', callId: 'reg' },
    })) });
    render(<ExecutionTimeline />, { wrapper: I18nProvider });
    expect(screen.getByRole('button', { name: /200 Register/ })).toBeVisible();
    expect(screen.getByTestId('timeline-detail')).toHaveTextContent('200');
    expect(screen.queryByText('PBX')).toBeNull();
  });

  it('groups separated register traces by instance instead of call-id', () => {
    const registerMessages = [
      {
        id: 'register-1000-1',
        timestamp: 100,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP sent REGISTER',
        level: 'info',
        source: 'sip' as const,
        sipMessage: {
          direction: 'sent' as const,
          messageType: 'request' as const,
          method: 'REGISTER',
          callId: 'register-1000-call-a',
          from: '1000',
        },
      },
      {
        id: 'register-1000-2',
        timestamp: 101,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP received 200 OK',
        level: 'info',
        source: 'sip' as const,
        sipMessage: {
          direction: 'received' as const,
          messageType: 'response' as const,
          method: 'REGISTER',
          responseCode: 200,
          reasonPhrase: 'OK',
          callId: 'register-1000-call-a',
          from: '1000',
        },
      },
      {
        id: 'register-1001-1',
        timestamp: 102,
        nodeId: '',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'SIP sent REGISTER',
        level: 'info',
        source: 'sip' as const,
        sipMessage: {
          direction: 'sent' as const,
          messageType: 'request' as const,
          method: 'REGISTER',
          callId: 'register-1001-call-b',
          from: '1001',
        },
      },
      {
        id: 'register-1001-2',
        timestamp: 103,
        nodeId: '',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'SIP received 401 Unauthorized',
        level: 'info',
        source: 'sip' as const,
        sipMessage: {
          direction: 'received' as const,
          messageType: 'response' as const,
          method: 'REGISTER',
          responseCode: 401,
          reasonPhrase: 'Unauthorized',
          callId: 'register-1001-call-b',
          from: '1001',
        },
      },
    ];

    const callMessages = [
      {
        id: 'call-1',
        timestamp: 200,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP sent INVITE',
        level: 'info',
        source: 'sip' as const,
        sipMessage: {
          direction: 'sent' as const,
          messageType: 'request' as const,
          method: 'INVITE',
          callId: 'call-1',
          from: '1000',
          to: '1001',
        },
      },
    ];

    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [...registerMessages, ...callMessages],
      registerMessages,
      callMessages,
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByText('Register')).toBeInTheDocument();
    expect(screen.getByText('Calls')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1000 Register/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1001 Register/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1000 -> 1001/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /1001 Register/i }));

    const detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('REGISTER');
    expect(detailText).toContain('401 Unauthorized');
    expect(detailText).not.toContain('INVITE');
  });

  it('shows both registered DNs when register response delivery is out of order', () => {
    const { actions } = useExecutionStore.getState();

    act(() => {
      actions.addActionLog({
        timestamp: 100,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP sent REGISTER',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'sent',
          messageType: 'request',
          method: 'REGISTER',
          callId: 'register-1000',
          from: '1000',
        },
      });
      actions.addActionLog({
        timestamp: 101,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP received 200 OK',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'received',
          messageType: 'response',
          responseCode: 200,
          reasonPhrase: 'OK',
          callId: 'register-1000',
          from: '1000',
        },
      });
      actions.addActionLog({
        timestamp: 102,
        nodeId: '',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'SIP received 200 OK',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'received',
          messageType: 'response',
          responseCode: 200,
          reasonPhrase: 'OK',
          callId: 'register-1001',
          from: '1001',
        },
      });
      actions.addActionLog({
        timestamp: 103,
        nodeId: '',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'SIP sent REGISTER',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'sent',
          messageType: 'request',
          method: 'REGISTER',
          callId: 'register-1001',
          from: '1001',
        },
      });
      actions.addActionLog({
        timestamp: 200,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP sent INVITE',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'sent',
          messageType: 'request',
          method: 'INVITE',
          callId: 'call-1',
          from: '1000',
          to: '1001',
        },
      });
    });

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByText('Register')).toBeInTheDocument();
    expect(screen.getByText('Calls')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1000 Register/i })).toHaveTextContent('2 msgs');
    expect(screen.getByRole('button', { name: /1001 Register/i })).toHaveTextContent('2 msgs');

    fireEvent.click(screen.getByRole('button', { name: /1001 Register/i }));

    const detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('REGISTER');
    expect(detailText).toContain('200 OK');
    expect(detailText).not.toContain('INVITE');
  });

  it('switches from an auto-selected register group to a call group when the call starts later', () => {
    const { actions } = useExecutionStore.getState();

    act(() => {
      actions.addActionLog({
        timestamp: 100,
        nodeId: '',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'SIP sent REGISTER',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'sent',
          messageType: 'request',
          method: 'REGISTER',
          callId: 'register-1001',
          from: '1001',
        },
      });
      actions.addActionLog({
        timestamp: 101,
        nodeId: '',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'SIP received 200 OK',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'received',
          messageType: 'response',
          method: 'REGISTER',
          responseCode: 200,
          reasonPhrase: 'OK',
          callId: 'register-1001',
          from: '1001',
        },
      });
    });

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByTestId('timeline-detail').textContent || '').toContain('REGISTER');

    act(() => {
      actions.addActionLog({
        timestamp: 200,
        nodeId: 'cmd-make',
        instanceId: 'trunk-a',
        instanceLabel: 'Trunk',
        message: 'SIP sent INVITE',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'sent',
          messageType: 'request',
          method: 'INVITE',
          callId: 'call-1',
          from: 'Trunk',
          to: '1001',
        },
      });
    });

    const detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('INVITE');
    expect(detailText).not.toContain('REGISTER');
  });

  it('keeps an explicitly selected register group when the call starts later', () => {
    const { actions } = useExecutionStore.getState();

    act(() => {
      actions.addActionLog({
        timestamp: 100,
        nodeId: '',
        instanceId: 'inst-1001',
        instanceLabel: '1001',
        message: 'SIP sent REGISTER',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'sent',
          messageType: 'request',
          method: 'REGISTER',
          callId: 'register-1001',
          from: '1001',
        },
      });
    });

    render(<ExecutionTimeline />, { wrapper: I18nProvider });
    fireEvent.click(screen.getByRole('button', { name: /1001 Register/i }));

    act(() => {
      actions.addActionLog({
        timestamp: 200,
        nodeId: 'cmd-make',
        instanceId: 'trunk-a',
        instanceLabel: 'Trunk',
        message: 'SIP sent INVITE',
        level: 'info',
        source: 'sip',
        sipMessage: {
          direction: 'sent',
          messageType: 'request',
          method: 'INVITE',
          callId: 'call-1',
          from: 'Trunk',
          to: '1001',
        },
      });
    });

    const detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('REGISTER');
    expect(detailText).not.toContain('INVITE');
  });

  it('defaults to the latest call when cleanup register traces arrive after the call', () => {
    const callMessages = [
      {
        id: 'call-1',
        timestamp: 100,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP sent INVITE',
        level: 'info' as const,
        source: 'sip' as const,
        sipMessage: {
          direction: 'sent' as const,
          messageType: 'request' as const,
          method: 'INVITE',
          callId: 'call-1',
          from: '1000',
          to: '1001',
        },
      },
      {
        id: 'call-2',
        timestamp: 101,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP received 200 OK',
        level: 'info' as const,
        source: 'sip' as const,
        sipMessage: {
          direction: 'received' as const,
          messageType: 'response' as const,
          responseCode: 200,
          reasonPhrase: 'OK',
          callId: 'call-1',
          from: '1000',
          to: '1001',
        },
      },
    ];
    const registerMessages = [
      {
        id: 'cleanup-register-1',
        timestamp: 200,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP sent REGISTER',
        level: 'info' as const,
        source: 'sip' as const,
        sipMessage: {
          direction: 'sent' as const,
          messageType: 'request' as const,
          method: 'REGISTER',
          callId: 'register-cleanup-1',
          from: '1000',
        },
      },
      {
        id: 'cleanup-register-2',
        timestamp: 201,
        nodeId: '',
        instanceId: 'inst-1000',
        instanceLabel: '1000',
        message: 'SIP received 200 OK',
        level: 'info' as const,
        source: 'sip' as const,
        sipMessage: {
          direction: 'received' as const,
          messageType: 'response' as const,
          method: 'REGISTER',
          responseCode: 200,
          reasonPhrase: 'OK',
          callId: 'register-cleanup-1',
          from: '1000',
        },
      },
    ];

    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [...callMessages, ...registerMessages],
      registerMessages,
      callMessages,
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    const detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('INVITE');
    expect(detailText).not.toContain('REGISTER');
  });

  it.each([401,407])('keeps the challenge ACK visible and reports the successful INVITE after %i',code=>{
    const messages = [
      handsetSignal(1,{method:'INVITE',direction:'sent',cseq:1}),
      handsetSignal(2,{method:'INVITE',direction:'received',cseq:1,responseCode:code,reasonPhrase:'Challenge'}),
      handsetSignal(3,{method:'ACK',direction:'sent',cseq:1}),
      handsetSignal(4,{method:'INVITE',direction:'sent',cseq:2}),
      handsetSignal(5,{method:'INVITE',direction:'received',cseq:2,responseCode:200,reasonPhrase:'OK'}),
      handsetSignal(6,{method:'ACK',direction:'sent',cseq:2}),
    ];
    expect(buildCallGroups(messages.slice(0,3))[0].status).toContain(String(code));
    expect(buildCallGroups(messages)[0]).toMatchObject({status:'Connected',messageCount:6});
  });

  it('does not treat REGISTER auth challenge 401 as a failed register status', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'register-auth-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP sent REGISTER',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            method: 'REGISTER',
            callId: 'register-auth-call-1',
            from: '1000',
            to: 'pbx',
          },
        },
        {
          id: 'register-auth-2',
          timestamp: 101,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP received 401 Unauthorized',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            responseCode: 401,
            reasonPhrase: 'Unauthorized',
            callId: 'register-auth-call-1',
            from: '1000',
            to: 'pbx',
          },
        },
        {
          id: 'register-auth-3',
          timestamp: 102,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP sent REGISTER',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            method: 'REGISTER',
            callId: 'register-auth-call-1',
            from: '1000',
            to: 'pbx',
          },
        },
        {
          id: 'register-auth-4',
          timestamp: 103,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '1000',
          message: 'SIP received 200 OK',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            responseCode: 200,
            reasonPhrase: 'OK',
            callId: 'register-auth-call-1',
            from: '1000',
            to: 'pbx',
          },
        },
      ],
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    const registerButton = screen.getByRole('button', { name: /1000 Register/i });
    expect(registerButton).toHaveTextContent('200 OK');
    expect(registerButton).not.toHaveTextContent('401 Unauthorized');

    const detail = screen.getByTestId('timeline-detail');
    expect(detail.textContent || '').toContain('401 Unauthorized');
    expect(screen.getByLabelText('401 Unauthorized raw SIP message')).toHaveAccessibleDescription('Authentication challenge');
  });

  it('switches to the latest run when previous run messages are replaced', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'run-a-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP sent INVITE',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'INVITE',
            callId: 'run-a-call',
            from: '4604',
            to: '4603',
          },
        },
      ],
    }));

    render(<ExecutionTimeline />, { wrapper: I18nProvider });

    expect(screen.getByRole('button', { name: /4604 -> 4603/i })).toBeInTheDocument();

    act(() => {
      useExecutionStore.setState((state) => ({
        ...state,
        sipMessages: [
          {
            id: 'run-b-1',
            timestamp: 200,
            nodeId: '',
            instanceId: 'inst-3',
            instanceLabel: '4700',
            message: 'SIP sent INVITE',
            level: 'info',
            source: 'library',
            sipMessage: {
              direction: 'sent',
              messageType: 'request',
              method: 'INVITE',
              callId: 'run-b-call',
              from: '4700',
              to: '4701',
            },
          },
          {
            id: 'run-b-2',
            timestamp: 201,
            nodeId: '',
            instanceId: 'inst-4',
            instanceLabel: '4701',
            message: 'SIP received 404 Not Found',
            level: 'info',
            source: 'library',
            sipMessage: {
              direction: 'received',
              messageType: 'response',
              responseCode: 404,
              reasonPhrase: 'Not Found',
              callId: 'run-b-call',
              from: '4700',
              to: '4701',
            },
          },
        ],
      }));
    });

    expect(screen.queryByRole('button', { name: /4604 -> 4603/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /4700 -> 4701/i })).toBeInTheDocument();
    expect(screen.getByTestId('timeline-detail').textContent || '').toContain('404 Not Found');
  });
});
