import { Tabs as Primitive } from '@base-ui/react/tabs';
import { cn } from '@/lib/utils';

export function Tabs({ className, ...props }: Primitive.Root.Props & { className?: string }) {
  return <Primitive.Root data-slot="tabs" className={cn('flex min-h-0 flex-col', className)} {...props} />;
}

export function TabsList({ className, ...props }: Primitive.List.Props & { className?: string }) {
  return <Primitive.List data-slot="tabs-list" className={cn('inline-flex shrink-0 gap-1 rounded-xl bg-muted p-1', className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: Primitive.Tab.Props & { className?: string }) {
  return <Primitive.Tab data-slot="tabs-trigger" className={cn('inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-selected:bg-card aria-selected:text-[var(--accent-text)] aria-selected:shadow-sm', className)} {...props} />;
}

export function TabsContent({ className, ...props }: Primitive.Panel.Props & { className?: string }) {
  return <Primitive.Panel data-slot="tabs-content" className={cn('min-h-0 min-w-0 focus-visible:outline-ring', className)} {...props} />;
}
