import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-resizable-panels', () => ({
  Group: ({
    children,
    className,
    orientation,
    ...props
  }: {
    children: React.ReactNode
    className?: string
    orientation?: 'horizontal' | 'vertical'
  }) => (
    <div
      className={className}
      aria-orientation={orientation}
      {...props}
    >
      {children}
    </div>
  ),
  Panel: ({
    children,
    ...props
  }: {
    children: React.ReactNode
  }) => <div {...props}>{children}</div>,
  Separator: ({
    children,
    className,
    ...props
  }: {
    children?: React.ReactNode
    className?: string
  }) => (
    <div
      role="separator"
      className={className}
      {...props}
    >
      {children}
    </div>
  ),
}))

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './resizable'

describe('ResizableHandle', () => {
  it('uses a full-height hit area for horizontal panel groups', () => {
    render(
      <div className="h-64 w-64">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel defaultSize="50%">
            <div>left</div>
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="50%">
            <div>right</div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    )

    const separator = screen.getByRole('separator')
    const indicator = separator.querySelector('[data-slot="resizable-handle-indicator"]')

    expect(separator.className).toContain('aria-[orientation=vertical]:h-full')
    expect(separator.className).toContain('aria-[orientation=vertical]:w-3')
    expect(separator.className).toContain('aria-[orientation=vertical]:-mx-1.5')
    expect(indicator).not.toBeNull()
    expect(indicator?.className).toContain('inset-y-0')
    expect(indicator?.className).toContain('w-px')
    expect(indicator?.className).toContain('opacity-45')
    expect(indicator?.className).toContain('group-hover:w-[2px]')
    expect(indicator?.className).toContain('group-hover:opacity-100')
    expect(indicator?.className).toContain('group-aria-[orientation=horizontal]:w-full')
  })

  it('uses a full-width hit area for vertical panel groups', () => {
    render(
      <div className="h-64 w-64">
        <ResizablePanelGroup orientation="vertical">
          <ResizablePanel defaultSize="50%">
            <div>top</div>
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="50%">
            <div>bottom</div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    )

    const separator = screen.getByRole('separator')
    const indicator = separator.querySelector('[data-slot="resizable-handle-indicator"]')

    expect(separator.className).toContain('aria-[orientation=horizontal]:h-3')
    expect(separator.className).toContain('aria-[orientation=horizontal]:w-full')
    expect(separator.className).toContain('aria-[orientation=horizontal]:-my-1.5')
    expect(indicator).not.toBeNull()
    expect(indicator?.className).toContain('group-aria-[orientation=horizontal]:h-px')
    expect(indicator?.className).toContain('group-aria-[orientation=horizontal]:w-full')
    expect(indicator?.className).toContain('group-aria-[orientation=horizontal]:-translate-y-1/2')
    expect(indicator?.className).toContain('opacity-45')
    expect(indicator?.className).toContain('group-aria-[orientation=horizontal]:group-hover:h-[2px]')
  })
})
