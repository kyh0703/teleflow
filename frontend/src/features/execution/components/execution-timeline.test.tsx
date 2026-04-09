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
      activeTimelineRunId: null,
      nodeStates: {},
      actionLogs: [],
      sipMessages: [],
      timelineRuns: [],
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

  it('shows a scenario selector and switches the timeline by scenario run', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      timelineRuns: [
        {
          id: 'scenario-a:100',
          scenarioId: 'scenario-a',
          scenarioLabel: 'Scenario A',
          startedAt: 100,
          latestTimestamp: 103,
          status: 'completed',
          sipMessages: [
            {
              id: 'scenario-a-call-1',
              timestamp: 100,
              nodeId: '',
              instanceId: 'inst-1',
              instanceLabel: '4604',
              message: 'SIP sent INVITE',
              level: 'info',
              source: 'sip',
              scenarioName: 'Scenario A',
              sipMessage: {
                direction: 'sent',
                messageType: 'request',
                method: 'INVITE',
                callId: 'scenario-a-call',
                from: '4604',
                to: '4603',
              },
            },
            {
              id: 'scenario-a-call-2',
              timestamp: 103,
              nodeId: '',
              instanceId: 'inst-2',
              instanceLabel: '4603',
              message: 'SIP received 180 Ringing',
              level: 'info',
              source: 'sip',
              scenarioName: 'Scenario A',
              sipMessage: {
                direction: 'received',
                messageType: 'response',
                responseCode: 180,
                reasonPhrase: 'Ringing',
                callId: 'scenario-a-call',
                from: '4604',
                to: '4603',
              },
            },
          ],
        },
        {
          id: 'scenario-b:200',
          scenarioId: 'scenario-b',
          scenarioLabel: 'Scenario B',
          startedAt: 200,
          latestTimestamp: 201,
          status: 'failed',
          sipMessages: [
            {
              id: 'scenario-b-call-1',
              timestamp: 200,
              nodeId: '',
              instanceId: 'inst-3',
              instanceLabel: '4700',
              message: 'SIP sent INVITE',
              level: 'info',
              source: 'sip',
              scenarioName: 'Scenario B',
              sipMessage: {
                direction: 'sent',
                messageType: 'request',
                method: 'INVITE',
                callId: 'scenario-b-call',
                from: '4700',
                to: '4701',
              },
            },
            {
              id: 'scenario-b-call-2',
              timestamp: 201,
              nodeId: '',
              instanceId: 'inst-4',
              instanceLabel: '4701',
              message: 'SIP received 404 Not Found',
              level: 'info',
              source: 'sip',
              scenarioName: 'Scenario B',
              sipMessage: {
                direction: 'received',
                messageType: 'response',
                responseCode: 404,
                reasonPhrase: 'Not Found',
                callId: 'scenario-b-call',
                from: '4700',
                to: '4701',
              },
            },
          ],
        },
      ],
    }));

    render(<ExecutionTimeline />);

    expect(screen.getByRole('button', { name: /Scenario B/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Scenario A/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /4700 -> 4701/i })).toBeInTheDocument();
    expect(screen.getByTestId('timeline-detail').textContent || '').toContain('404 Not Found');

    fireEvent.click(screen.getByRole('button', { name: /Scenario A/i }));

    expect(screen.getByRole('button', { name: /4604 -> 4603/i })).toBeInTheDocument();
    expect(screen.getByTestId('timeline-detail').textContent || '').toContain('180 Ringing');
    expect(screen.getByTestId('timeline-detail').textContent || '').not.toContain('404 Not Found');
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
