import { Activity, ArrowLeftRight, ArrowUpRight, AudioLines, GitFork, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useCallReplay } from '../hooks/use-call-replay';
import { CallReplayControls, ReplayRTPSamples, replayCopy } from './call-replay';
import { analyzeSignals } from '../lib/signal-diagnostics';
import type { MediaIndex } from '../lib/call-evidence';
import { CallDiagnostics } from './call-diagnostics';
import { CallRTPQuality } from './call-rtp-quality';
import { LiveRTPTraffic } from './live-rtp-traffic';
import { RecordingShelf, type RecordingArchive } from './recording-shelf';
import { useShallow } from 'zustand/react/shallow';
import { trafficKey } from '../lib/rtp-traffic';
import { formatMessage } from '@/lib/i18n/messages';
import { redactSip } from '../lib/redact-sip';
import { SipFlowSheet } from './sip-flow-sheet';
import { useI18n } from '@/lib/i18n/provider';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  useExecutionActionLogs,
  useExecutionStore,
  useExecutionCallMessages,
  useExecutionRegisterMessages,
  useExecutionSipMessages,
  useExecutionStatus,
} from '../store/execution-store';
import type { ActionLog } from '../types/execution';
import {
  buildCallGroups,
  buildRegisterGroups,
  filterPbxFlow,
  partitionPbxFlows,
  getEffectiveCallId,
  getStatusSummary,
  getStatusTone,
  TimelineRow,
} from './execution-timeline-model';
import { findPbxHopSources } from './pbx-hop-timing';
import { audioHistory, ConnectedAudio } from './sip-codecs';
import { RawSipMessagePanel, focusSipSearch } from './raw-sip-message-panel';
import type { RawLoader } from './sip-packet';
import { TimelineDetail } from './timeline-detail';
import { TimelineSidebar } from './timeline-sidebar';
import { TraceAnchor, buildTransferTrace } from './transfer-trace';
import { transferCopy, TransferTracePanel } from './transfer-trace-panel';
import { useTransferArchive } from './use-transfer-archive';

interface TimelineSelection {
  initialSelection?: string | null;
  onSelectGroup?: (groupId: string) => void;
}

export function ExecutionTimeline({ initialSelection, onSelectGroup }: TimelineSelection) {
  const { messages: { consoleInspector: copy } } = useI18n();
  const sipMessages = useExecutionSipMessages();
  const actionLogs = useExecutionActionLogs();
  const registerMessages = useExecutionRegisterMessages();
  const callMessages = useExecutionCallMessages();
  const running = useExecutionStatus() === 'running';
  return <SipTimeline callMessages={callMessages} registerMessages={registerMessages} sipMessages={sipMessages} actionLogs={actionLogs} running={running}
    initialSelection={initialSelection} onSelectGroup={onSelectGroup}
    emptyMessage={running ? copy.waitingTimeline : copy.emptyTimeline} />;
}

const emptyMessages: ActionLog[] = [];
const noTraffic: MediaIndex = {};

interface SipTimelineProps extends TimelineSelection {
  callMessages: ActionLog[];
  registerMessages?: ActionLog[];
  actionLogs?: ActionLog[];
  sipMessages?: ActionLog[];
  query?: string;
  compact?: boolean;
  logRunId?: string;
  running?: boolean;
  initialQuality?: boolean;
  initialReceiver?: string;
  initialResponseCode?: number;
  emptyMessage?: string;
  noMatchingCalls?: string;
  loadRawMessage?: RawLoader;
  archive?: RecordingArchive;
  savedMedia?: MediaIndex;
}

