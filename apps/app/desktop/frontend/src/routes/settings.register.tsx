import { createFileRoute } from '@tanstack/react-router';
import { RoutePending } from '@/components/route-pending';
import { RegisterProfilesPage } from '@/features/register-profiles/components/register-profiles-page';
import { useI18n } from '@/lib/i18n/provider';

export function SettingsRegisterPending() {
  const { messages } = useI18n();
  const copy = messages.registerProfiles.page;

  return (
    <RoutePending
      title={copy.title}
      description={copy.loading}
    />
  );
}

export const Route = createFileRoute('/settings/register')({
  component: RegisterProfilesPage,
  pendingComponent: SettingsRegisterPending,
});
