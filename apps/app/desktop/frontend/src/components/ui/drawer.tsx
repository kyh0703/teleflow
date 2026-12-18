import type { ComponentProps, HTMLAttributes } from 'react';
import { Drawer as Primitive } from '@base-ui/react/drawer';
import { cn } from '@/lib/utils';

export const Drawer = Primitive.Root;
export const DrawerClose = Primitive.Close;
export const DrawerTitle = Primitive.Title;

export function DrawerContent({ className, children, ...props }: ComponentProps<typeof Primitive.Popup> & { className?: string }) {
  return (
    <Primitive.Portal>
      <Primitive.Backdrop data-slot="drawer-overlay" className="fixed inset-0 z-50 bg-black/35 transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none" />
      <Primitive.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
        <Primitive.Popup data-slot="drawer-content" {...props} className={cn(
          'flex max-h-[calc(100dvh-2rem)] min-h-0 w-full min-w-0 flex-col overflow-hidden rounded-t-2xl border bg-background text-foreground shadow-xl outline-none',
          'translate-y-[var(--drawer-swipe-movement-y,0px)] transition-transform duration-200 ease-out data-[swiping]:transition-none data-[starting-style]:translate-y-full data-[ending-style]:translate-y-full motion-reduce:transition-none',
          className,
        )}>
          <div aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/35" />
          <Primitive.Content className="flex min-h-0 flex-1 flex-col pb-[env(safe-area-inset-bottom)]">{children}</Primitive.Content>
        </Primitive.Popup>
      </Primitive.Viewport>
    </Primitive.Portal>
  );
}

export function DrawerHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="drawer-header" className={cn('flex shrink-0 items-center gap-2 border-b px-3 py-2', className)} {...props} />;
}
