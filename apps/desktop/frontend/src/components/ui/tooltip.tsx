import type { ComponentProps } from 'react';
import { Tooltip as Primitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export const TooltipProvider = Primitive.Provider;
export const Tooltip = Primitive.Root;
export const TooltipTrigger = Primitive.Trigger;

export function TooltipContent({ className, sideOffset = 4, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal>
    <Primitive.Content data-slot="tooltip-content" sideOffset={sideOffset} {...props}
      className={cn('z-50 max-w-72 rounded-md bg-foreground px-2.5 py-1.5 text-xs break-words text-background shadow-sm', className)} />
  </Primitive.Portal>;
}
