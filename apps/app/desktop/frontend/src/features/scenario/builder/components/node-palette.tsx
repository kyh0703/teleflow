import { useState } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import type { Node } from '@xyflow/react';
import { ChevronRight, PhoneIncoming, PhoneOutgoing, Plus, Search, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { componentCatalog as SECTIONS } from '../lib/component-catalog';
import { sourceName, suggestNextComponents } from '../lib/next-node';
import { NODE_CATEGORY_THEMES } from '../lib/node-category-theme';
import type { PoolRoleCopy } from '../lib/pool-role-messages';

const TARGET_SECTIONS = [SECTIONS[1], SECTIONS[2]] as const;
type PaletteItem = { type: string; label: string; detail?: string; icon: LucideIcon };
type PaletteSection = Omit<(typeof SECTIONS)[number], 'items'> & { items: readonly PaletteItem[] };

export function poolStarterOptions(copy: PoolRoleCopy) {
  return [
    { type: 'uac', label: copy.uac, detail: copy.outbound, icon: PhoneOutgoing },
    { type: 'uas', label: copy.uas, detail: copy.inboundTemplate, icon: PhoneIncoming },
  ] as const;
}

interface NodePaletteProps {
  onAdd: (type: string) => void;
  source?: Node;
  target?: Node;
}

interface ComponentButtonProps {
  item: PaletteItem;
  tone: PaletteSection['tone'];
  onAdd: NodePaletteProps['onAdd'];
  draggable?: boolean;
  autoFocus?: boolean;
}

function ComponentButton({ item: { type, label, detail, icon: Icon }, tone, onAdd, draggable, autoFocus }: ComponentButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="custom"
      draggable={draggable}
      autoFocus={autoFocus}
      onClick={() => onAdd(type)}
      onDragStart={draggable ? (event) => {
        event.dataTransfer.setData('application/reactflow', type);
        event.dataTransfer.effectAllowed = 'move';
      } : undefined}
      className="group flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] font-medium whitespace-normal transition-colors select-none hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&[draggable=true]]:active:cursor-grabbing"
    >
      <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${NODE_CATEGORY_THEMES[tone].paletteItemClass}`}>
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 wrap-anywhere">
        <span>{label}</span>
        {detail && <span className="block text-xs font-normal text-muted-foreground">{detail}</span>}
      </span>
      <Plus aria-hidden="true" className="size-3.5 shrink-0 text-[var(--accent-text)] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
    </Button>
  );
}

function ComponentList({ items, ...props }: Omit<ComponentButtonProps, 'item'> & { items: readonly PaletteItem[] }) {
  return (
    <div className="flex flex-col gap-0.5">
      {items.map((item) => <ComponentButton key={item.type} item={item} {...props} />)}
    </div>
  );
}

export function NodePalette({ onAdd, source, target }: NodePaletteProps) {
  const { messages } = useI18n();
  const copy = messages.nodePalette;
  const [search, setSearch] = useState('');
  const [browse, setBrowse] = useState(false);
  if (source && !target && !browse) {
    return (
      <div className="flex flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pb-2">
        <h3 className="truncate px-1.5 pb-1 text-xs text-muted-foreground">
          {formatMessage(messages.nextNode.title, { source: sourceName(source) })}
        </h3>
        {suggestNextComponents(source).map((type, index) => {
          const { tone, items } = type.startsWith('command-') ? SECTIONS[1] : SECTIONS[2];
          const item = items.find((candidate) => candidate.type === type)!;
          return <ComponentButton key={type} item={item} tone={tone} onAdd={onAdd} autoFocus={index === 0} />;
        })}
        <div className="mx-1 my-1 h-px shrink-0 bg-border" />
        <Button
          type="button"
          variant="ghost"
          size="custom"
          className="flex min-h-8 cursor-pointer items-center justify-between rounded-lg px-2 text-xs font-medium text-[var(--accent-text)] hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          onClick={() => setBrowse(true)}
        >
          {messages.nextNode.browse}
          <ChevronRight className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
    );
  }
  const sections: readonly PaletteSection[] = source ? TARGET_SECTIONS : [
    {
      ...SECTIONS[0],
      items: [
        ...poolStarterOptions(messages.poolRole),
        ...SECTIONS[0].items.map(item => item.type === 'phonePool' ? { ...item, detail: messages.poolRole.custom } : item),
      ],
    },
    ...TARGET_SECTIONS,
  ];
  const query = search.trim().toLowerCase();
  const results = query ? sections.map(({ key, tone, items }) => ({
    key,
    tone,
    items: items.filter((item) => item.label.toLowerCase().includes(query) || item.detail?.toLowerCase().includes(query)),
  })).filter((section) => section.items.length) : null;

  return (
    <>
      {source && target && (
        <p className="mb-2 truncate px-3.5 text-xs font-medium text-muted-foreground">
          {sourceName(source)} → {sourceName(target)}
        </p>
      )}
      <label className="mx-3 mb-2 flex shrink-0 items-center gap-2 rounded-md border border-input bg-background px-2.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/45">
        <Search aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <Input
          autoFocus
          type="search"
          aria-label={copy.search}
          placeholder={copy.search}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && results?.length === 1 && results[0].items.length === 1) {
              event.preventDefault();
              onAdd(results[0].items[0].type);
            }
          }}
          className="h-8 flex-1 border-0 p-0 text-[13px] shadow-none focus-visible:ring-0 md:text-[13px] dark:bg-transparent"
        />
      </label>
      {results ? (
        <div className="overflow-y-auto overscroll-contain px-2 pb-2">
          {results.length === 0 && <p role="status" className="p-4 text-center text-xs text-muted-foreground">{copy.empty}</p>}
          {results.map(({ key, tone, items }) => (
            <div key={key}>
              <h3 className={`px-2 py-1.5 text-xs font-semibold ${NODE_CATEGORY_THEMES[tone].paletteTitleClass}`}>{copy.sections[key]}</h3>
              <ComponentList items={items} tone={tone} onAdd={onAdd} draggable={!source} />
            </div>
          ))}
        </div>
      ) : (
        <Tabs defaultValue={sections[0].key}>
          <TabsList className="mx-3 mb-2 grid auto-cols-fr grid-flow-col" aria-label={messages.appSidebar.components} activateOnFocus>
            {sections.map(({ key }) => (
              <TabsTrigger
                key={key}
                value={key}
                className="h-7 px-1 text-xs"
              >
                {copy.sections[key]}
              </TabsTrigger>
            ))}
          </TabsList>
          {sections.map(({ key, tone, items }) => (
            <TabsContent key={key} value={key} className="overflow-y-auto overscroll-contain px-2 pb-2">
              <ComponentList items={items} tone={tone} onAdd={onAdd} draggable={!source} />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </>
  );
}
