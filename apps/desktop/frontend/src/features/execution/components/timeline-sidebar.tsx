import { cn } from '@/lib/utils';
import {
  formatTime,
  getStatusSummary,
  getStatusTone,
  type TimelineGroup,
} from './execution-timeline-model';

interface TimelineSidebarProps {
  registerGroups: TimelineGroup[];
  callGroups: TimelineGroup[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
  compact?: boolean;
}

function TimelineGroupButton({
  group,
  selected,
  onSelect,
}: {
  group: TimelineGroup;
  selected: boolean;
  onSelect: (groupId: string) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(group.id)}
      className={`mb-2 w-full rounded-md border px-3 py-2 text-left transition-colors ${
        selected
          ? 'border-primary bg-primary/[0.08]'
          : 'border-border bg-card hover:bg-secondary'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-semibold text-foreground">{group.title}</span>
      </div>
      <div className="mt-1 break-all text-[10px] leading-4 text-muted-foreground">
        {group.metaLabel}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span
          title={group.status}
          className={`inline-flex min-w-0 max-w-[8.5rem] items-center rounded-full border px-2 py-0.5 whitespace-nowrap ${getStatusTone(group.status)}`}
        >
          <span className="truncate">{getStatusSummary(group.status)}</span>
        </span>
        <span>{group.messageCount} msgs</span>
      </div>
      <div className="mt-1 text-[10px] text-muted-foreground">
        {formatTime(group.latestTimestamp)}
      </div>
    </button>
  );
}

function TimelineGroupSection({
  title,
  groups,
  selectedGroupId,
  onSelectGroup,
}: {
  title: string;
  groups: TimelineGroup[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
}) {
  if (!groups.length) {
    return null;
  }

  return (
    <>
      <div className="px-1 py-2 text-[11px] font-semibold uppercase text-muted-foreground">
        {title}
      </div>
      {groups.map((group) => (
        <TimelineGroupButton
          key={group.id}
          group={group}
          selected={group.id === selectedGroupId}
          onSelect={onSelectGroup}
        />
      ))}
    </>
  );
}

export function TimelineSidebar({
  registerGroups,
  callGroups,
  selectedGroupId,
  onSelectGroup,
  compact = false,
}: TimelineSidebarProps) {
  return (
    <div className={cn('flex w-64 shrink-0 flex-col border-r border-border bg-[#f5f5f7] dark:bg-[#1d1d1f]',
      compact && 'max-h-36 w-full border-r-0 border-b @min-[32rem]/trace:max-h-none @min-[32rem]/trace:w-44 @min-[32rem]/trace:border-r @min-[32rem]/trace:border-b-0')}>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <TimelineGroupSection
          title="Register"
          groups={registerGroups}
          selectedGroupId={selectedGroupId}
          onSelectGroup={onSelectGroup}
        />
        <TimelineGroupSection
          title="Calls"
          groups={callGroups}
          selectedGroupId={selectedGroupId}
          onSelectGroup={onSelectGroup}
        />
      </div>
    </div>
  );
}
