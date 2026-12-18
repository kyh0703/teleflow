import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './collapsible';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

type Props = Omit<ComponentPropsWithoutRef<typeof Collapsible>, 'title'> & {
  title: ReactNode;
  triggerClassName?: string;
  contentClassName?: string;
};

export function Disclosure({ title, triggerClassName, contentClassName, children, className, ...props }: Props) {
  return (
    <Collapsible data-slot="collapsible" className={cn('group/disclosure', className)} {...props}>
      <CollapsibleTrigger data-slot="collapsible-trigger" className={cn('flex w-full cursor-pointer items-center gap-1.5 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring', triggerClassName)}>
        <ChevronRight aria-hidden className="size-3.5 shrink-0 transition-transform group-data-[state=open]/disclosure:rotate-90" />
        {title}
      </CollapsibleTrigger>
      <CollapsibleContent data-slot="collapsible-content" className={contentClassName}>{children}</CollapsibleContent>
    </Collapsible>
  );
}
