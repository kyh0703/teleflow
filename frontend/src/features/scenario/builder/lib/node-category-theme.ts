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
    paletteTitleClass: 'text-violet-700 dark:text-violet-300',
    paletteItemClass:
      'border-violet-200/80 bg-violet-50 text-violet-950 hover:bg-violet-100 dark:border-violet-900/80 dark:bg-violet-950/30 dark:text-violet-100 dark:hover:bg-violet-950/40',
    shellClass: 'border-violet-200/80 bg-violet-50/35 dark:border-violet-900/70 dark:bg-violet-950/12',
    shellDividerClass: 'border-violet-200/70 dark:border-violet-900/60',
    iconClass:
      'border-violet-200 bg-violet-100 text-violet-700 dark:border-violet-900/80 dark:bg-violet-950/45 dark:text-violet-200',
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
