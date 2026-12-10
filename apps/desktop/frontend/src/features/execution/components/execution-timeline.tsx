import { cn } from '@/lib/utils';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  useExecutionCallMessages,
  useExecutionRegisterMessages,
  useExecutionSipMessages,
} from '../store/execution-store';
import type { ActionLog } from '../types/execution';
import {
  buildCallGroups,
  buildLegacyTimelineGroups,
  buildRegisterGroups,
} from './execution-timeline-model';
import type { TimelineRow } from './execution-timeline-model';
import { RawSipMessagePanel } from './raw-sip-message-panel';
import { TimelineDetail } from './timeline-detail';
import { TimelineSidebar } from './timeline-sidebar';

export function ExecutionTimeline() {
  const sipMessages = useExecutionSipMessages();
  const registerMessages = useExecutionRegisterMessages();
  const callMessages = useExecutionCallMessages();
  return <SipTimeline callMessages={callMessages} registerMessages={registerMessages} sipMessages={sipMessages} />;
}

const emptyMessages: ActionLog[] = [];

interface SipTimelineProps {
  callMessages: ActionLog[];
  registerMessages?: ActionLog[];
  sipMessages?: ActionLog[];
  query?: string;
  compact?: boolean;
  emptyMessage?: string;
  noMatchingCalls?: string;
  renderRawMessage?: (row: TimelineRow | null) => ReactNode;
}

export function SipTimeline({ callMessages, registerMessages = emptyMessages, sipMessages = emptyMessages, query = '', compact = false,
  emptyMessage = 'No SIP messages yet. Start the scenario to see the message sequence.', noMatchingCalls, renderRawMessage }: SipTimelineProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(() => query.trim() || null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const useSeparatedStreams = registerMessages.length > 0 || callMessages.length > 0 || sipMessages.length === 0;
  const legacyTimelineGroups = useMemo(
    () => (useSeparatedStreams ? [] : buildLegacyTimelineGroups(sipMessages)),
    [sipMessages, useSeparatedStreams]
  );
  const registerGroups = useMemo(
    () =>
      useSeparatedStreams
        ? buildRegisterGroups(registerMessages)
        : legacyTimelineGroups.filter((group) => group.kind === 'register'),
    [legacyTimelineGroups, registerMessages, useSeparatedStreams]
  );
  const callGroups = useMemo(
    () =>
      useSeparatedStreams
        ? buildCallGroups(callMessages)
        : legacyTimelineGroups.filter((group) => group.kind !== 'register'),
    [callMessages, legacyTimelineGroups, useSeparatedStreams]
  );
  const visibleCallGroups = useMemo(() => {
    const filter = query.trim();
    return filter ? callGroups.filter((group) => group.id.includes(filter)) : callGroups;
  }, [callGroups, query]);
  const timelineGroups = useMemo(
    () => [...registerGroups, ...visibleCallGroups].sort((a, b) => b.latestTimestamp - a.latestTimestamp),
    [visibleCallGroups, registerGroups]
  );

  useEffect(() => {
    if (!timelineGroups.length) {
      setSelectedCallId(null);
      return;
    }

    setSelectedCallId((current) => {
      if (current && timelineGroups.some((group) => group.id === current)) {
        return current;
      }
      return visibleCallGroups[0]?.id || timelineGroups[0].id;
    });
  }, [visibleCallGroups, timelineGroups]);

  const selectedGroup = timelineGroups.find((group) => group.id === selectedCallId) || timelineGroups[0] || null;
  const selectedRawRow = useMemo(
    () => selectedGroup?.rows.find((row) => row.id === selectedRowId) || null,
    [selectedGroup, selectedRowId]
  );

  useEffect(() => {
    if (!selectedGroup || !selectedRowId) {
      return;
    }
    if (!selectedGroup.rows.some((row) => row.id === selectedRowId)) {
      setSelectedRowId(null);
    }
  }, [selectedGroup, selectedRowId]);

  const checkIfAtBottom = () => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    setIsAtBottom(scrollHeight - scrollTop - clientHeight < 10);
  };

  useEffect(() => {
    if (isAtBottom && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [selectedGroup, isAtBottom]);

  if (!timelineGroups.length) {
    return (
      <div className="flex h-full min-h-[120px] items-center justify-center p-4 text-center text-sm text-muted-foreground">
        {query.trim() && callGroups.length ? noMatchingCalls : emptyMessage}
      </div>
    );
  }

  if (!selectedGroup) {
    return null;
  }

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', compact && '@container/trace')}>
      {!compact && (
        <div className="flex items-center justify-between border-b border-border bg-[#f5f5f7] px-3 py-1 dark:bg-[#1d1d1f]">
          <span className="text-xs font-medium">Timeline</span>
          <span className="text-xs text-muted-foreground">
            {registerGroups.length > 0 ? `${registerGroups.length} register · ${callGroups.length} calls` : `${callGroups.length} calls`}
          </span>
        </div>
      )}
      <div className={cn('flex min-h-0 flex-1', compact && 'flex-col @min-[32rem]/trace:flex-row')}>
        <TimelineSidebar
          registerGroups={registerGroups}
          callGroups={visibleCallGroups}
          selectedGroupId={selectedGroup.id}
          onSelectGroup={setSelectedCallId}
          compact={compact}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TimelineDetail
            group={selectedGroup}
            scrollContainerRef={scrollContainerRef}
            onScroll={checkIfAtBottom}
            onSelectRow={setSelectedRowId}
          />
          {renderRawMessage ? renderRawMessage(selectedRawRow) : <RawSipMessagePanel row={selectedRawRow} />}
        </div>
      </div>
    </div>
  );
}
