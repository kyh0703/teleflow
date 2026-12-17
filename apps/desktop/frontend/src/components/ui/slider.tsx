import type { ComponentProps } from 'react';
import { Slider as Primitive } from 'radix-ui';
import { cn } from '@/lib/utils';

type SliderProps = Omit<ComponentProps<typeof Primitive.Root>, 'value' | 'onValueChange' | 'defaultValue'> & {
  value: number;
  onValueChange: (value: number) => void;
  'aria-label': string;
};

export function Slider({ value, onValueChange, className, 'aria-label': label, 'aria-valuetext': description, ...props }: SliderProps) {
  return <Primitive.Root data-slot="slider" {...props} value={[value]} onValueChange={([next]) => onValueChange(next)}
    className={cn('relative flex h-5 w-full min-w-0 touch-none items-center select-none data-disabled:opacity-50', className)}>
    <Primitive.Track data-slot="slider-track" className="relative h-1 w-full grow overflow-hidden rounded-full bg-muted-foreground/20">
      <Primitive.Range data-slot="slider-range" className="absolute h-full bg-primary" />
    </Primitive.Track>
    <Primitive.Thumb data-slot="slider-thumb" aria-label={label} aria-valuetext={description}
      className="block size-3.5 cursor-grab rounded-full border-2 border-primary bg-card shadow-xs outline-none hover:ring-4 hover:ring-primary/15 focus-visible:ring-4 focus-visible:ring-ring/40 active:cursor-grabbing disabled:cursor-default" />
  </Primitive.Root>;
}
