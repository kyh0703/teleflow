import { createFileRoute } from '@tanstack/react-router';
import { RoutePending } from '@/components/route-pending';
import { useI18n } from '@/lib/i18n/provider';

export function SettingsMediaPage() {
  const { messages } = useI18n();
  const copy = messages.settingsMedia;

  return (
    <div className="p-6">
      <div className="rounded-2xl border border-dashed border-border bg-muted/10 p-6 text-sm text-muted-foreground">
        {copy.emptyState}
      </div>
    </div>
  );
}

export function SettingsMediaPending() {
  const { messages } = useI18n();
  const copy = messages.settingsMedia;

  return (
    <RoutePending
      title={copy.pendingTitle}
      description={copy.pendingDescription}
    />
  );
}

export const Route = createFileRoute('/settings/media')({
  component: SettingsMediaPage,
  pendingComponent: SettingsMediaPending,
});
