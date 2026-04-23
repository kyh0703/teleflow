import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Separator } from '@/components/ui/separator';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { SettingsTab } from '@/router-types';
import { AppSidebar } from './app-sidebar';
import { FlowConsolePanel } from './flow-console-panel';
import { useWorkspaceConsoleOpen } from './store/workspace-panel-store';

function SettingsTabLink({
  label,
  to,
}: {
  label: string;
  to: '/settings/sip' | '/settings/general';
}) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: true }}
      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors"
      activeProps={{
        className: cn(
          'flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors',
          'bg-primary text-primary-foreground'
        ),
      }}
      inactiveProps={{
        className: cn(
          'flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors',
          'text-muted-foreground hover:bg-white hover:text-foreground dark:hover:bg-white/10 dark:hover:text-white'
        ),
      }}
    >
      <span className="font-semibold">{label}</span>
    </Link>
  );
}

interface SettingsWorkspaceProps {
  activeTab: SettingsTab;
  children?: ReactNode;
}

function SettingsWorkspace({ activeTab, children }: SettingsWorkspaceProps) {
  const { messages } = useI18n();
  const copy = messages.settingsLayout;
  const currentTitle = activeTab ? copy.titles[activeTab] : null;

  return (
    <div className="flex h-full flex-col bg-background">
      <div className="flex h-9 items-center bg-card px-4 dark:bg-black">
        <span className="text-xs font-semibold text-foreground">{copy.title}</span>
      </div>
      <Separator />

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-44 shrink-0 flex-col bg-[#f5f5f7] p-2.5 dark:bg-[#1d1d1f]">
          <div className="space-y-1">
            <SettingsTabLink label={copy.tabs.general} to="/settings/general" />
            <SettingsTabLink label={copy.tabs.sip} to="/settings/sip" />
          </div>
        </aside>
        <Separator orientation="vertical" />

        <section className="flex min-h-0 flex-1 flex-col bg-background">
          {activeTab === null ? (
            <div className="flex h-full items-center justify-center px-6">
              <div className="rounded-lg border border-dashed border-border bg-card px-6 py-10 text-sm text-muted-foreground">
                {copy.emptySelection}
              </div>
            </div>
          ) : null}

          {activeTab !== null ? (
            <div className="min-h-0 flex-1 overflow-auto">
              {currentTitle ? (
                <div className="px-6 py-5">
                  <h1 className="text-lg font-semibold text-foreground">{currentTitle}</h1>
                </div>
              ) : null}
              {children}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}

interface SettingsLayoutProps {
  activeTab: SettingsTab;
  children?: ReactNode;
}

export function SettingsLayout({ activeTab, children }: SettingsLayoutProps) {
  const isConsoleOpen = useWorkspaceConsoleOpen();

  return (
    <div className="flex h-screen w-screen bg-background text-foreground">
      <AppSidebar />
      <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {isConsoleOpen ? (
          <FlowConsolePanel>
            <SettingsWorkspace activeTab={activeTab}>{children}</SettingsWorkspace>
          </FlowConsolePanel>
        ) : (
          <SettingsWorkspace activeTab={activeTab}>{children}</SettingsWorkspace>
        )}
      </main>
    </div>
  );
}
