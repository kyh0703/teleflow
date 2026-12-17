import { Button } from '@/components/ui/button';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { redactSip } from '../lib/redact-sip';
import { registrationEndpoint } from '../lib/sip-wire';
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

function TimelineGroupSection({ title, groups, selectedGroupId, onSelectGroup }: {
  title: string;
  groups: TimelineGroup[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
}) {
  const { messages: { consoleInspector: copy } } = useI18n();
  if (!groups.length) return null;

  return (
    <div role="group" aria-label={title} className="flex shrink-0 gap-1 @min-[32rem]/trace:flex-col">
      <div className="flex items-center justify-between px-1 py-0.5 text-[11px] font-semibold text-muted-foreground @max-[32rem]/trace:sr-only">
        <span>{title}</span><span className="font-mono tabular-nums">{groups.length}</span>
      </div>
      {groups.map((group) => {
        const name = redactSip(group.kind === 'register' ? group.title.replace(/ Register$/, ` ${copy.register}`) : group.title);
        const callId = group.kind === 'call' ? redactSip(group.id) : '';
        const registrar = group.kind === 'register' ? registrationEndpoint(group.messages[0]?.sipMessage) : '';
        const time = formatTime(group.latestTimestamp);
        const status = group.status === 'PBX' ? copy.scenarioFlow : redactSip(group.status);
        return (
          <Button key={group.id} type="button" variant="ghost" size="custom" title={callId ? `${name} · ${callId} · ${time}` : `${name} · ${time}`} aria-pressed={group.id === selectedGroupId}
            onClick={() => onSelectGroup(group.id)}
            className="w-40 flex-col gap-1 border border-transparent px-2 py-1.5 text-left font-normal hover:bg-card aria-pressed:border-primary/50 aria-pressed:bg-accent @min-[32rem]/trace:w-full">
            <span className="flex w-full items-center justify-between gap-1.5">
              <span className="truncate text-xs font-semibold text-foreground">{name}</span>
              <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{formatMessage(copy.messages, { count: group.messageCount })}</span>
            </span>
            {registrar && <span className="w-full truncate text-left font-mono text-[10px] text-muted-foreground" title={registrar}>{registrar}</span>}
            <span className="flex w-full items-center justify-between gap-1.5 text-[11px]">
              <span title={status} className={cn('max-w-[60%] shrink-0 truncate rounded px-1.5 font-medium', getStatusTone(status))}>
                {getStatusSummary(status, copy.callStatus)}
              </span>
              <span className="truncate font-mono text-[10px] tabular-nums text-muted-foreground">{callId || time}</span>
            </span>
          </Button>
        );
      })}
    </div>
  );
}

export function TimelineSidebar({ registerGroups, callGroups, selectedGroupId, onSelectGroup, compact = false }: TimelineSidebarProps) {
  const { messages: { consoleInspector: copy } } = useI18n();
  return (
    <div className={cn('flex w-full shrink-0 gap-1 overflow-auto overscroll-contain border-b border-border bg-muted/50 p-1.5 @min-[32rem]/trace:flex-col @min-[32rem]/trace:border-r @min-[32rem]/trace:border-b-0',
      compact ? '@min-[32rem]/trace:w-44' : '@min-[32rem]/trace:w-48 @min-[44rem]/trace:w-52')}>
      <TimelineGroupSection title={copy.calls} groups={callGroups} selectedGroupId={selectedGroupId} onSelectGroup={onSelectGroup} />
      <TimelineGroupSection title={copy.register} groups={registerGroups} selectedGroupId={selectedGroupId} onSelectGroup={onSelectGroup} />
    </div>
  );
}
