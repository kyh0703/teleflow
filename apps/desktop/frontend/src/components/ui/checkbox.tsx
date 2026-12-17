import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { Checkbox as Primitive } from 'radix-ui';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

type Props = Omit<ComponentPropsWithoutRef<typeof Primitive.Root>, 'onCheckedChange'> & {
  onCheckedChange?: (checked: boolean) => void;
};

export const Checkbox = forwardRef<HTMLButtonElement, Props>(function Checkbox({ className, onCheckedChange, ...props }, ref) {
  return (
    <Primitive.Root ref={ref} data-slot="checkbox" {...props} onCheckedChange={next => onCheckedChange?.(next === true)}
      className={cn('peer inline-grid size-4 shrink-0 place-items-center rounded-[4px] border border-input bg-background shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:bg-input/30', className)}>
      <Primitive.Indicator className="grid place-items-center"><Check aria-hidden className="size-3.5" /></Primitive.Indicator>
    </Primitive.Root>
  );
});
