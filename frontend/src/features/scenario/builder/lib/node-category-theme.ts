export type NodeCategoryTone = 'sipInstance' | 'command' | 'event';

interface NodeCategoryTheme {
  paletteTitleClass: string;
  paletteItemClass: string;
  shellClass: string;
  selectedShellClass: string;
  shellDividerClass: string;
  iconClass: string;
}

export const NODE_CATEGORY_THEMES: Record<NodeCategoryTone, NodeCategoryTheme> = {
  sipInstance: {
    paletteTitleClass: 'text-sky-700 dark:text-sky-300',
    paletteItemClass:
      'border-sky-200/80 bg-sky-50 text-sky-950 hover:bg-sky-100 dark:border-sky-900/80 dark:bg-sky-950/30 dark:text-sky-100 dark:hover:bg-sky-950/40',
    shellClass: 'border-sky-200/80 bg-sky-50/35 dark:border-sky-900/70 dark:bg-sky-950/12',
    selectedShellClass:
      'border-dashed border-sky-400 bg-sky-100/75 shadow-[0_0_0_1px_rgba(56,189,248,0.2),0_12px_32px_rgba(14,165,233,0.14)] ring-2 ring-sky-200/80 dark:border-sky-700 dark:bg-sky-950/30 dark:ring-sky-900/70',
    shellDividerClass: 'border-sky-200/70 dark:border-sky-900/60',
    iconClass:
      'border-sky-200 bg-sky-100 text-sky-700 dark:border-sky-900/80 dark:bg-sky-950/45 dark:text-sky-200',
  },
  command: {
    paletteTitleClass: 'text-emerald-800 dark:text-emerald-200',
    paletteItemClass:
      'border-emerald-300/90 bg-emerald-100 text-emerald-950 hover:bg-emerald-200/80 dark:border-emerald-800/90 dark:bg-emerald-950/45 dark:text-emerald-100 dark:hover:bg-emerald-900/70',
    shellClass:
      'border-emerald-300/80 bg-emerald-100/50 dark:border-emerald-800/80 dark:bg-emerald-950/18',
    selectedShellClass:
      'border-dashed border-emerald-400 bg-emerald-100/80 shadow-[0_0_0_1px_rgba(16,185,129,0.22),0_12px_32px_rgba(5,150,105,0.16)] ring-2 ring-emerald-200/80 dark:border-emerald-700 dark:bg-emerald-950/30 dark:ring-emerald-900/70',
    shellDividerClass: 'border-emerald-300/70 dark:border-emerald-800/70',
    iconClass:
      'border-emerald-300 bg-emerald-200 text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/65 dark:text-emerald-100',
  },
  event: {
    paletteTitleClass: 'text-amber-700 dark:text-amber-300',
    paletteItemClass:
      'border-amber-200/80 bg-amber-50 text-amber-950 hover:bg-amber-100 dark:border-amber-900/80 dark:bg-amber-950/30 dark:text-amber-100 dark:hover:bg-amber-950/40',
    shellClass: 'border-amber-200/80 bg-amber-50/35 dark:border-amber-900/70 dark:bg-amber-950/12',
    selectedShellClass:
      'border-dashed border-amber-400 bg-amber-100/75 shadow-[0_0_0_1px_rgba(251,191,36,0.22),0_12px_32px_rgba(245,158,11,0.15)] ring-2 ring-amber-200/80 dark:border-amber-700 dark:bg-amber-950/30 dark:ring-amber-900/70',
    shellDividerClass: 'border-amber-200/70 dark:border-amber-900/60',
    iconClass:
      'border-amber-200 bg-amber-100 text-amber-700 dark:border-amber-900/80 dark:bg-amber-950/45 dark:text-amber-200',
  },
};
