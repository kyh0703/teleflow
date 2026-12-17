import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { openSettings } from '@/features/settings/store/settings-modal-store';

function SettingsGeneralRedirect() {
  const navigate = useNavigate();
  useEffect(() => {
    openSettings('general');
    void navigate({ to: '/flow/dashboard', replace: true });
  }, [navigate]);
  return null;
}

export const Route = createFileRoute('/settings/general')({
  component: SettingsGeneralRedirect,
});
