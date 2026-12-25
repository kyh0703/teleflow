import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { openSettings, useSettingsModal } from '../store/settings-modal-store';

export type SettingsSection = 'general' | 'pbx' | 'register';

const sectionRoutes = {
  general: '/settings/general',
  pbx: '/settings/sip',
  register: '/settings/register',
} as const satisfies Record<SettingsSection, string>;

export function SettingsLink({
  section = 'general',
  className,
  children,
  disabled,
}: {
  section?: SettingsSection;
  className?: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Link
      to={sectionRoutes[section]}
      disabled={disabled}
      className={className}
      onClick={(event) => {
        if (disabled) return;
        if (section !== 'general') {
          useSettingsModal.getState().closeSettings();
          return;
        }
        event.preventDefault();
        openSettings();
      }}
    >
      {children}
    </Link>
  );
}
