import { useLayoutEffect, useState } from 'react';
import { Events } from '@wailsio/runtime';
import { POOL_LOAD_EVENT, type PoolLoadEvent } from '@/features/execution/components/pool-load-monitor';
import type { TrafficTrack } from '@/features/execution/lib/rtp-traffic';
import { useExecutionStore, type NodeProgress } from '@/features/execution/store/execution-store';
import { EXECUTION_EVENTS, type InstanceStateEvent, type ScenarioStartedEvent } from '@/features/execution/types/execution';
import type { CallRTPPoint } from '@/features/logs/api';
import type { Outcome } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { DeskRun, type DeskEvent, type DeskGroup, type DeskLog, type DeskSnapshot } from './live-desk-model';
import { useDeskSession } from './session';

export interface DeskRunProps {
  scenarioId: string;
  runId: string;
  groups: DeskGroup[];
  pending: boolean;
  outcome?: Outcome;
  startError?: string;
}

export interface LiveSnapshot extends DeskSnapshot {
  tracks: Record<string, TrafficTrack>;
  quality: Record<string, CallRTPPoint[]>;
  progress: Record<string, NodeProgress>;
}

class DeskFeed {
  private readonly run: DeskRun;
  private tracks: Record<string, TrafficTrack> = {};
  private quality: Record<string, CallRTPPoint[]> = {};
  private progress: LiveSnapshot['progress'] = {};
  private release: (() => void)[] = [];
  private publish?: (snapshot: LiveSnapshot) => void;
  private timer?: number;

  constructor(
    readonly runId: string,
    private readonly scenarioId: string,
    groups: DeskGroup[],
  ) {
    this.run = new DeskRun(runId, groups);
  }

  snapshot(): LiveSnapshot {
    return { ...this.run.snapshot(), tracks: this.tracks, quality: this.quality, progress: this.progress };
  }

  private changed() {
    if (!this.publish || this.timer != null) return;
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      this.publish?.(this.snapshot());
    }, 150);
  }

  private captureExecution() {
    const state = useExecutionStore.getState();
    if ((state.activeScenarioId ?? state.lastRunResult?.scenarioId) === this.scenarioId)
      this.progress = state.nodeProgress;
    if (
      this.run.logRunId
        ? this.run.logRunId !== state.logRunId
        : !this.run.started || state.activeScenarioId !== this.scenarioId || state.logRunId
    )
      return;
    this.tracks = state.rtpTraffic;
    this.quality = state.rtpByCall;
  }

  private listen() {
    const { ACTION_LOG, INSTANCE_STATE, STARTED, FAILED, COMPLETED, STOPPED } = EXECUTION_EVENTS;
    this.release = [
      Events.On(POOL_LOAD_EVENT, ({ data }) => {
        if (this.run.sample(data as PoolLoadEvent)) this.changed();
      }),
      Events.On(ACTION_LOG, ({ data }) => {
        if (this.run.log(data as DeskLog)) this.changed();
      }),
      Events.On(INSTANCE_STATE, ({ data }) => {
        if (this.run.registration(data as InstanceStateEvent & DeskEvent)) this.changed();
      }),
      Events.On(STARTED, ({ data }) => {
        const event = data as ScenarioStartedEvent & DeskEvent;
        if (event?.scenarioId !== this.scenarioId || !this.run.accepts(event)) return;
        this.run.started = true;
        this.changed();
      }),
      ...[FAILED, COMPLETED, STOPPED].map((name) =>
        Events.On(name, ({ data }) => {
          const event = data as DeskEvent;
          if (!this.run.accepts(event)) return;
          this.run.finishedAt = event.timestamp;
          this.captureExecution();
          if (this.publish) this.changed();
          else this.close();
        }),
      ),
      useExecutionStore.subscribe((state, previous) => {
        if (state.rtpTraffic === previous.rtpTraffic && state.rtpByCall === previous.rtpByCall &&
          state.nodeProgress === previous.nodeProgress) return;
        this.captureExecution();
        this.changed();
      }),
    ];
    if (useDeskSession.getState().run?.runId === this.runId) {
      this.release.push(
        useDeskSession.subscribe(({ run }) => {
          if (run?.runId !== this.runId || run.outcome || run.startError) this.close();
        }),
      );
    }
  }

  close() {
    for (const unsubscribe of this.release) unsubscribe();
    this.release = [];
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.publish = undefined;
    if (retained === this && useDeskSession.getState().run?.runId !== this.runId) retained = undefined;
  }

  attach(
    pending: boolean,
    outcome: Outcome | undefined,
    startError: string | undefined,
    publish: (snapshot: LiveSnapshot) => void,
  ) {
    if (!pending) this.close();
    else if (!this.release.length && this.run.finishedAt == null) this.listen();
    if (outcome) {
      this.run.logRunId ??= outcome.logRunId;
      for (const sample of outcome.result.metrics?.pools ?? []) this.run.sample({ runId: this.runId, sample });
    }
    const reason = startError || outcome?.result.error;
    if (reason) this.run.registrationFailure(reason);
    this.captureExecution();
    this.publish = publish;
    publish(this.snapshot());
    return () => {
      this.publish = undefined;
      if (useDeskSession.getState().run?.runId !== this.runId || this.run.finishedAt != null || !pending) this.close();
    };
  }
}

let retained: DeskFeed | undefined;

export function useLiveDesk({ scenarioId, runId, groups, pending, outcome, startError }: DeskRunProps) {
  const [feed] = useState(() => (retained?.runId === runId ? retained : new DeskFeed(runId, scenarioId, groups)));
  const [state, setState] = useState(() => feed.snapshot());
  useLayoutEffect(() => {
    if (retained !== feed) retained?.close();
    retained = feed;
    return feed.attach(pending, outcome, startError, setState);
  }, [feed, pending, outcome, startError]);
  return state;
}
