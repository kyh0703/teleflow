import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ExecutionTimeline } from './execution-timeline';
import { useExecutionStore } from '../store/execution-store';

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

  it('pairs sent and received traces into a single PBX hop row', () => {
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

    const { container } = render(<ExecutionTimeline />);

    expect(screen.getByText('4604')).toBeInTheDocument();
    expect(screen.getByText('PBX')).toBeInTheDocument();
    expect(screen.getByText('4603')).toBeInTheDocument();
    expect(screen.getAllByText('INVITE')).toHaveLength(1);
    expect(screen.getAllByText('180 Ringing')).toHaveLength(1);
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

    render(<ExecutionTimeline />);

    expect(screen.getByText(/100 Trying/)).toBeInTheDocument();
    expect(screen.getByText(/ACK/)).toBeInTheDocument();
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

    render(<ExecutionTimeline />);

    expect(screen.queryByText('Raw SIP Message')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('INVITE raw SIP message'));

    expect(screen.getByText('Raw SIP Message')).toBeInTheDocument();
    expect(screen.getByText(/Sent · INVITE/)).toBeInTheDocument();
    expect(screen.getByText(/INVITE sip:4603@pbx.example.com SIP\/2.0/)).toBeInTheDocument();
    expect(screen.getByText(/Via: SIP\/2.0\/UDP 127.0.0.1:15060/)).toBeInTheDocument();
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

    render(<ExecutionTimeline />);

    fireEvent.click(screen.getByLabelText('ACK raw SIP message'));

    expect(screen.getByText('Raw SIP Message')).toBeInTheDocument();
    expect(screen.getByText('Raw SIP unavailable')).toBeInTheDocument();
  });

  it('keeps a visual PBX ladder even when only one local instance is present', () => {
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

    const { container } = render(<ExecutionTimeline />);

    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('4604')).toBeInTheDocument();
    expect(screen.getByText('PBX')).toBeInTheDocument();
    expect(screen.getAllByText('4603').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('INVITE');
    expect(container.textContent).toContain('180 Ringing');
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

    const { container } = render(<ExecutionTimeline />);
    const textContent = container.querySelector('svg')?.textContent || '';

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

    const { container } = render(<ExecutionTimeline />);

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

    render(<ExecutionTimeline />);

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

    render(<ExecutionTimeline />);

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

    render(<ExecutionTimeline />);

    expect(screen.getByText('Register')).toBeInTheDocument();
    expect(screen.queryByText('Calls')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1000 Register/i })).toBeInTheDocument();
    expect(screen.getByTestId('timeline-detail').textContent || '').toContain('REGISTER');
    expect(screen.getByTestId('timeline-detail').textContent || '').toContain('401 Unauthorized');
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

    render(<ExecutionTimeline />);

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

    render(<ExecutionTimeline />);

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

    render(<ExecutionTimeline />);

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

    render(<ExecutionTimeline />);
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

    render(<ExecutionTimeline />);

    const detailText = screen.getByTestId('timeline-detail').textContent || '';
    expect(detailText).toContain('INVITE');
    expect(detailText).not.toContain('REGISTER');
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

    const { container } = render(<ExecutionTimeline />);

    const registerButton = screen.getByRole('button', { name: /1000 Register/i });
    expect(registerButton).toHaveTextContent('200 OK');
    expect(registerButton).not.toHaveTextContent('401 Unauthorized');

    const detail = screen.getByTestId('timeline-detail');
    expect(detail.textContent || '').toContain('401 Unauthorized');
    expect(container.querySelectorAll('path[stroke="#ef4444"]')).toHaveLength(0);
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

    render(<ExecutionTimeline />);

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
