import { Component, FolderTree } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface ActivityIconProps {
  icon: React.ComponentType<{ className?: string }>
  isActive: boolean
  onClick: () => void
  title: string
  disabled?: boolean
}

function ActivityIcon({ icon: Icon, isActive, onClick, title, disabled }: ActivityIconProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={onClick}
      title={title}
      disabled={disabled}
      className={cn(
        'relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors',
        disabled && 'cursor-not-allowed disabled:opacity-40',
        !disabled && isActive && 'bg-background text-foreground shadow-sm',
        !disabled && !isActive && 'text-muted-foreground hover:bg-background/80 hover:text-foreground',
      )}
    >
      {isActive && (
        <div className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-primary" />
      )}
      <Icon className="size-3.5" />
    </Button>
  )
}

interface ActivityBarProps {
  activePanel: 'scenario' | 'palette' | null
  onPanelSelect: (panel: 'scenario' | 'palette') => void
}

export function ActivityBar({ activePanel, onPanelSelect }: ActivityBarProps) {
  return (
    <div className="flex w-9 shrink-0 flex-col items-center border-r border-border bg-muted py-1.5">
      <div className="flex flex-col items-center gap-1">
        <ActivityIcon
          icon={FolderTree}
          isActive={activePanel === 'scenario'}
          onClick={() => onPanelSelect('scenario')}
          title="Scenario Tree"
        />
        <ActivityIcon
          icon={Component}
          isActive={activePanel === 'palette'}
          onClick={() => onPanelSelect('palette')}
          title="Node Palette"
        />
      </div>
    </div>
  )
}