export function SipTimeline({ callMessages, registerMessages = emptyMessages, sipMessages = emptyMessages, actionLogs: inputLogs = emptyMessages, query = '', compact = false,
  emptyMessage, noMatchingCalls, loadRawMessage, initialSelection, onSelectGroup, logRunId, running = false, initialQuality = false, initialReceiver, initialResponseCode, archive, savedMedia: inputMedia }: SipTimelineProps) {
  const { locale, messages: { consoleInspector: copy } } = useI18n();
  const [quality, setQuality] = useState(initialQuality);
  const [diagnosing, setDiagnosing] = useState(false);
  const diagnosticTrigger = useRef<HTMLButtonElement>(null);
  function closeDiagnostics() {
    setDiagnosing(false);
    diagnosticTrigger.current?.focus();
  }
  const expandTrigger = useRef<HTMLButtonElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const rawTrigger = useRef<SVGGElement | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [audioCue, setAudioCue] = useState<{ id: string; seconds: number }>();
  const [focusId, setFocusId] = useState(initialSelection ?? '');
  const [rtpId, setRtpId] = useState('');
  const [selection, setSelection] = useState<{ id: string; filter: string } | null>(null);
  const filter = query.trim();
  const selectedGroupId = selection?.filter === filter ? selection.id : null;
  const [traceSelection, setTraceSelection] = useState<TraceAnchor>();
  const traceTrigger = useRef<HTMLButtonElement>(null);
  const anchor = traceSelection?.filter === filter ? traceSelection : undefined;
  const pages = useTransferArchive(anchor && loadRawMessage ? logRunId : undefined, callMessages.length ? callMessages : sipMessages, inputLogs, inputMedia);
  const actionLogs = pages.data?.actionLogs ?? inputLogs;
  const savedMedia = pages.data?.savedMedia ?? inputMedia ?? (archive || loadRawMessage ? noTraffic : undefined);

  function pinGroup(id: string) {
    if (id !== selectedGroupId) setSelection({ id, filter });
  }

  const { flows, registrationLogs, callLogs } = useMemo(
    () => pages.data ? partitionPbxFlows(emptyMessages, emptyMessages, pages.data.sipMessages)
      : partitionPbxFlows(registerMessages, callMessages, sipMessages),
    [registerMessages, callMessages, sipMessages, pages.data]
  );
  const callGroups = useMemo(() => buildCallGroups(callLogs), [callLogs]);
  const trace = useMemo(() => anchor && buildTransferTrace(anchor, flows, callGroups), [anchor, flows, callGroups]);
  const visibleCallGroups = useMemo(() => {
    const visible = filter ? callGroups.filter((group) => group.id.includes(filter)) : callGroups;
    if (!flows.length) return visible;
    const pbx = flows.map((group) => filterPbxFlow(group, filter)).filter((group) => group !== undefined);
    return [...pbx, ...visible].sort((a, b) => b.latestTimestamp - a.latestTimestamp);
  }, [flows, callGroups, filter]);
  const registrationFilter = visibleCallGroups.length ? '' : filter;
  const registerGroups = useMemo(() => buildRegisterGroups(
    registrationFilter ? registrationLogs.filter((log) => getEffectiveCallId(log)?.includes(registrationFilter)) : registrationLogs
  ), [registrationLogs, registrationFilter]);
  const overview = useMemo(() => {
    if (selectedGroupId) {
      const selected = visibleCallGroups.find((group) => group.id === selectedGroupId)
        ?? registerGroups.find((group) => group.id === selectedGroupId);
      if (selected) return selected;
    }
    const target = initialSelection || filter;
    if (target) {
      const match = visibleCallGroups.find((group) => group.id === target || group.dialogs?.some(({ ids }) => ids.includes(target)))
        ?? registerGroups.find((group) => group.id === target || group.messages.some((log) => getEffectiveCallId(log) === target));
      if (match) return match;
    }
    return visibleCallGroups[0] ?? registerGroups[0];
  }, [visibleCallGroups, registerGroups, selectedGroupId, initialSelection, filter]);

  useEffect(() => {
    if (selection && (selection.filter !== filter || selection.id !== overview?.id)) setSelection(null);
  }, [selection, filter, overview?.id]);

  const focused = overview?.dialogs && overview.dialogs.length > 1
    ? overview.dialogs.find(({ ids }) => ids.includes(focusId)) : undefined;
  const selectedGroup = useMemo(() => {
    if (!trace) return focused ? filterPbxFlow(overview, focusId, true) ?? overview : overview;
    if (trace.group.kind === 'call' && trace.ids.has(rtpId)) return callGroups.find(group => group.id === rtpId) ?? trace.group;
    return trace.group;
  }, [focused, focusId, overview, trace, rtpId, callGroups]);
  const [liveRecordingId, setLiveRecordingId] = useState('');
  const legs = useMemo(() => {
    const labels = new Map<string, string>();
    if (selectedGroup && selectedGroup.kind !== 'register' && (archive || !savedMedia)) {
      for (const log of selectedGroup.messages) {
        const id = log.sipMessage?.callId?.trim();
        if (id) labels.set(trafficKey(log.instanceId, id), log.instanceLabel || log.instanceId);
      }
    }
    return labels;
  }, [selectedGroup, archive, savedMedia]);
  const readyTracks = useExecutionStore(useShallow(state => {
    if (savedMedia || logRunId && logRunId !== state.logRunId) return [];
    const tracks = [];
    for (const key of legs.keys()) {
      const track = state.rtpTraffic[key];
      if (track?.recording === 'ready' && track.recordingUrl && track.recordingStartedAt != null) tracks.push(track);
    }
    return tracks;
  }));
  const recordings = useMemo(() => {
    if (!selectedGroup || selectedGroup.kind === 'register') return [];
    if (archive) return archive.recordings.filter(rec => legs.has(trafficKey(rec.instanceId, rec.sipCallId)));
    return readyTracks.map(track => {
      const id = trafficKey(track.instanceId, track.sipCallId);
      return { id, instanceId: track.instanceId, instanceLabel: legs.get(id) || track.instanceLabel,
        sipCallId: track.sipCallId, startedAt: track.recordingStartedAt!, url: track.recordingUrl };
    });
  }, [archive?.recordings, selectedGroup, legs, readyTracks]);
  const chooseRecording = archive?.onSelect ?? setLiveRecordingId;
  const recordingStart = recordings.reduce<number | undefined>((first, recording) => Math.min(first ?? recording.startedAt, recording.startedAt), undefined);
  const replay = useCallReplay(selectedGroup, logRunId, running, recordingStart);
  const displayedGroup = replay.group;
  const initialResponse = useMemo(() => {
    if (!initialResponseCode || !filter || selectedGroup?.kind === 'register') return;
    return selectedGroup?.rows.findLast(({ log }) =>
      log.sipMessage?.responseCode === initialResponseCode && getEffectiveCallId(log) === filter);
  }, [initialResponseCode, filter, selectedGroup]);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(initialResponse?.id ?? null);
  const [expanded, setExpanded] = useState(compact && !!initialResponse);
  const jumpPending = useRef(!!initialResponse);
  const selectedIndex = useMemo(() => selectedRowId && displayedGroup
    ? displayedGroup.rows.findIndex(row => row.id === selectedRowId) : -1, [displayedGroup, selectedRowId]);
  const selectedRawRow = displayedGroup?.rows[selectedIndex];
  const sources = useMemo(() => displayedGroup && findPbxHopSources(displayedGroup), [displayedGroup]);
  const audio = useMemo(() => displayedGroup && audioHistory(displayedGroup,
    replay.active ? actionLogs.filter(log => log.timestamp <= replay.at) : actionLogs), [displayedGroup, actionLogs, replay.active, replay.at]);
  const signals = useMemo(() => selectedGroup && analyzeSignals(selectedGroup), [selectedGroup]);

  useEffect(() => {
    if (selectedRowId && !selectedRawRow) setSelectedRowId(null);
  }, [selectedRawRow, selectedRowId]);

  const checkIfAtBottom = () => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    setIsAtBottom(scrollHeight - scrollTop - clientHeight < 10);
  };

  useEffect(() => {
    if (!selectedRowId && isAtBottom && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [displayedGroup, isAtBottom, selectedRowId]);

  useEffect(() => {
    if (!selectedRowId || quality) return;
    const row = scrollContainerRef.current?.querySelector<SVGGElement>('g[aria-pressed=true]');
    if (!row) return;
    rawTrigger.current = row;
    if (jumpPending.current) row.focus({ preventScroll: true });
    jumpPending.current = false;
    row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [quality, selectedRowId, expanded]);

  if (!selectedGroup || !displayedGroup) {
    const noMatches = filter && (callGroups.length || flows.length || registrationLogs.length);
    return (
      <div role="status" className="flex h-full min-h-0 flex-col items-center justify-center gap-2 overflow-auto p-3 text-center text-xs text-muted-foreground">
        <ArrowLeftRight aria-hidden="true" className="size-5 shrink-0" />
        {(noMatches ? noMatchingCalls : emptyMessage) ?? copy.emptyTimeline}
      </div>
    );
  }

  function selectMessage(id: string, focusLadder: boolean, target?: TimelineRow) {
    setDiagnosing(false);
    const row = target ?? selectedGroup.rows.find(item => item.id === id);
    if (replay.active && row) replay.seek(row.timestamp);
    if (recordings.length) {
      const callId = row && getEffectiveCallId(row.log);
      const rec = recordings.find(item => item.sipCallId === callId && item.instanceId === row?.log.instanceId);
      if (rec && row) {
        chooseRecording(rec.id);
        if (!replay.active) setAudioCue({ id: rec.id, seconds: Math.max(0, (row.timestamp - rec.startedAt) / 1000) });
      }
    }
    if (!trace) pinGroup(selectedGroup.id);
    jumpPending.current = focusLadder;
    setRtpId(trace?.group.kind === 'call' && row ? getEffectiveCallId(row.log) ?? '' : '');
    setSelectedRowId(id);
  }

  const stepMessage = (step: number) => {
    const next = displayedGroup.rows[selectedIndex + step];
    if (next) selectMessage(next.id, false);
  };

  function closeRaw() {
    setSelectedRowId(null);
    rawTrigger.current?.focus({ preventScroll: true });
  }

  const pbx = selectedGroup.kind === 'pbx';
  const focusedCall = compact && !expanded && filter && selectedGroup.kind === 'call';
  const showSidebar = !trace && ((!pbx && !focusedCall) || registerGroups.length > 0 || visibleCallGroups.length > 1);
  const dialog = selectedGroup.dialogs?.length === 1 ? selectedGroup.dialogs[0] : undefined;
  const selectedLog = selectedRawRow?.log;
  const rawId = selectedLog && getEffectiveCallId(selectedLog);
  const wireIds = selectedGroup.dialogs?.flatMap(({ ids }) => ids);
  const mediaId = wireIds?.find((id) => id === rtpId) ?? wireIds?.find((id) => id === rawId)
    ?? wireIds?.find((id) => id === focusId || id === filter) ?? wireIds?.[0];
  const canMeasure = Boolean(mediaId) || (selectedGroup.kind === 'call' && selectedGroup.messages.some((log) => log.sipMessage?.callId === selectedGroup.id));
  const showQuality = quality && canMeasure && !replay.active;
  const traceCallId = pbx ? mediaId : selectedGroup.id;
  const traceTitle = transferCopy[locale].title;
  function changeTrace(next?: TraceAnchor) {
    setTraceSelection(next);
    setRtpId('');
    setQuality(false);
    setDiagnosing(false);
    setSelectedRowId(null);
    setAudioCue(undefined);
    if (!next) traceTrigger.current?.focus();
  }
  function toggleTrace() {
    if (anchor) return changeTrace();
    let callId = traceCallId;
    if (pbx && !filter && !focused && !rawId && !rtpId) {
      const latest = selectedGroup.rows.findLast(({ log }) => {
        const sip = log.sipMessage!;
        return sip.callId && (sip.method === 'REFER' || sip.replacesCallId || sip.referredBy || sip.diversion || sip.historyInfo);
      });
      if (latest) callId = latest.log.sipMessage!.callId;
    }
    if (callId) changeTrace({ groupId: selectedGroup.id, callId, filter });
  }
  const multipleIds = wireIds && wireIds.length > 1;
  const shownId = rawId && !showQuality ? rawId : pbx ? mediaId : selectedGroup.metaLabel;
  const qualityGroup = showQuality && mediaId
    ? { ...selectedGroup, id: mediaId, rows: selectedGroup.rows.filter(row => getEffectiveCallId(row.log) === mediaId) }
    : selectedGroup;
  const modeStyle = 'h-7 cursor-pointer gap-1 px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-inset aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]';
  const content = (
    <div className="@container/trace flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col @min-[32rem]/trace:flex-row">
        {showSidebar && <TimelineSidebar
          registerGroups={registerGroups}
          callGroups={visibleCallGroups}
          selectedGroupId={selectedGroup.id}
          onSelectGroup={(groupId) => {
            pinGroup(groupId);
            setAudioCue(undefined);
            setFocusId('');
            setRtpId('');
            setSelectedRowId(null);
            onSelectGroup?.(groupId);
          }}
          compact={!!selectedRawRow || (compact && !expanded)}
        />}

        <div className="@container/inspector flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="operator-bar flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 text-xs">
            <div className="flex min-w-0 flex-1 basis-36 items-center gap-1.5 pl-1">
            {pbx && !trace && overview.dialogs && overview.dialogs.length > 1 && !showQuality ? (
              <SelectField aria-label={copy.selectCall} className="h-7 w-auto min-w-0 max-w-[40%] gap-1 rounded bg-card px-1 py-0 text-xs"
                value={focused?.ids[0] ?? ''} onValueChange={value => {
                  pinGroup(overview.id);
                  setAudioCue(undefined);
                  setFocusId(value);
                  setRtpId('');
                  setSelectedRowId(null);
                }}>
                <SelectOption value="">{copy.scenarioFlow}</SelectOption>
                {overview.dialogs.map(({ ids, title }, i) =>
                  <SelectOption key={ids[0]} value={ids[0]}>#{i + 1} · {redactSip(title)}</SelectOption>)}
              </SelectField>
            ) : pbx ? <span className="max-w-[45%] truncate font-semibold" title={redactSip(selectedGroup.title)}>
              {dialog ? redactSip(dialog.title === dialog.ids[0] ? selectedGroup.title : dialog.title) : copy.scenarioFlow}
            </span> : focusedCall && !showSidebar && <span className="max-w-[45%] truncate font-semibold" title={redactSip(selectedGroup.title)}>{redactSip(selectedGroup.title)}</span>}
            {(pbx || focusedCall) && (!showSidebar || focused) && selectedGroup.status !== 'PBX' &&
              <span title={redactSip(selectedGroup.status)} className={`max-w-[32%] truncate rounded px-1.5 py-0.5 text-[11px] ${getStatusTone(selectedGroup.status)}`}>
                {getStatusSummary(redactSip(selectedGroup.status), copy.callStatus)}
              </span>}
            {showQuality && multipleIds ? (
              <SelectField aria-label="RTP Call-ID" className="h-7 min-w-0 flex-1 gap-1 rounded bg-card px-1 py-0 font-mono text-xs"
                value={mediaId} onValueChange={setRtpId}>
                {wireIds.map((id) => <SelectOption key={id} value={id}>{redactSip(id)}</SelectOption>)}
              </SelectField>
            ) : multipleIds && !rawId ? (
              <span className="min-w-0 flex-1 truncate text-muted-foreground">Call-ID · {wireIds.length}</span>
            ) : (
              <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={redactSip(shownId ?? '')}>
                {shownId && (pbx || selectedGroup.kind === 'call' || rawId) && 'Call-ID · '}{redactSip(shownId ?? '')}
              </span>
            )}
            </div>
            <div className="ml-auto flex min-w-0 items-center gap-0.5 overflow-x-auto">
            {canMeasure ? <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted/70 p-0.5">
              <Button type="button" variant="ghost" size="custom" aria-pressed={!showQuality} aria-label={copy.signals} title={copy.signals} className={modeStyle} onClick={() => setQuality(false)}>
                <ArrowLeftRight className="size-3.5" aria-hidden="true" />SIP<span className="tabular-nums">{displayedGroup.rows.length}</span>
              </Button>
              <Button type="button" variant="ghost" size="custom" aria-pressed={showQuality} aria-label={copy.rtp.title} title={copy.rtp.title} className={modeStyle} onClick={() => {
                setDiagnosing(false);
                pinGroup(selectedGroup.id);
                setQuality(true);
              }}>
                <AudioLines className="size-3.5" aria-hidden="true" /><span className="@min-[27rem]/inspector:hidden">RTP</span><span className="@max-[27rem]/inspector:hidden">{copy.rtp.title}</span>
              </Button>
            </div> : <span className="shrink-0 font-medium tabular-nums">{formatMessage(copy.signalCount, { count: displayedGroup.rows.length })}</span>}
            {canMeasure && traceCallId && !replay.active && <Button ref={traceTrigger} type="button" variant="ghost" size="custom" className={modeStyle} aria-label={traceTitle} title={traceTitle}
              aria-pressed={!!trace} onClick={toggleTrace}>
              <GitFork className="size-3.5" aria-hidden="true" /><span className="@max-[49rem]/inspector:sr-only">{traceTitle}</span>
            </Button>}
            <Button ref={diagnosticTrigger} type="button" variant="ghost" size="custom" className={modeStyle} aria-label={copy.diagnostics} title={copy.diagnostics} aria-pressed={diagnosing} aria-expanded={diagnosing}
              onClick={() => {
                setQuality(false);
                setSelectedRowId(null);
                setDiagnosing(value => !value);
              }}>
              <Activity className="size-3.5" aria-hidden="true" /><span className="@max-[40rem]/inspector:sr-only">{copy.diagnostics}</span>
              {!!signals?.retransmissions.size && <span className="font-mono text-[var(--flow-event-ink)]">×{signals.retransmissions.size}</span>}
            </Button>
            {!trace && replay.available && <Button type="button" variant="ghost" size="custom" className={modeStyle} aria-label={replayCopy[locale].open} title={replayCopy[locale].open} aria-pressed={replay.active}
              onClick={() => {
                setQuality(false);
                setSelectedRowId(null);
                setAudioCue(undefined);
                if (replay.active) replay.close(); else replay.start();
              }}><Play className="size-3.5" aria-hidden="true" /><span className="@max-[40rem]/inspector:sr-only">{replayCopy[locale].open}</span></Button>}
            {compact && !expanded && <Button ref={expandTrigger} type="button" variant="ghost" size="xs" aria-label={copy.openFlow} title={copy.openFlow} aria-haspopup="dialog"
              onClick={() => { setAudioCue(undefined); setExpanded(true); }} className="h-7 cursor-pointer rounded-md bg-accent text-[var(--accent-text)] hover:bg-primary/15 focus-visible:ring-inset">
              <ArrowUpRight className="size-3.5" aria-hidden="true" /><span className="@max-[40rem]/inspector:sr-only">{copy.openFlow}</span>
            </Button>}
            </div>
          </div>
          {initialResponseCode && !initialResponse && !selectedRawRow && !trace && selectedGroup.kind !== 'register' && (
            <p role="status" className="shrink-0 border-b px-3 py-1.5 text-xs text-[var(--flow-event-ink)]">
              {locale === 'ko' ? `이 페이지에는 SIP ${initialResponseCode} 응답이 없습니다.` : `No SIP ${initialResponseCode} response on this page.`}
            </p>
          )}
          {replay.active && <CallReplayControls at={replay.at} offset={replay.offset} duration={replay.duration} speed={replay.speed} playing={replay.playing}
            faultAt={replay.faultAt} onStart={replay.start} onPause={replay.pause} onStop={replay.stop} onClose={replay.close}
            onSeek={offset => replay.seek(replay.at - replay.offset + offset)} onSpeed={replay.setSpeed}
            onFault={() => {
              if (!replay.fault) return;
              if (replay.fault.rowId) selectMessage(replay.fault.rowId, true);
              else {
                replay.seek(replay.fault.at);
                const recording = recordings.find(item => item.instanceId === replay.fault!.instanceId);
                if (recording) chooseRecording(recording.id);
              }
            }} />}
          <ConnectedAudio history={audio} />
          {replay.active && <ReplayRTPSamples points={replay.points} group={selectedGroup} loading={replay.loading} failed={replay.failed}
            onRetry={replay.retry} onSeek={replay.seek} />}
          {!replay.active && selectedGroup.kind !== 'register' && !savedMedia && <LiveRTPTraffic group={selectedGroup} running={running} runId={logRunId} />}
          {showQuality ? <CallRTPQuality key={`${logRunId ?? ''}:${qualityGroup.id}:${initialReceiver ?? ''}`} group={qualityGroup} initialReceiver={initialReceiver} runId={logRunId} running={running}
            onSignal={(row) => {
              jumpPending.current = true;
              pinGroup(selectedGroup.id);
              setIsAtBottom(false);
              setSelectedRowId(row.id);
              setQuality(false);
            }} /> : <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto @min-[54rem]/inspector:flex-row @max-[54rem]/inspector:[&>:first-child]:min-h-32"
              data-reading-sip={selectedRawRow || diagnosing || trace ? '' : undefined}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
                if (diagnosing && event.key === 'Escape') {
                  event.stopPropagation();
                  closeDiagnostics();
                  return;
                }
                if (!selectedRawRow) {
                  if (trace && event.key === 'Escape') {
                    event.stopPropagation();
                    changeTrace();
                  }
                  return;
                }
                focusSipSearch(event);
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  closeRaw();
                }
              }}>
          <TimelineDetail
            group={displayedGroup}
            fullFlow={replay.active ? displayedGroup : flows.find(flow => flow.id === selectedGroup.id)}
            sources={sources}
            retransmissions={signals?.retransmissions}
            savedMedia={savedMedia}
            showResponseMethod={pbx || selectedGroup.kind === 'register' || selectedGroup.messages[0]?.sipMessage?.routeKind === 'handset'}
            scrollContainerRef={scrollContainerRef}
            onScroll={checkIfAtBottom}
            selectedRowId={selectedRowId}
            onSelectRow={rowId => selectMessage(rowId, true)}
          />
          {trace && anchor && !diagnosing && !selectedRawRow && <TransferTracePanel trace={trace} anchor={anchor.callId}
            audio={audio} logs={actionLogs} runId={logRunId} savedMedia={savedMedia} archive={archive} pages={pages}
            onAnchor={callId => changeTrace({ ...anchor, callId })}
            onSignal={row => selectMessage(row.id, true, row)}
            onQuality={id => { setRtpId(id); setQuality(true); }}
            onRecording={(id, callId) => {
              setAudioCue(undefined);
              setRtpId(callId);
              chooseRecording(id);
            }}
            onClose={() => changeTrace()} />}
          {diagnosing && signals && <CallDiagnostics key={selectedGroup.id} group={selectedGroup} signals={signals} logs={actionLogs}
            runId={logRunId} saved={savedMedia} running={running} onClose={closeDiagnostics} onJump={id => selectMessage(id, true)} />}
          {selectedRawRow && <RawSipMessagePanel key={selectedGroup.id} group={displayedGroup} index={selectedIndex} audio={audio}
            sources={sources} loadRawMessage={loadRawMessage} onStep={stepMessage} onClose={closeRaw} />}
          </div>}
        </div>
      </div>
      {recordings.length > 0 && <RecordingShelf recordings={recordings} recordingId={archive?.recordingId ?? liveRecordingId}
        onDelete={archive?.onDelete} cue={audioCue} savedMedia={savedMedia} archiveRunId={archive?.archiveRunId}
        replay={replay.active ? { at: replay.at, playing: replay.playing, speed: replay.speed, onSeek: replay.seek,
          onDuration: replay.extendRecording } : undefined}
        onSelect={id => {
          setAudioCue(undefined);
          chooseRecording(id);
          const recording = recordings.find(item => item.id === id);
          if (replay.active && recording) replay.seek(recording.startedAt);
        }} />}
    </div>
  );
  return expanded ? <SipFlowSheet returnFocus={expandTrigger} onClose={() => { setAudioCue(undefined); setExpanded(false); }}>{content}</SipFlowSheet> : content;
}
