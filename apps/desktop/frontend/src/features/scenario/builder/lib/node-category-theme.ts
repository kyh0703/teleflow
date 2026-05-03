export type NodeCategoryTone = 'sipInstance' | 'command' | 'event';

interface NodeCategoryTheme {
  paletteTitleClass: string;
  paletteItemClass: string;
  shellClass: string;
  shellDividerClass: string;
  iconClass: string;
}

export const NODE_CATEGORY_THEMES: Record<NodeCategoryTone, NodeCategoryTheme> = {
  sipInstance: {
    paletteTitleClass: 'text-[var(--accent-text)]',
    paletteItemClass:
      'border-border bg-card text-foreground shadow-none hover:border-primary/35 hover:bg-secondary dark:bg-[#242426] dark:hover:bg-[#2a2a2d]',
    shellClass: 'border-border bg-card dark:bg-[#242426]',
    shellDividerClass: 'border-border',
    iconClass:
      'border-primary/20 bg-primary/[0.08] text-[var(--accent-text)]',
  },
  command: {
    paletteTitleClass: 'text-[var(--accent-text)]',
    paletteItemClass:
      'border-border bg-card text-foreground shadow-none hover:border-primary/35 hover:bg-secondary dark:bg-[#242426] dark:hover:bg-[#2a2a2d]',
    shellClass: 'border-border bg-card dark:bg-[#242426]',
    shellDividerClass: 'border-border',
    iconClass: 'border-primary/20 bg-primary/[0.08] text-[var(--accent-text)]',
  },
  event: {
    paletteTitleClass: 'text-[var(--accent-text)]',
    paletteItemClass:
      'border-border bg-card text-foreground shadow-none hover:border-primary/35 hover:bg-secondary dark:bg-[#242426] dark:hover:bg-[#2a2a2d]',
    shellClass: 'border-border bg-card dark:bg-[#242426]',
    shellDividerClass: 'border-border',
    iconClass: 'border-primary/20 bg-primary/[0.08] text-[var(--accent-text)]',
  },
};
