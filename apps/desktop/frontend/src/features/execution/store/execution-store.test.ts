import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtimeListeners = new Map<string, (payload: any) => void>();

vi.mock('@wailsio/runtime', () => ({
  Events: {
    On: vi.fn((eventName: string, handler: (payload: any) => void) => {
      runtimeListeners.set(eventName, handler);
    }),
    Off: vi.fn((...eventNames: string[]) => {
      eventNames.forEach((eventName) => runtimeListeners.delete(eventName));
    }),
  },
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
      timelinePrimedForRun: false,
      nodeStates: {},
      instanceStates: {},
      actionLogs: [],
      sipMessages: [],
      registerMessages: [],
      callMessages: [],
      edgeAnimations: [],
      scenarioError: null,
      lastRunResult: null,
    }));
  });

  it('returns to idle and preserves the last completed run summary when the scenario completes', () => {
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
    runtimeListeners.get(EXECUTION_EVENTS.INSTANCE_STATE)?.({
      instanceId: 'sip-1',
      phase: 'register',
      previousState: 'pending',
      newState: 'completed',
      timestamp: 102,
    });
    useExecutionStore.setState((state) => ({
      ...state,
      edgeAnimations: [{ id: 'edge-1', edgeId: 'edge-1', method: 'progress', timestamp: 103, duration: 1000 }],
      actionLogs: [
        {
          id: 'log-1',
          timestamp: 104,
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
      timestamp: 105,
    });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.activeScenarioId).toBeNull();
    expect(next.nodeStates).toEqual({
      'evt-1': {
        nodeId: 'evt-1',
        status: 'failed',
        completedAt: 101,
      },
    });
    expect(next.instanceStates).toEqual({
      'sip-1': {
        instanceId: 'sip-1',
        phase: 'register',
        status: 'completed',
        completedAt: 102,
      },
    });
    expect(next.edgeAnimations).toEqual([]);
    expect(next.actionLogs).toHaveLength(1);
    expect(next.lastRunResult).toMatchObject({
      outcome: 'completed',
      scenarioId: 'scenario-1',
      finishedAt: 105,
      nodeStates: {
        'evt-1': {
          nodeId: 'evt-1',
          status: 'failed',
          completedAt: 101,
        },
      },
    });
  });

  it('clears timeline SIP messages when a new scenario starts', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'idle',
      activeScenarioId: null,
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
      registerMessages: [],
      callMessages: [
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
      scenarioError: 'old failure',
      lastRunResult: {
        outcome: 'failed',
        scenarioId: 'scenario-1',
        finishedAt: 199,
        failedNodeId: 'evt-old',
        failureReason: 'old failure',
        nodeStates: {
          'evt-old': {
            nodeId: 'evt-old',
            status: 'failed',
            completedAt: 198,
          },
        },
        instanceStates: {},
      },
      nodeStates: {
        'evt-old': {
          nodeId: 'evt-old',
          status: 'failed',
          completedAt: 198,
        },
      },
    }));

    runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({
      scenarioId: 'scenario-2',
      timestamp: 200,
    });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('running');
    expect(next.activeScenarioId).toBe('scenario-2');
    expect(next.scenarioError).toBeNull();
    expect(next.lastRunResult).toBeNull();
    expect(next.nodeStates).toEqual({});
    expect(next.actionLogs).toHaveLength(1);
    expect(next.sipMessages).toEqual([]);
    expect(next.callMessages).toEqual([]);
    expect(next.registerMessages).toEqual([]);
  });

  it('ignores stale stopped sync results after a scenario start event', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();
    actions.reset({ clearInspection: false });
    const staleEpoch = useExecutionStore.getState().engineSyncEpoch;

    runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({
      scenarioId: 'scenario-2',
      timestamp: 200,
    });
    actions.syncEngineRunningState(false, 'scenario-2', staleEpoch);

    const next = useExecutionStore.getState();
    expect(next.status).toBe('running');
    expect(next.activeScenarioId).toBe('scenario-2');
    expect(next.lastRunResult).toBeNull();
  });

  it('preserves pre-start register traces when scenario started arrives after SIP trace collection', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 190,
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
      },
    });

    runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({
      scenarioId: 'scenario-3',
      timestamp: 200,
    });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('running');
    expect(next.timelinePrimedForRun).toBe(true);
    expect(next.sipMessages).toHaveLength(1);
    expect(next.registerMessages).toHaveLength(1);
    expect(next.callMessages).toEqual([]);
  });

  it('keeps method-less register responses in the register timeline stream by Call-ID', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 190,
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
        callId: 'register-call-1',
      },
    });

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 191,
      nodeId: '',
      instanceId: 'inst-1000',
      instanceLabel: '1000',
      message: 'SIP received 401 Unauthorized',
      level: 'info',
      source: 'sip',
      sipMessage: {
        direction: 'received',
        messageType: 'response',
        responseCode: 401,
        reasonPhrase: 'Unauthorized',
        callId: 'register-call-1',
      },
    });

    const next = useExecutionStore.getState();
    expect(next.sipMessages).toHaveLength(2);
    expect(next.registerMessages).toHaveLength(2);
    expect(next.registerMessages[1].sipMessage).toMatchObject({
      responseCode: 401,
      reasonPhrase: 'Unauthorized',
      callId: 'register-call-1',
    });
    expect(next.callMessages).toEqual([]);
  });

  it('promotes earlier method-less responses when the matching REGISTER request arrives later', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 190,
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
        callId: 'register-call-1001',
      },
    });

    expect(useExecutionStore.getState().registerMessages).toEqual([]);
    expect(useExecutionStore.getState().callMessages).toHaveLength(1);

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 191,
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
        callId: 'register-call-1001',
      },
    });

    const next = useExecutionStore.getState();
    expect(next.sipMessages).toHaveLength(2);
    expect(next.callMessages).toEqual([]);
    expect(next.registerMessages).toHaveLength(2);
    expect(next.registerMessages.map((message) => message.message)).toEqual([
      'SIP received 200 OK',
      'SIP sent REGISTER',
    ]);
  });

  it('classifies REGISTER requests from the action log message when the SIP method is missing', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 190,
      nodeId: '',
      instanceId: 'inst-1000',
      instanceLabel: '1000',
      message: 'SIP sent REGISTER',
      level: 'info',
      source: 'sip',
      sipMessage: {
        direction: 'sent',
        messageType: 'request',
        callId: 'register-call-1000',
      },
    });

    const next = useExecutionStore.getState();
    expect(next.callMessages).toEqual([]);
    expect(next.registerMessages).toHaveLength(1);
    expect(next.registerMessages[0]).toMatchObject({
      instanceId: 'inst-1000',
      instanceLabel: '1000',
    });
  });

  it('keeps method-less call responses in the call timeline stream by Call-ID', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 195,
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
      },
    });

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 196,
      nodeId: '',
      instanceId: 'inst-1000',
      instanceLabel: '1000',
      message: 'SIP received 180 Ringing',
      level: 'info',
      source: 'sip',
      sipMessage: {
        direction: 'received',
        messageType: 'response',
        responseCode: 180,
        reasonPhrase: 'Ringing',
        callId: 'call-1',
      },
    });

    const next = useExecutionStore.getState();
    expect(next.sipMessages).toHaveLength(2);
    expect(next.callMessages).toHaveLength(2);
    expect(next.callMessages[1].sipMessage).toMatchObject({
      responseCode: 180,
      reasonPhrase: 'Ringing',
      callId: 'call-1',
    });
    expect(next.registerMessages).toEqual([]);
  });

  it('preserves raw SIP text on action logs and timeline streams', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    const raw = [
      'INVITE sip:1001@pbx.local SIP/2.0',
      'Via: SIP/2.0/UDP 127.0.0.1:15060;branch=z9hG4bK-raw',
      'Call-ID: raw-call-1',
      'Content-Length: 0',
      '',
      '',
    ].join('\r\n');

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 197,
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
        callId: 'raw-call-1',
        raw,
      },
    });

    const next = useExecutionStore.getState();
    expect(next.actionLogs[0].sipMessage?.raw).toBe(raw);
    expect(next.sipMessages[0].sipMessage?.raw).toBe(raw);
    expect(next.callMessages[0].sipMessage?.raw).toBe(raw);
  });

  it('preserves failed status and scenario error when the scenario fails', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'running',
      activeScenarioId: 'scenario-1',
      nodeStates: {
        'evt-1': {
          nodeId: 'evt-1',
          status: 'failed',
          startedAt: 100,
          completedAt: 101,
        },
      },
      instanceStates: {
        'sip-1': {
          instanceId: 'sip-1',
          phase: 'register',
          status: 'completed',
          startedAt: 90,
          completedAt: 95,
        },
      },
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
    expect(next.nodeStates).toEqual({
      'evt-1': {
        nodeId: 'evt-1',
        status: 'failed',
        startedAt: 100,
        completedAt: 101,
      },
    });
    expect(next.instanceStates).toEqual({
      'sip-1': {
        instanceId: 'sip-1',
        phase: 'register',
        status: 'completed',
        startedAt: 90,
        completedAt: 95,
      },
    });
    expect(next.edgeAnimations).toEqual([]);
    expect(next.scenarioError).toBe('boom');
    expect(next.lastRunResult).toMatchObject({
      outcome: 'failed',
      scenarioId: 'scenario-1',
      finishedAt: 103,
      failedNodeId: 'evt-1',
      failureReason: 'boom',
      nodeStates: {
        'evt-1': {
          nodeId: 'evt-1',
          status: 'failed',
          startedAt: 100,
          completedAt: 101,
        },
      },
    });
  });

  it('ignores stale running sync results after a scenario failure', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();
    const staleEpoch = useExecutionStore.getState().engineSyncEpoch;

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'running',
      activeScenarioId: 'scenario-1',
      nodeStates: {
        'evt-1': {
          nodeId: 'evt-1',
          status: 'failed',
          startedAt: 100,
          completedAt: 101,
        },
      },
    }));

    runtimeListeners.get(EXECUTION_EVENTS.FAILED)?.({
      error: 'boom',
      timestamp: 103,
    });
    actions.syncEngineRunningState(true, 'scenario-1', staleEpoch);

    const next = useExecutionStore.getState();
    expect(next.status).toBe('failed');
    expect(next.activeScenarioId).toBeNull();
    expect(next.scenarioError).toBe('boom');
    expect(next.lastRunResult).toMatchObject({
      outcome: 'failed',
      failedNodeId: 'evt-1',
      failureReason: 'boom',
    });
  });

  it('clears visual execution state when the scenario stops', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'running',
      activeScenarioId: 'scenario-1',
      nodeStates: {
        'evt-2': {
          nodeId: 'evt-2',
          status: 'completed',
          startedAt: 200,
          completedAt: 201,
        },
      },
      instanceStates: {
        'sip-2': {
          instanceId: 'sip-2',
          phase: 'register',
          status: 'completed',
          startedAt: 150,
          completedAt: 180,
        },
      },
    }));

    runtimeListeners.get(EXECUTION_EVENTS.STOPPED)?.({
      timestamp: 202,
    });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.activeScenarioId).toBeNull();
    expect(next.nodeStates).toEqual({});
    expect(next.instanceStates).toEqual({});
    expect(next.lastRunResult).toBeNull();
  });

  it('can clear logs for a start attempt without erasing the last failed run inspection state', () => {
    const { actions } = useExecutionStore.getState();

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'failed',
      nodeStates: {
        'evt-1': {
          nodeId: 'evt-1',
          status: 'failed',
          completedAt: 101,
        },
      },
      actionLogs: [
        {
          id: 'log-1',
          timestamp: 102,
          nodeId: 'evt-1',
          instanceId: 'inst-1',
          message: 'failed',
          level: 'error',
          source: 'action',
        },
      ],
      lastRunResult: {
        outcome: 'failed',
        scenarioId: 'scenario-1',
        finishedAt: 103,
        failedNodeId: 'evt-1',
        failureReason: 'boom',
        nodeStates: {
          'evt-1': {
            nodeId: 'evt-1',
            status: 'failed',
            completedAt: 101,
          },
        },
        instanceStates: {},
      },
    }));

    actions.reset({ clearInspection: false });

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.actionLogs).toEqual([]);
    expect(next.nodeStates).toEqual({
      'evt-1': {
        nodeId: 'evt-1',
        status: 'failed',
        completedAt: 101,
      },
    });
    expect(next.lastRunResult).toMatchObject({
      outcome: 'failed',
      failedNodeId: 'evt-1',
      failureReason: 'boom',
    });
  });

  it('returns to idle and preserves a last run summary when engine sync reports that execution stopped', () => {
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
      instanceStates: {
        'sip-3': {
          instanceId: 'sip-3',
          phase: 'register',
          status: 'running',
          startedAt: 205,
        },
      },
      edgeAnimations: [{ id: 'edge-2', edgeId: 'edge-2', method: 'progress', timestamp: 211, duration: 1000 }],
    }));

    actions.syncEngineRunningState(false, null);

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.activeScenarioId).toBeNull();
    expect(next.nodeStates).toEqual({
      'evt-3': {
        nodeId: 'evt-3',
        status: 'completed',
        startedAt: 210,
        completedAt: expect.any(Number),
      },
    });
    expect(next.instanceStates).toEqual({
      'sip-3': {
        instanceId: 'sip-3',
        phase: 'register',
        status: 'completed',
        startedAt: 205,
        completedAt: expect.any(Number),
      },
    });
    expect(next.edgeAnimations).toEqual([]);
    expect(next.lastRunResult).toMatchObject({
      outcome: 'completed',
      scenarioId: 'scenario-1',
      nodeStates: {
        'evt-3': {
          nodeId: 'evt-3',
          status: 'completed',
          startedAt: 210,
          completedAt: expect.any(Number),
        },
      },
    });
    expect(next.lastRunResult?.finishedAt).toEqual(expect.any(Number));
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
      instanceStates: {
        'sip-4': {
          instanceId: 'sip-4',
          phase: 'register',
          status: 'running',
          startedAt: 215,
        },
      },
    }));

    actions.syncEngineRunningState(false, null);
    actions.syncEngineRunningState(true, 'scenario-1', staleEpoch);

    const next = useExecutionStore.getState();
    expect(next.status).toBe('idle');
    expect(next.activeScenarioId).toBeNull();
    expect(next.nodeStates).toEqual({
      'evt-4': {
        nodeId: 'evt-4',
        status: 'completed',
        startedAt: 220,
        completedAt: expect.any(Number),
      },
    });
    expect(next.instanceStates).toEqual({
      'sip-4': {
        instanceId: 'sip-4',
        phase: 'register',
        status: 'completed',
        startedAt: 215,
        completedAt: expect.any(Number),
      },
    });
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

  it('stores instance register runtime events separately from node execution state', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.INSTANCE_STATE)?.({
      instanceId: 'sip-1',
      phase: 'register',
      previousState: 'pending',
      newState: 'running',
      timestamp: 250,
    });
    runtimeListeners.get(EXECUTION_EVENTS.INSTANCE_STATE)?.({
      instanceId: 'sip-1',
      phase: 'register',
      previousState: 'running',
      newState: 'completed',
      timestamp: 275,
    });

    const next = useExecutionStore.getState();
    expect(next.instanceStates).toEqual({
      'sip-1': {
        instanceId: 'sip-1',
        phase: 'register',
        status: 'completed',
        startedAt: 250,
        completedAt: 275,
      },
    });
    expect(next.nodeStates).toEqual({});
  });

  it('preserves instance display labels from action log events', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

    runtimeListeners.get(EXECUTION_EVENTS.ACTION_LOG)?.({
      timestamp: 300,
      nodeId: 'evt-1',
      instanceId: 'inst-1',
      instanceLabel: '4300',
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
    });
    expect(next.sipMessages[0]).toMatchObject({
      instanceId: 'inst-1',
      instanceLabel: '4300',
    });
    expect(next.registerMessages[0]).toMatchObject({
      instanceId: 'inst-1',
      instanceLabel: '4300',
    });
  });

  it('normalizes traced SIP response logs into the SIP source bucket', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();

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
        method: 'INVITE',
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
      method: 'INVITE',
      responseCode: 200,
      reasonPhrase: 'OK',
      callId: 'sip-call-1',
    });
    expect(next.callMessages[0].sipMessage).toMatchObject({
      messageType: 'response',
      method: 'INVITE',
      responseCode: 200,
    });
  });
});
