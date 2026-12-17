import type { ReactNode } from 'react';
import { RunLogWorkspace } from '@/features/logs/components/run-log-workspace';

export function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <RunLogWorkspace>
      <div className="operator-surface h-full min-w-0 overflow-auto">
        <div className="mx-auto max-w-[1280px] p-3 sm:p-5 xl:p-6">{children}</div>
      </div>
    </RunLogWorkspace>
  );
}
