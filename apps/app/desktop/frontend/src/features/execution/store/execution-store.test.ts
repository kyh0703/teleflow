import { act, renderHook } from '@testing-library/react';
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
import { useExecutionStore, useExecutionInstanceStates, useExecutionNodeState, useExecutionNodeStates, useRegistrations } from './execution-store';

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
      registrations: {},
      registrationScenarioId: undefined,
    }));
  });

  it('does not show a different handset scenario as registered when its template IDs match', () => {
    const { actions } = useExecutionStore.getState();
    actions.startListening();
    runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({ scenarioId: 'incoming', timestamp: 1 });
    runtimeListeners.get(EXECUTION_EVENTS.INSTANCE_STATE)?.({ instanceId: 'ws-phone', phase: 'register', newState: 'completed', timestamp: 2 });
    runtimeListeners.get(EXECUTION_EVENTS.NODE_STATE)?.({ nodeId: 'release', newState: 'completed', timestamp: 3 });
    runtimeListeners.get(EXECUTION_EVENTS.COMPLETED)?.({ scenarioId: 'incoming', timestamp: 4 });
    const { result, rerender } = renderHook((id: string) => ({
      phone: useExecutionInstanceStates(id)['ws-phone']?.status,
      step: useExecutionNodeState('release', id)?.status,
      progress: useExecutionNodeStates(id).release?.status,
    }), { initialProps: 'outgoing' });
    expect(result.current).toEqual({ phone: undefined, step: undefined, progress: undefined });
    rerender('incoming');
    expect(result.current).toEqual({ phone: 'completed', step: 'completed', progress: 'completed' });
  });

  it('keeps traffic per leg and prevents stale samples from restarting a finished leg', () => {
    useExecutionStore.getState().actions.startListening();
    const start = (logRunId: string) => runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({ scenarioId: 's', logRunId });
    start('one');
    const sample = { sipCallId: 'wire', instanceId: 'alice', timestamp: 100, logRunId: 'one', sent: 4, received: 0, rxActive: true, rxEnabled: true, final: false };
    const emit = (patch: Partial<typeof sample>) => runtimeListeners.get('scenario:rtp-traffic')?.({ data: { ...sample, ...patch } });
    emit({});
    emit({ timestamp: 600, received: 11, sent: 20 });
    emit({ timestamp: 200, received: 1 });
    emit({ instanceId: 'bob', received: 4 });
    const points = () => Object.values(useExecutionStore.getState().rtpTraffic);
    expect(points()).toMatchObject([{ sent: 20, received: 11, rxSince: 600 }, { received: 4 }]);
    emit({ timestamp: 1300, final: true, received: 18 });
    emit({ timestamp: 1400, received: 22 });
    expect(points()[0]).toMatchObject({ received: 18, final: true });
    runtimeListeners.get(EXECUTION_EVENTS.COMPLETED)?.({ scenarioId: 's', timestamp: 1500 });
    start('two');
    emit({ timestamp: 1800 });
    expect(points()).toEqual([]);
  });

  it('keeps snapshots by wire Call-ID, ignores unrelated runs and does not invent missing metrics', () => {
    useExecutionStore.getState().actions.startListening();
    const start = (logRunId: string) => runtimeListeners.get(EXECUTION_EVENTS.STARTED)?.({ data: { logRunId, scenarioId: 's', timestamp: 0 } });
    const point = { instanceId: 'alice', logRunId: 'run1', sipCallId: 'a', callId: 'primary', rtpStartedAt: 100, timestamp: 350,
      rtpTrend: { received: 9, lost: 1, expectedForLoss: 10, jitterMs: 0, mos: null } };
    start('run1');
    const progress = runtimeListeners.get('scenario:rtp-trend');
    progress?.({ data: point });
    progress?.({ data: { ...point, sipCallId: 'b' } });
    progress?.({ data: { ...point, sipCallId: undefined } });
    runtimeListeners.get('scenario:rtp-quality')?.({ data: {
      instanceId: 'alice', logRunId: 'run1', sipCallId: 'a', callId: 'primary', rtpStartedAt: 100, timestamp: 600,
      rtpQuality: { received: 24, lost: 1, expectedForLoss: 25, jitterMs: 2, mos: 3.9 },
    } });
    runtimeListeners.get(EXECUTION_EVENTS.COMPLETED)?.({ scenarioId: 's', timestamp: 700 });
    const saved = useExecutionStore.getState().rtpByCall;
    expect(Object.keys(saved)).toHaveLength(2);
    expect(saved[':a']).toEqual([
      { instanceId: 'alice', startedAt: 100, at: 350, received: 9, lost: 1, lossPercent: 10, jitterMs: 0, mos: null, final: false },
      { instanceId: 'alice', startedAt: 100, at: 600, received: 24, lost: 1, lossPercent: 4, jitterMs: 2, mos: 3.9, final: true },
    ]);
    start('run2');
    progress?.({ data: point });
    expect(useExecutionStore.getState().rtpByCall).toEqual({});
    progress?.({ data: { ...point, logRunId: 'run2', rtpTrend: { received: 1, lost: 0, expectedForLoss: 0 } } });
    expect(useExecutionStore.getState().rtpByCall[':a'][0].lossPercent).toBeNull();
  });

  it('retains brief loss, jitter and MOS excursions separately for each receiver when live history rolls over', () => {
    useExecutionStore.getState().actions.startListening();
    runtimeListeners.get('scenario:started')?.({ scenarioId: 'test', logRunId: 'live' });
    const progress = runtimeListeners.get('scenario:rtp-trend');
    for (let i = 0; i < 500; i++) {
      for (const [index, instanceId] of ['a', 'b'].entries()) {
        progress?.({
          instanceId, sipCallId: 'line', logRunId: 'live', timestamp: 1000 + i * 250, rtpStartedAt: 1000,
          rtpTrend: { received: 99, expectedForLoss: 100, lost: i === 1 ? 12 + index : 1, jitterMs: i === 3 ? 32 + index : 1, mos: i === 5 ? 2 + index : 4 },
        });
      }
    }
    const retained = useExecutionStore.getState().rtpByCall[':line'];
    expect(retained.length).toBeLessThanOrEqual(600);
    for (const instanceId of ['a', 'b']) {
      const times = retained.filter((point) => point.instanceId === instanceId).map((point) => point.at);
      expect(times).toEqual(expect.arrayContaining([1000, 1250, 1750, 2250, 125750]));
    }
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

  it('keeps the action summary in the log without inventing a third INVITE after a retransmit', () => {
    const { actions } = useExecutionStore.getState();
    const invite = {
      timestamp: 100, nodeId: 'incoming', instanceId: 'receiver', level: 'info' as const,
      sipMessage: { direction: 'received' as const, method: 'INVITE', callId: 'wire-call' },
    };
    actions.addActionLog({ ...invite, source: 'sip', message: 'SIP received INVITE', sequence: 10 });
    actions.addActionLog({ ...invite, source: 'sip', message: 'SIP received INVITE', sequence: 11 });
    actions.addActionLog({ ...invite, source: 'action', message: 'Incoming event received', sequence: 12 });
    const { actionLogs, callMessages, sipMessages } = useExecutionStore.getState();
    expect(actionLogs.at(-1)?.sipMessage?.callId).toBe('wire-call');
    expect(callMessages.map((log) => log.sequence)).toEqual([10, 11]);
    expect(sipMessages.map((log) => log.sequence)).toEqual([10, 11]);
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

  describe('registrations', () => {
    const registrar = 'udp://10.0.0.5:5060';
    const forbidden = { status: 'failed', code: 403, reason: 'Forbidden', registrar, expires: 0 };

    function registered(dn: string, authUser = dn, expires = 300) {
      return { dn, status: 'registered', code: 200, reason: 'OK', authUser, registrar, expires };
    }

    function emitRegistration(payload: unknown) {
      runtimeListeners.get(EXECUTION_EVENTS.REGISTRATION)?.(payload);
    }

    function emitLifecycle(event: string, scenarioId: string) {
      runtimeListeners.get(event)?.({ scenarioId, timestamp: 1 });
    }

    function instanceIds() {
      return Object.keys(useExecutionStore.getState().registrations);
    }

    beforeEach(() => useExecutionStore.getState().actions.startListening());

    it('merges batched registration events per instance and trusts the newest counts', () => {
      emitRegistration({
        data: {
          scenarioId: 's', instanceId: 'pool', total: 4, registered: 2, failed: 0, done: false,
          items: [registered('0200'), registered('0201')],
        },
      });
      emitRegistration({
        scenarioId: 's', instanceId: 'phone', total: 1, registered: 1, failed: 0, done: true,
        items: [registered('0300', 'alice', 120)],
      });
      emitRegistration({
        data: {
          scenarioId: 's', instanceId: 'pool', total: 4, registered: 3, failed: 1, done: true,
          items: [registered('0202'), { dn: '0203', authUser: '0203', ...forbidden }],
        },
      });

      const { pool, phone } = useExecutionStore.getState().registrations;
      expect(pool).toMatchObject({ instanceId: 'pool', total: 4, registered: 3, failed: 1, done: true });
      expect(Object.keys(pool.items)).toEqual(['0200', '0201', '0202', '0203']);
      expect(pool.items['0201']).toEqual({
        dn: '0201', status: 'registered', code: 200, reason: 'OK', authUser: '0201', registrar, expires: 300,
      });
      expect(pool.items['0203']).toEqual({
        dn: '0203', status: 'failed', code: 403, reason: 'Forbidden', authUser: '0203', registrar, expires: 0,
      });
      expect(phone).toEqual({
        instanceId: 'phone', total: 1, registered: 1, failed: 0, done: true,
        items: {
          '0300': { dn: '0300', status: 'registered', code: 200, reason: 'OK', authUser: 'alice', registrar, expires: 120 },
        },
      });
    });

    it('replaces the earlier result of a DN that is reported again', () => {
      emitRegistration({
        scenarioId: 's', instanceId: 'pool', total: 1, registered: 0, failed: 1, done: false,
        items: [{ dn: '0200', authUser: '0200', ...forbidden }],
      });
      emitRegistration({
        scenarioId: 's', instanceId: 'pool', total: 1, registered: 1, failed: 0, done: true,
        items: [registered('0200')],
      });

      expect(useExecutionStore.getState().registrations.pool).toEqual({
        instanceId: 'pool', total: 1, registered: 1, failed: 0, done: true,
        items: { '0200': { dn: '0200', status: 'registered', code: 200, reason: 'OK', authUser: '0200', registrar, expires: 300 } },
      });
    });

    it('keeps the failure when two registrars report the same DN in one event', () => {
      emitRegistration({
        scenarioId: 's', instanceId: 'phone', total: 1, registered: 0, failed: 1, done: true,
        items: [
          { dn: '0300', authUser: 'alice', ...forbidden, registrar: '10.0.0.5:5060' },
          { ...registered('0300', 'alice'), registrar: '10.0.0.6:5060' },
        ],
      });

      expect(useExecutionStore.getState().registrations.phone.items).toEqual({
        '0300': { dn: '0300', status: 'failed', code: 403, reason: 'Forbidden', authUser: 'alice', registrar: '10.0.0.5:5060', expires: 0 },
      });
    });

    it('takes the final counts from a closing event that carries no new items', () => {
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 2, registered: 1, failed: 0, done: false, items: [registered('0200')] });
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 2, registered: 1, failed: 0, done: true, items: [] });

      expect(useExecutionStore.getState().registrations.pool).toEqual({
        instanceId: 'pool', total: 2, registered: 1, failed: 0, done: true,
        items: { '0200': { dn: '0200', status: 'registered', code: 200, reason: 'OK', authUser: '0200', registrar, expires: 300 } },
      });
    });

    it.each([
      ['an empty payload', null],
      ['a text payload', 'registered'],
      ['a missing scenario', { instanceId: 'pool', total: 9, registered: 9, failed: 0, done: true, items: [] }],
      ['a missing instance', { scenarioId: 's', total: 9, registered: 9, failed: 0, done: true, items: [] }],
      ['an empty instance ID', { scenarioId: 's', instanceId: '', total: 9, registered: 9, failed: 0, done: true, items: [] }],
      ['a count that is not a number', { scenarioId: 's', instanceId: 'pool', total: '9', registered: 9, failed: 0, done: true, items: [] }],
      ['a missing count', { scenarioId: 's', instanceId: 'pool', total: 9, registered: 9, done: true, items: [] }],
      ['a missing completion flag', { scenarioId: 's', instanceId: 'pool', total: 9, registered: 9, failed: 0, items: [] }],
      ['items that are not a list', { scenarioId: 's', instanceId: 'pool', total: 9, registered: 9, failed: 0, done: true, items: 'none' }],
      ['a missing item list', { scenarioId: 's', instanceId: 'pool', total: 9, registered: 9, failed: 0, done: true, items: null }],
      ['an item without a response code', { scenarioId: 's', instanceId: 'pool', total: 9, registered: 9, failed: 0, done: true, items: [{ dn: '0201', status: 'failed', reason: '', authUser: '', registrar: '', expires: 0 }] }],
      ['an unknown item status', { scenarioId: 's', instanceId: 'pool', total: 9, registered: 9, failed: 0, done: true, items: [{ dn: '0201', status: 'pending' }] }],
      ['an item without a DN', { scenarioId: 's', instanceId: 'pool', total: 9, registered: 9, failed: 0, done: true, items: [{ status: 'failed' }] }],
    ])('ignores %s', (_name, payload) => {
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 2, registered: 1, failed: 0, done: false, items: [registered('0200')] });
      const before = useExecutionStore.getState().registrations;

      emitRegistration(payload);
      emitRegistration({ data: payload });

      expect(useExecutionStore.getState().registrations).toBe(before);
      expect(before.pool).toMatchObject({ total: 2, registered: 1, failed: 0, done: false });
      expect(Object.keys(before.pool.items)).toEqual(['0200']);
    });

    it('keeps the results that arrive before the scenario started event until the run is over', () => {
      const { reset, syncEngineRunningState } = useExecutionStore.getState().actions;
      reset({ clearInspection: false });
      syncEngineRunningState(true, 's');
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 2, registered: 1, failed: 0, done: false, items: [registered('0200')] });
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 2, registered: 2, failed: 0, done: true, items: [registered('0201')] });

      emitLifecycle(EXECUTION_EVENTS.STARTED, 's');
      expect(useExecutionStore.getState().registrations.pool).toMatchObject({ total: 2, registered: 2, done: true });

      emitLifecycle(EXECUTION_EVENTS.COMPLETED, 's');
      expect(Object.keys(useExecutionStore.getState().registrations.pool.items)).toEqual(['0200', '0201']);
    });

    it('clears the previous registrations when the next run is prepared', () => {
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 1, registered: 1, failed: 0, done: true, items: [registered('0200')] });
      emitLifecycle(EXECUTION_EVENTS.STARTED, 's');
      emitLifecycle(EXECUTION_EVENTS.COMPLETED, 's');

      useExecutionStore.getState().actions.reset({ clearInspection: false });

      expect(useExecutionStore.getState().registrations).toEqual({});
    });

    it('starts over when the same scenario runs again', () => {
      emitLifecycle(EXECUTION_EVENTS.STARTED, 's');
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 1, registered: 1, failed: 0, done: true, items: [registered('0200')] });
      emitLifecycle(EXECUTION_EVENTS.COMPLETED, 's');
      expect(instanceIds()).toEqual(['pool']);

      emitRegistration({ scenarioId: 's', instanceId: 'phone', total: 1, registered: 0, failed: 1, done: true, items: [{ dn: '0300', authUser: 'alice', ...forbidden }] });

      expect(instanceIds()).toEqual(['phone']);
    });

    it('starts over after a failed run', () => {
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 1, registered: 1, failed: 0, done: true, items: [registered('0200')] });
      emitLifecycle(EXECUTION_EVENTS.STARTED, 's');
      runtimeListeners.get(EXECUTION_EVENTS.FAILED)?.({ error: 'call rejected', timestamp: 2 });
      expect(instanceIds()).toEqual(['pool']);

      emitRegistration({ scenarioId: 's', instanceId: 'phone', total: 1, registered: 1, failed: 0, done: true, items: [registered('0300')] });

      expect(instanceIds()).toEqual(['phone']);
    });

    it('starts over for another scenario when the previous run never started', () => {
      emitRegistration({ scenarioId: 'first', instanceId: 'pool', total: 1, registered: 0, failed: 1, done: true, items: [{ dn: '0200', authUser: '0200', ...forbidden }] });

      emitRegistration({ scenarioId: 'second', instanceId: 'phone', total: 1, registered: 1, failed: 0, done: true, items: [registered('0300')] });
      expect(instanceIds()).toEqual(['phone']);

      emitLifecycle(EXECUTION_EVENTS.STARTED, 'third');
      expect(instanceIds()).toEqual([]);
    });

    it('shows no registrations for a new run that registers nothing', () => {
      emitRegistration({ scenarioId: 's', instanceId: 'pool', total: 1, registered: 1, failed: 0, done: true, items: [registered('0200')] });
      emitLifecycle(EXECUTION_EVENTS.STARTED, 's');
      emitLifecycle(EXECUTION_EVENTS.COMPLETED, 's');

      emitLifecycle(EXECUTION_EVENTS.STARTED, 's');

      expect(useExecutionStore.getState().registrations).toEqual({});
    });

    it('exposes the registrations to components', () => {
      const { result } = renderHook(() => useRegistrations());
      expect(result.current).toEqual({});

      act(() => emitRegistration({ scenarioId: 's', instanceId: 'phone', total: 1, registered: 1, failed: 0, done: true, items: [registered('0300')] }));

      expect(result.current.phone).toMatchObject({ instanceId: 'phone', total: 1, registered: 1, done: true });
    });
  });
});
