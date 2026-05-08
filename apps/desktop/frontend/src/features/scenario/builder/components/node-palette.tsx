import { useState } from 'react';
import {
  Phone,
  PhoneIncoming,
  BellRing,
  PhoneOff,
  Smartphone,
  Gauge,
  Network,
  Volume2,
  Hash,
  Ear,
  Bell,
  PhoneMissed,
  PhoneCall,
  Clock,
  Pause,
  Play,
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import { useI18n } from '@/lib/i18n/provider';
import { formatEventLabel } from '../lib/event-label';
import { NODE_CATEGORY_THEMES } from '../lib/node-category-theme';
import { PHONE_NODE_TITLE, PHONE_POOL_TITLE, TRUNK_NODE_TITLE, TRUNK_POOL_TITLE } from '../types/scenario';

interface PaletteItemProps {
  type: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  colorClass: string;
}

function PaletteItem({ type, label, icon: Icon, colorClass }: PaletteItemProps) {
  const onDragStart = (event: React.DragEvent) => {
    event.dataTransfer.setData('application/reactflow', type);
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div
      draggable
      onDragStart={onDragStart}
      className={`flex cursor-grab items-center gap-2 rounded-lg border px-3 py-2.5 transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out active:cursor-grabbing motion-safe:hover:-translate-y-0.5 ${colorClass}`}
    >
      <Icon className="h-4 w-4" />
      <span className="text-xs font-medium">{label}</span>
    </div>
  );
}

interface SectionProps {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  titleClass: string;
}

function Section({ title, children, defaultOpen = true, titleClass }: SectionProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`mb-2 flex w-full items-center gap-1 text-[11px] font-semibold uppercase transition-colors ${titleClass}`}
      >
        {isOpen ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3" />
        )}
        {title}
      </button>
      {isOpen && (
        <div role="group" aria-label={`${title} items`} className="space-y-2">
          {children}
        </div>
      )}
    </div>
  );
}

export function NodePalette() {
  const { messages } = useI18n();
  const copy = messages.nodePalette;
  const instanceTheme = NODE_CATEGORY_THEMES.sipInstance;
  const commandTheme = NODE_CATEGORY_THEMES.command;
  const eventTheme = NODE_CATEGORY_THEMES.event;

  return (
    <div className="space-y-4 rounded-lg border border-border bg-[#f5f5f7] p-3 backdrop-blur-sm dark:bg-[#1d1d1f]">
      <Section title={copy.sections.instances} titleClass={instanceTheme.paletteTitleClass}>
        <PaletteItem
          type="phone"
          label={PHONE_NODE_TITLE}
          icon={Smartphone}
          colorClass={instanceTheme.paletteItemClass}
        />
        <PaletteItem
          type="trunk"
          label={TRUNK_NODE_TITLE}
          icon={Network}
          colorClass={instanceTheme.paletteItemClass}
        />
        <PaletteItem
          type="phonePool"
          label={PHONE_POOL_TITLE}
          icon={Gauge}
          colorClass={instanceTheme.paletteItemClass}
        />
        <PaletteItem
          type="trunkPool"
          label={TRUNK_POOL_TITLE}
          icon={Gauge}
          colorClass={instanceTheme.paletteItemClass}
        />
      </Section>

      <Separator className="bg-border/70" />

      <Section title={copy.sections.commands} titleClass={commandTheme.paletteTitleClass}>
        <PaletteItem
          type="command-MakeCall"
          label="MakeCall"
          icon={Phone}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-Answer"
          label="Answer"
          icon={PhoneIncoming}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-Ringing"
          label="Ringing"
          icon={BellRing}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-Reject"
          label="Reject"
          icon={BellRing}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-Release"
          label="Release"
          icon={PhoneOff}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-PlayAudio"
          label="PlayAudio"
          icon={Volume2}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-SendDTMF"
          label="SendDTMF"
          icon={Hash}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-Hold"
          label="Hold"
          icon={Pause}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-Retrieve"
          label="Retrieve"
          icon={Play}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-BlindTransfer"
          label="BlindTransfer"
          icon={ArrowRightLeft}
          colorClass={commandTheme.paletteItemClass}
        />
        <PaletteItem
          type="command-MuteTransfer"
          label="MuteTransfer"
          icon={ArrowRightLeft}
          colorClass={commandTheme.paletteItemClass}
        />
      </Section>

      <Separator className="bg-border/70" />

      <Section title={copy.sections.events} titleClass={eventTheme.paletteTitleClass}>
        <PaletteItem
          type="event-Incoming"
          label={formatEventLabel('Incoming')}
          icon={Bell}
          colorClass={eventTheme.paletteItemClass}
        />
        <PaletteItem
          type="event-Disconnected"
          label={formatEventLabel('Disconnected')}
          icon={PhoneMissed}
          colorClass={eventTheme.paletteItemClass}
        />
        <PaletteItem
          type="event-Alerted"
          label={formatEventLabel('Alerted')}
          icon={BellRing}
          colorClass={eventTheme.paletteItemClass}
        />
        <PaletteItem
          type="event-Connected"
          label={formatEventLabel('Connected')}
          icon={PhoneCall}
          colorClass={eventTheme.paletteItemClass}
        />
        <PaletteItem
          type="event-Timeout"
          label={formatEventLabel('Timeout')}
          icon={Clock}
          colorClass={eventTheme.paletteItemClass}
        />
        <PaletteItem
          type="event-Held"
          label={formatEventLabel('Held')}
          icon={Pause}
          colorClass={eventTheme.paletteItemClass}
        />
        <PaletteItem
          type="event-Retrieved"
          label={formatEventLabel('Retrieved')}
          icon={Play}
          colorClass={eventTheme.paletteItemClass}
        />
        <PaletteItem
          type="event-Transferred"
          label={formatEventLabel('Transferred')}
          icon={ArrowRightLeft}
          colorClass={eventTheme.paletteItemClass}
        />
        <PaletteItem
          type="event-DtmfReceived"
          label={formatEventLabel('DtmfReceived')}
          icon={Ear}
          colorClass={eventTheme.paletteItemClass}
        />
      </Section>
    </div>
  );
}
