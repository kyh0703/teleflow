import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { RadioGroup as Primitive } from 'radix-ui';
import { Circle } from 'lucide-react';
import { cn } from '@/lib/utils';

export function RadioGroup({ className, ...props }: ComponentPropsWithoutRef<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="radio-group" className={cn('grid gap-3', className)} {...props} />;
}

export const RadioGroupItem = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<typeof Primitive.Item>>(
  function RadioGroupItem({ className, ...props }, ref) {
    return (
      <Primitive.Item ref={ref} data-slot="radio-group-item" {...props}
        className={cn('aspect-square size-4 shrink-0 rounded-full border border-input text-primary shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary', className)}>
        <Primitive.Indicator className="grid place-items-center"><Circle aria-hidden className="size-2 fill-current" /></Primitive.Indicator>
      </Primitive.Item>
    );
  }
);
