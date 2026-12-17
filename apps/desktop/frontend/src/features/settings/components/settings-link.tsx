import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { openSettings, type SettingsSection } from '../store/settings-modal-store';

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
  const to = section === 'pbx' ? '/settings/sip' : '/settings/general';
  return (
    <Link
      to={to}
      disabled={disabled}
      className={className}
      onClick={(event) => {
        if (disabled) return;
        event.preventDefault();
        openSettings(section);
      }}
    >
      {children}
    </Link>
  );
}
