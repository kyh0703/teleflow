import { useCallback, useEffect, useRef, useState } from 'react';
import { Events } from '@wailsio/runtime';
import { logApi, type EventFilter, type LogEvent, type Run, type RunDetail, type RunFilter } from '../api';
import { useRunLogStore } from '../store/run-log-store';

export function useRunLogs(filter: RunFilter) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [selected, setSelected] = useState<RunDetail | null>(null);
  const [next, setNext] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const selectedId = useRef<string | null>(null);
  const selectionGeneration = useRef(0);
  const filterKey = JSON.stringify(filter);
  const revision = useRunLogStore((state) => state.revision);

  const load = useCallback(async (before = 0) => {
    const request = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const page = await logApi.listRuns({ ...JSON.parse(filterKey), ...(before ? { before } : {}) });
      if (request !== generation.current) return;
      setRuns((current) => before ? [...current, ...page.runs.filter((run) => !current.some((item) => item.id === run.id))] : page.runs);
      setNext(page.next || 0);
    } catch (cause) {
      if (request === generation.current) setError(String(cause));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [filterKey]);

  const select = useCallback(async (run: Run, refresh = true) => {
    const id = run.id;
    selectedId.current = id;
    const request = ++selectionGeneration.current;
    setSelected(run);
    setError('');
    if (!refresh) return;
    try {
      const saved = await logApi.getRun(id);
      if (request === selectionGeneration.current && selectedId.current === id) setSelected(saved);
    } catch (cause) {
      if (request === selectionGeneration.current) setError(String(cause));
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, [load, revision]);

  useEffect(() => Events.On('log:run-updated', (event) => {
    void load();
    const run = event.data as Run;
    if (run.id === selectedId.current) void select(run);
  }), [load, select]);

  const update = (run: Run) => {
    setRuns((current) => current.map((item) => item.id === run.id ? run : item));
    if (selectedId.current === run.id) setSelected(run);
  };
  const clearSelection = useCallback(() => {
    selectedId.current = null;
    selectionGeneration.current++;
    setSelected(null);
  }, []);

  useEffect(() => {
    if (!revision) return;
    clearSelection();
  }, [revision, clearSelection]);

  return { runs, selected, next, error, loading, load, select, update, clearSelection };
}

export function useRunEvents(run: Run, filter: EventFilter, enabled = true) {
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [next, setNext] = useState(0);
  const [after, setAfter] = useState(0);
  const [previous, setPrevious] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const cursor = useRef(0);
  const previousOutcome = useRef(run.outcome);
  const loadedCount = useRef(0);
  const filterKey = JSON.stringify(filter);

  useEffect(() => {
    setAfter(0);
    setPrevious([]);
  }, [run.id, filterKey]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    setError('');
    setEvents([]);
    loadedCount.current = 0;
    cursor.current = after;
    void logApi.queryEvents(run.id, { ...JSON.parse(filterKey), after, limit: 500 }).then((page) => {
      if (!active) return;
      setEvents(page.events);
      loadedCount.current = page.events.length;
      setNext(page.next || 0);
      cursor.current = page.events.at(-1)?.sequence ?? after;
    }).catch((cause) => { if (active) setError(String(cause)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [run.id, filterKey, after, retry, enabled]);

  useEffect(() => {
    if (!enabled) { previousOutcome.current = run.outcome; return; }
    if (loading || next || error) return;
    const finished = previousOutcome.current === 'running' && run.outcome !== 'running';
    previousOutcome.current = run.outcome;
    if (run.outcome !== 'running' && !finished) return;
    let active = true;
    let pending = false;
    const poll = async () => {
      if (pending) return;
      pending = true;
      try {
        const remaining = 500 - loadedCount.current;
        const page = await logApi.queryEvents(run.id, { ...JSON.parse(filterKey), after: cursor.current, limit: Math.max(1, remaining) });
        if (!active) return;
        const visible = page.events.length > remaining ? page.events.slice(0, remaining) : page.events;
        if (visible.length) {
          cursor.current = visible.at(-1)!.sequence;
          loadedCount.current += visible.length;
          setEvents((current) => [...current, ...visible]);
        }
        setNext(page.events.length > remaining ? cursor.current : page.next || 0);
      } catch (cause) {
        if (active) setError(String(cause));
      } finally { pending = false; }
    };
    if (finished) void poll();
    const timer = run.outcome === 'running' ? window.setInterval(() => void poll(), 1000) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [run.id, run.outcome, filterKey, loading, next, error, enabled]);

  return {
    events, next, error, loading, hasPrevious: previous.length > 0,
    retry: () => setRetry((value) => value + 1),
    loadMore: () => { setPrevious((current) => [...current, after]); setAfter(next); },
    loadPrevious: () => { setAfter(previous.at(-1) ?? 0); setPrevious((current) => current.slice(0, -1)); },
  };
}
