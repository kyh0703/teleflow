import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useExecutionCallMessages,
  useExecutionRegisterMessages,
  useExecutionSipMessages,
} from '../store/execution-store';
import {
  buildCallGroups,
  buildLegacyTimelineGroups,
  buildRegisterGroups,
} from './execution-timeline-model';
import { RawSipMessagePanel } from './raw-sip-message-panel';
import { TimelineDetail } from './timeline-detail';
import { TimelineSidebar } from './timeline-sidebar';

export function ExecutionTimeline() {
  const sipMessages = useExecutionSipMessages();
  const registerMessages = useExecutionRegisterMessages();
  const callMessages = useExecutionCallMessages();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const userSelectedGroupRef = useRef(false);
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
  const timelineGroups = useMemo(
    () => [...registerGroups, ...callGroups].sort((a, b) => b.latestTimestamp - a.latestTimestamp),
    [callGroups, registerGroups]
  );

  useEffect(() => {
    if (!timelineGroups.length) {
      userSelectedGroupRef.current = false;
      setSelectedCallId(null);
      return;
    }

    setSelectedCallId((current) => {
      const currentGroup = current ? timelineGroups.find((group) => group.id === current) : undefined;
      if (currentGroup) {
        if (userSelectedGroupRef.current || currentGroup.kind !== 'register') {
          return current;
        }
        return callGroups[0]?.id || current;
      }

      if (current) {
        userSelectedGroupRef.current = false;
      }
      return callGroups[0]?.id || timelineGroups[0].id;
    });
  }, [callGroups, timelineGroups]);

  const selectGroup = useCallback((groupId: string) => {
    userSelectedGroupRef.current = true;
    setSelectedCallId(groupId);
  }, []);

  useEffect(() => {
    if (!selectedCallId) {
      userSelectedGroupRef.current = false;
      return;
    }
    if (!timelineGroups.some((group) => group.id === selectedCallId)) {
      userSelectedGroupRef.current = false;
    }
  }, [selectedCallId, timelineGroups]);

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
        No SIP messages yet. Start the scenario to see the message sequence.
      </div>
    );
  }

  if (!selectedGroup) {
    return null;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-border bg-[#f5f5f7] px-3 py-1 dark:bg-[#1d1d1f]">
        <span className="text-xs font-medium">Timeline</span>
        <span className="text-xs text-muted-foreground">
          {registerGroups.length > 0
            ? `${registerGroups.length} register · ${callGroups.length} calls`
            : `${callGroups.length} calls`}
        </span>
      </div>
      <div className="min-h-0 flex flex-1">
        <TimelineSidebar
          registerGroups={registerGroups}
          callGroups={callGroups}
          selectedGroupId={selectedGroup.id}
          onSelectGroup={selectGroup}
        />

        <div className="min-h-0 flex flex-1 flex-col">
          <TimelineDetail
            group={selectedGroup}
            scrollContainerRef={scrollContainerRef}
            onScroll={checkIfAtBottom}
            onSelectRow={setSelectedRowId}
          />
          <RawSipMessagePanel row={selectedRawRow} />
        </div>
      </div>
    </div>
  );
}
