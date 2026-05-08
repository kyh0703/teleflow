import * as ResizablePrimitive from "react-resizable-panels"

import { cn } from "@/lib/utils"

function ResizablePanelGroup({
  className,
  ...props
}: ResizablePrimitive.GroupProps) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      className={cn(
        "flex h-full w-full aria-[orientation=vertical]:flex-col",
        className
      )}
      {...props}
    />
  )
}

function ResizablePanel({ ...props }: ResizablePrimitive.PanelProps) {
  return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} />
}

function ResizableHandle({
  withHandle,
  className,
  ...props
}: ResizablePrimitive.SeparatorProps & {
  withHandle?: boolean
}) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      className={cn(
        "group relative z-10 flex shrink-0 items-center justify-center bg-transparent outline-hidden transition-colors focus-visible:outline-hidden aria-[orientation=vertical]:-mx-1.5 aria-[orientation=vertical]:h-full aria-[orientation=vertical]:w-3 aria-[orientation=horizontal]:-my-1.5 aria-[orientation=horizontal]:h-3 aria-[orientation=horizontal]:w-full",
        className
      )}
      {...props}
    >
      {withHandle && (
        <div
          data-slot="resizable-handle-indicator"
          className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[#81A1C1]/70 opacity-45 transition-[opacity,background-color,width,height] duration-150 group-hover:w-[2px] group-hover:opacity-100 group-focus-visible:w-[2px] group-focus-visible:opacity-100 group-active:w-[2px] group-active:opacity-100 group-aria-[orientation=horizontal]:inset-x-0 group-aria-[orientation=horizontal]:top-1/2 group-aria-[orientation=horizontal]:h-px group-aria-[orientation=horizontal]:w-full group-aria-[orientation=horizontal]:-translate-y-1/2 group-aria-[orientation=horizontal]:translate-x-0 group-aria-[orientation=horizontal]:group-hover:h-[2px] group-aria-[orientation=horizontal]:group-focus-visible:h-[2px] group-aria-[orientation=horizontal]:group-active:h-[2px] dark:bg-[#88C0D0]/70"
        />
      )}
    </ResizablePrimitive.Separator>
  )
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup }
