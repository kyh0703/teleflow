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
    paletteTitleClass: 'text-sky-700 dark:text-sky-300',
    paletteItemClass:
      'border-border bg-muted/40 text-foreground hover:bg-muted/70 dark:border-border dark:bg-muted/30 dark:text-foreground dark:hover:bg-muted/45',
    shellClass: '',
    shellDividerClass: '',
    iconClass:
      'border-sky-200 bg-sky-100 text-sky-700 dark:border-sky-900/80 dark:bg-sky-950/45 dark:text-sky-200',
  },
  command: {
    paletteTitleClass: 'text-emerald-800 dark:text-emerald-200',
    paletteItemClass:
      'border-border bg-muted/40 text-foreground hover:bg-muted/70 dark:border-border dark:bg-muted/30 dark:text-foreground dark:hover:bg-muted/45',
    shellClass: '',
    shellDividerClass: '',
    iconClass: '',
  },
  event: {
    paletteTitleClass: 'text-amber-700 dark:text-amber-300',
    paletteItemClass:
      'border-border bg-muted/40 text-foreground hover:bg-muted/70 dark:border-border dark:bg-muted/30 dark:text-foreground dark:hover:bg-muted/45',
    shellClass: '',
    shellDividerClass: '',
    iconClass: '',
  },
};
