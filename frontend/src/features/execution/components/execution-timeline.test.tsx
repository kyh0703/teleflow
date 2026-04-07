import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ExecutionTimeline } from './execution-timeline';
import { useExecutionStore } from '../store/execution-store';

describe('ExecutionTimeline', () => {
  beforeEach(() => {
    useExecutionStore.setState((state) => ({
      ...state,
      status: 'idle',
      activeScenarioId: null,
      nodeStates: {},
      actionLogs: [],
      sipMessages: [],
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

    render(<ExecutionTimeline />);

    expect(screen.getByText('4604')).toBeInTheDocument();
    expect(screen.getByText('PBX')).toBeInTheDocument();
    expect(screen.getByText('4603')).toBeInTheDocument();
    expect(screen.getAllByText('INVITE')).toHaveLength(1);
    expect(screen.getAllByText('180 Ringing')).toHaveLength(1);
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

  it('orders requests before responses when traced timestamps are identical', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      sipMessages: [
        {
          id: 'sip-1',
          timestamp: 100,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP received 480 Temporarily Unavailable',
          level: 'info',
          source: 'library',
          sipMessage: {
            direction: 'received',
            messageType: 'response',
            responseCode: 480,
            reasonPhrase: 'Temporarily unavailable',
            callId: 'very-long-call-id-1',
            from: '4604',
            to: '4603',
          },
        },
        {
          id: 'sip-2',
          timestamp: 100,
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
            callId: 'very-long-call-id-1',
            from: '4604',
            to: '4603',
          },
        },
      ],
    }));

    const { container } = render(<ExecutionTimeline />);
    const textContent = container.querySelector('svg')?.textContent || '';

    expect(textContent.indexOf('INVITE')).toBeGreaterThan(-1);
    expect(textContent.indexOf('480 Temporarily unavailable')).toBeGreaterThan(-1);
    expect(textContent.indexOf('INVITE')).toBeLessThan(textContent.indexOf('480 Temporarily unavailable'));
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
});
