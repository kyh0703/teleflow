import { Outlet, createRootRoute } from '@tanstack/react-router';
import { Toaster } from '@/components/ui/sonner';
import { AppStatusFooter } from '@/layouts/app-status-footer';

function RootComponent() {
  return (
    <>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
        <div className="min-h-0 flex-1 overflow-hidden">
          <Outlet />
        </div>
        <AppStatusFooter />
      </div>
      <Toaster
        position="bottom-right"
        richColors
        offset={{ bottom: 28, right: 16 }}
        mobileOffset={{ bottom: 28, left: 16, right: 16 }}
      />
    </>
  );
}

export const Route = createRootRoute({
  component: RootComponent,
});
