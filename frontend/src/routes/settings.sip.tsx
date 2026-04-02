import { createFileRoute } from '@tanstack/react-router';
import { RoutePending } from '@/components/route-pending';
import { SettingsPanel } from '@/features/settings/components/settings-panel';
import { useI18n } from '@/lib/i18n/provider';

export function SettingsSipPending() {
  const { messages } = useI18n();
  const copy = messages.settingsSip;

  return (
    <RoutePending
      title={copy.pendingTitle}
      description={copy.pendingDescription}
    />
  );
}

export const Route = createFileRoute('/settings/sip')({
  component: SettingsPanel,
  pendingComponent: SettingsSipPending,
});
