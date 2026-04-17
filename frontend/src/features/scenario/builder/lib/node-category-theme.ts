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
    paletteTitleClass: 'text-[#187574] dark:text-[#86ece2]',
    paletteItemClass:
      'border-[#bee8e4] bg-[#eefbf9] text-[#1f5f60] shadow-[0_10px_24px_rgba(24,117,116,0.08)] hover:bg-[#dff6f3] dark:border-[#27505a] dark:bg-[#132730] dark:text-[#d0fbf6] dark:hover:bg-[#17323d]',
    shellClass: 'border-[#d7f0ec] bg-[#f7fffd] dark:border-[#25454b] dark:bg-[#16242b]',
    shellDividerClass: 'border-[#d3ebe7]/80 dark:border-[#264850]/80',
    iconClass:
      'border-[#9ad7d0] bg-[#d6f5f0] text-[#116868] dark:border-[#2c6169] dark:bg-[#12353a] dark:text-[#98f3e7]',
  },
  command: {
    paletteTitleClass: 'text-[#7b3a56] dark:text-[#ffd3e6]',
    paletteItemClass:
      'border-[#f2d5e3] bg-[#fff5fa] text-[#6b3650] shadow-[0_10px_24px_rgba(174,82,130,0.10)] hover:bg-[#ffeaf5] dark:border-[#533248] dark:bg-[#2a1c28] dark:text-[#ffd6e7] dark:hover:bg-[#362131]',
    shellClass: 'border-[#f4d9e4] bg-[#fffafb] dark:border-[#513247] dark:bg-[#241b28]',
    shellDividerClass: 'border-[#ecd6df]/80 dark:border-[#563449]/70',
    iconClass: 'border-[#f0bfd6] bg-[#ffe1ef] text-[#a04375] dark:border-[#6a3d58] dark:bg-[#3b2030] dark:text-[#ffb8d5]',
  },
  event: {
    paletteTitleClass: 'text-[#8b5b16] dark:text-[#ffd48c]',
    paletteItemClass:
      'border-[#f5dfbb] bg-[#fff8ec] text-[#7a5517] shadow-[0_10px_24px_rgba(186,131,42,0.09)] hover:bg-[#fff0d6] dark:border-[#59431f] dark:bg-[#2d2416] dark:text-[#ffe1ad] dark:hover:bg-[#382c19]',
    shellClass: 'border-[#f3e1c2] bg-[#fffdf7] dark:border-[#5c4622] dark:bg-[#252116]',
    shellDividerClass: 'border-[#ecdcb9]/80 dark:border-[#624c27]/70',
    iconClass: 'border-[#f0d08a] bg-[#ffefc8] text-[#99620c] dark:border-[#6f5422] dark:bg-[#3d3015] dark:text-[#ffd67b]',
  },
};
