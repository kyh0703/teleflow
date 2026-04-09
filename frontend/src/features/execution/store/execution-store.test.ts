import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtimeListeners = new Map<string, (payload: any) => void>();

vi.mock('../../../../wailsjs/runtime/runtime', () => ({
  EventsOn: vi.fn((eventName: string, handler: (payload: any) => void) => {
    runtimeListeners.set(eventName, handler);
  }),
  EventsOff: vi.fn((...eventNames: string[]) => {
    eventNames.forEach((eventName) => runtimeListeners.delete(eventName));
  }),
}));

import { EXECUTION_EVENTS } from '../types/execution';
import { useExecutionStore } from './execution-store';

describe('execution-store', () => {
  beforeEach(() => {
    runtimeListeners.clear();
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

  it('clears visual execution state when the scenario completes', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({
      scenarioId: 'scenario-1',
      timestamp: 100,
    });
    runtimeListeners.get(EXECUTION_EVENTS.NODE_STATE)?.({
      nodeId: 'evt-1',
      previousState: 'pending',
      newState: 'failed',
      timestamp: 101,
    });
    useExecutionStore.setState((state) => ({
      ...state,
      edgeAnimations: [{ id: 'edge-1', edgeId: 'edge-1', method: 'progress', timestamp: 102, duration: 1000 }],
      actionLogs: [
        {
          id: 'log-1',
          timestamp: 103,
          nodeId: 'evt-1',
          instanceId: 'inst-1',
          message: 'completed',
          level: 'info',
          source: 'action',
        },
      ],
    }));

    runtimeListeners.get(EXECUTION_EVENTS.COMPLETED)?.({
      scenarioId: 'scenario-1',
      timestamp: 104,
    });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.activeScenarioId).toBeNull();
    expect(next.activeTimelineRunId).toBeNull();
    expect(next.nodeStates).toEqual({});
    expect(next.edgeAnimations).toEqual([]);
    expect(next.actionLogs).toHaveLength(1);
    expect(next.timelineRuns).toHaveLength(1);
    expect(next.timelineRuns[0]).toMatchObject({
      scenarioId: 'scenario-1',
      status: 'completed',
    });
  });

  it('starts a new timeline run and clears current SIP messages when a new scenario starts', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'idle',
      activeScenarioId: null,
      activeTimelineRunId: null,
      actionLogs: [
        {
          id: 'log-1',
          timestamp: 150,
          nodeId: 'evt-1',
          instanceId: 'inst-1',
          message: 'kept action log',
          level: 'info',
          source: 'action',
        },
      ],
      sipMessages: [
        {
          id: 'sip-1',
          timestamp: 151,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'old SIP trace',
          level: 'info',
          source: 'sip',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'INVITE',
            callId: 'old-call',
          },
        },
      ],
      timelineRuns: [
        {
          id: 'scenario-1:100',
          scenarioId: 'scenario-1',
          scenarioLabel: 'Scenario A',
          startedAt: 100,
          latestTimestamp: 151,
          completedAt: 151,
          status: 'completed',
          sipMessages: [
            {
              id: 'sip-1',
              timestamp: 151,
              nodeId: '',
              instanceId: 'inst-1',
              instanceLabel: '4604',
              message: 'old SIP trace',
              level: 'info',
              source: 'sip',
              sipMessage: {
                direction: 'sent',
                messageType: 'request',
                method: 'INVITE',
                callId: 'old-call',
              },
            },
          ],
        },
      ],
      scenarioError: 'old failure',
    }));

    runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({
      scenarioId: 'scenario-2',
      timestamp: 200,
    });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('running');
    expect(next.activeScenarioId).toBe('scenario-2');
    expect(next.scenarioError).toBeNull();
    expect(next.actionLogs).toHaveLength(1);
    expect(next.sipMessages).toEqual([]);
    expect(next.activeTimelineRunId).toBe('scenario-2:200');
    expect(next.timelineRuns).toHaveLength(2);
    expect(next.timelineRuns[0]).toMatchObject({
      scenarioId: 'scenario-1',
      status: 'completed',
    });
    expect(next.timelineRuns[1]).toMatchObject({
      id: 'scenario-2:200',
      scenarioId: 'scenario-2',
      scenarioLabel: 'scenario-2',
      status: 'running',
      sipMessages: [],
    });
  });

  it('preserves failed status and scenario error when the scenario fails', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'running',
      activeScenarioId: 'scenario-1',
      activeTimelineRunId: 'scenario-1:90',
      nodeStates: {
        'evt-1': {
          nodeId: 'evt-1',
          status: 'failed',
          startedAt: 100,
          completedAt: 101,
        },
      },
      timelineRuns: [
        {
          id: 'scenario-1:90',
          scenarioId: 'scenario-1',
          scenarioLabel: 'Scenario 1',
          startedAt: 90,
          latestTimestamp: 101,
          status: 'running',
          sipMessages: [],
        },
      ],
      edgeAnimations: [{ id: 'edge-1', edgeId: 'edge-1', method: 'progress', timestamp: 102, duration: 1000 }],
      scenarioError: 'boom',
    }));

    runtimeListeners.get(EXECUTION_EVENTS.FAILED)?.({
      error: 'boom',
      timestamp: 103,
    });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('failed');
    expect(next.activeScenarioId).toBeNull();
    expect(next.activeTimelineRunId).toBeNull();
    expect(next.nodeStates).toEqual({
      'evt-1': {
        nodeId: 'evt-1',
        status: 'failed',
        startedAt: 100,
        completedAt: 101,
      },
    });
    expect(next.edgeAnimations).toEqual([]);
    expect(next.scenarioError).toBe('boom');
    expect(next.timelineRuns[0]).toMatchObject({
      status: 'failed',
      completedAt: 103,
    });
  });

  it('clears visual execution state when the scenario stops', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'running',
      activeScenarioId: 'scenario-1',
      activeTimelineRunId: 'scenario-1:190',
      nodeStates: {
        'evt-2': {
          nodeId: 'evt-2',
          status: 'completed',
          startedAt: 200,
          completedAt: 201,
        },
      },
      timelineRuns: [
        {
          id: 'scenario-1:190',
          scenarioId: 'scenario-1',
          scenarioLabel: 'Scenario 1',
          startedAt: 190,
          latestTimestamp: 201,
          status: 'running',
          sipMessages: [],
        },
      ],
    }));

    runtimeListeners.get(EXECUTION_EVENTS.STOPPED)?.({
      timestamp: 202,
    });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.activeScenarioId).toBeNull();
    expect(next.activeTimelineRunId).toBeNull();
    expect(next.nodeStates).toEqual({});
    expect(next.timelineRuns[0]).toMatchObject({
      status: 'stopped',
      completedAt: 202,
    });
  });

  it('clears visual execution state when engine sync reports that execution stopped', () => {
    const { actions } = useExecutionStore.getState();

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'running',
      activeScenarioId: 'scenario-1',
      nodeStates: {
        'evt-3': {
          nodeId: 'evt-3',
          status: 'running',
          startedAt: 210,
        },
      },
      edgeAnimations: [{ id: 'edge-2', edgeId: 'edge-2', method: 'progress', timestamp: 211, duration: 1000 }],
    }));

    actions.syncEngineRunningState(false, null);

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.activeScenarioId).toBeNull();
    expect(next.activeTimelineRunId).toBeNull();
    expect(next.nodeStates).toEqual({});
    expect(next.edgeAnimations).toEqual([]);
  });

  it('ignores stale running sync results after stop already reset the execution state', () => {
    const { actions } = useExecutionStore.getState();
    const staleEpoch = useExecutionStore.getState().engineSyncEpoch;

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'running',
      activeScenarioId: 'scenario-1',
      nodeStates: {
        'evt-4': {
          nodeId: 'evt-4',
          status: 'running',
          startedAt: 220,
        },
      },
    }));

    actions.syncEngineRunningState(false, null);
    actions.syncEngineRunningState(true, 'scenario-1', staleEpoch);

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.activeScenarioId).toBeNull();
    expect(next.activeTimelineRunId).toBeNull();
    expect(next.nodeStates).toEqual({});
  });

  it('accepts running sync results that match the current engine sync epoch', () => {
    const { actions } = useExecutionStore.getState();
    const currentEpoch = useExecutionStore.getState().engineSyncEpoch;

    actions.syncEngineRunningState(true, 'scenario-1', currentEpoch);

    const next = useExecutionStore.getState();
    expect(next.status).toBe('running');
    expect(next.activeScenarioId).toBe('scenario-1');
  });

  it('replaces edge animations with the current active stream set', () => {
    const { actions } = useExecutionStore.getState();

    actions.syncEdgeAnimations([
      { id: 'edge-1', edgeId: 'edge-1', method: 'progress', timestamp: 100, duration: 1200 },
    ]);
    actions.syncEdgeAnimations([
      { id: 'edge-2', edgeId: 'edge-2', method: 'progress', timestamp: 200, duration: 1200 },
    ]);

    const next = useExecutionStore.getState();
    expect(next.edgeAnimations).toEqual([
      { id: 'edge-2', edgeId: 'edge-2', method: 'progress', timestamp: 200, duration: 1200 },
    ]);
  });

  it('preserves instance display labels from action log events', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({
      scenarioId: 'scenario-1',
      timestamp: 250,
    });
    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 300,
      nodeId: 'evt-1',
      instanceId: 'inst-1',
      instanceLabel: '4300',
      scenarioName: 'Scenario 1',
      message: 'Registered DN 4300',
      level: 'info',
      sipMessage: {
        direction: 'sent',
        method: 'REGISTER',
      },
    });

    const next = useExecutionStore.getState();
    expect(next.actionLogs).toHaveLength(1);
    expect(next.actionLogs[0]).toMatchObject({
      instanceId: 'inst-1',
      instanceLabel: '4300',
      scenarioName: 'Scenario 1',
    });
    expect(next.sipMessages[0]).toMatchObject({
      instanceId: 'inst-1',
      instanceLabel: '4300',
    });
    expect(next.timelineRuns[0]).toMatchObject({
      scenarioId: 'scenario-1',
      scenarioLabel: 'Scenario 1',
    });
    expect(next.timelineRuns[0].sipMessages[0]).toMatchObject({
      instanceLabel: '4300',
    });
  });

  it('normalizes traced SIP response logs into the SIP source bucket', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({
      scenarioId: 'scenario-1',
      timestamp: 300,
    });
    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      sequence: 42,
      timestamp: 301,
      nodeId: '',
      instanceId: 'inst-1',
      instanceLabel: '4604',
      message: 'SIP received 200 OK',
      level: 'info',
      source: 'library',
      sipMessage: {
        direction: 'received',
        messageType: 'response',
        responseCode: 200,
        reasonPhrase: 'OK',
        callId: 'sip-call-1',
      },
    });

    const next = useExecutionStore.getState();
    expect(next.actionLogs[0].source).toBe('sip');
    expect(next.sipMessages[0].sequence).toBe(42);
    expect(next.sipMessages[0].source).toBe('sip');
    expect(next.sipMessages[0].sipMessage).toMatchObject({
      messageType: 'response',
      responseCode: 200,
      reasonPhrase: 'OK',
      callId: 'sip-call-1',
    });
    expect(next.timelineRuns[0].sipMessages[0].source).toBe('sip');
  });
});
