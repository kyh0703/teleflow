export type NodeCategoryTone = 'sipInstance' | 'command' | 'event';

export const NODE_CATEGORY_THEMES = {
  sipInstance: {
    paletteTitleClass: 'text-[var(--flow-phone-ink)]',
    paletteItemClass: 'bg-[var(--flow-phone)] text-[var(--flow-phone-ink)]',
  },
  command: {
    paletteTitleClass: 'text-[var(--flow-command-ink)]',
    paletteItemClass: 'bg-[var(--flow-command)] text-[var(--flow-command-ink)]',
  },
  event: {
    paletteTitleClass: 'text-[var(--flow-event-ink)]',
    paletteItemClass: 'bg-[var(--flow-event)] text-[var(--flow-event-ink)]',
  },
} as const;

export function nodeFill(type?: string) {
  if (type === 'command') return 'var(--flow-command)';
  if (type === 'event') return 'var(--flow-event)';
  return 'var(--flow-phone)';
}
