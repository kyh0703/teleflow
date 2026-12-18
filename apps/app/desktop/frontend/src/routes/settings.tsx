import { Outlet, createFileRoute } from '@tanstack/react-router';
import { SettingsLayout } from '@/layouts/settings-layout';

function SettingsRouteComponent() {
  return (
    <SettingsLayout>
      <Outlet />
    </SettingsLayout>
  );
}

export const Route = createFileRoute('/settings')({
  component: SettingsRouteComponent,
});
