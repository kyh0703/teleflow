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
      'border-sky-200/80 bg-sky-50 text-sky-950 hover:bg-sky-100 dark:border-sky-900/80 dark:bg-sky-950/30 dark:text-sky-100 dark:hover:bg-sky-950/40',
    shellClass: 'border-sky-200/80 bg-sky-50/35 dark:border-sky-900/70 dark:bg-sky-950/12',
    shellDividerClass: 'border-sky-200/70 dark:border-sky-900/60',
    iconClass:
      'border-sky-200 bg-sky-100 text-sky-700 dark:border-sky-900/80 dark:bg-sky-950/45 dark:text-sky-200',
  },
  command: {
    paletteTitleClass: 'text-violet-800 dark:text-violet-200',
    paletteItemClass:
      'border-violet-300/90 bg-violet-100 text-violet-950 hover:bg-violet-200/80 dark:border-violet-800/90 dark:bg-violet-950/45 dark:text-violet-100 dark:hover:bg-violet-900/70',
    shellClass: 'border-violet-300/80 bg-violet-100/50 dark:border-violet-800/80 dark:bg-violet-950/18',
    shellDividerClass: 'border-violet-300/70 dark:border-violet-800/70',
    iconClass:
      'border-violet-300 bg-violet-200 text-violet-800 dark:border-violet-800/80 dark:bg-violet-950/65 dark:text-violet-100',
  },
  event: {
    paletteTitleClass: 'text-amber-700 dark:text-amber-300',
    paletteItemClass:
      'border-amber-200/80 bg-amber-50 text-amber-950 hover:bg-amber-100 dark:border-amber-900/80 dark:bg-amber-950/30 dark:text-amber-100 dark:hover:bg-amber-950/40',
    shellClass: 'border-amber-200/80 bg-amber-50/35 dark:border-amber-900/70 dark:bg-amber-950/12',
    shellDividerClass: 'border-amber-200/70 dark:border-amber-900/60',
    iconClass:
      'border-amber-200 bg-amber-100 text-amber-700 dark:border-amber-900/80 dark:bg-amber-950/45 dark:text-amber-200',
  },
};
