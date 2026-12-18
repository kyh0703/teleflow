import type { ComponentPropsWithoutRef } from 'react';
import { Progress as Primitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export function Progress({ className, indicatorClassName, value, max = 100, ...props }: ComponentPropsWithoutRef<typeof Primitive.Root> & { indicatorClassName?: string }) {
  const current = value == null ? null : Math.min(max, Math.max(0, value));
  return (
    <Primitive.Root data-slot="progress" className={cn('relative h-2 w-full overflow-hidden rounded-full bg-primary/20', className)} max={max} value={current} {...props}>
      <Primitive.Indicator data-slot="progress-indicator" className={cn('h-full w-full bg-primary transition-transform', indicatorClassName)}
        style={{ transform: `translateX(-${100 - ((current ?? 0) / max) * 100}%)` }} />
    </Primitive.Root>
  );
}
