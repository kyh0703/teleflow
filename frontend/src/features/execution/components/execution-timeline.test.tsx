import { render, screen } from '@testing-library/react';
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
});
