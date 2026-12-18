import { Outlet, createRootRoute } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useExecutionActions } from '@/features/execution/store/execution-store';
import { Toaster } from '@/components/ui/sonner';
import { AppStatusFooter } from '@/layouts/app-status-footer';
import { listenPhone } from '@/features/phone/phone-session';
import { usePbxMonitoring } from '@/features/settings/hooks/use-pbx-monitoring';
import { VoiceProvider } from '@/features/phone/voice-controls';
import { useOperatorAlerts } from '@/features/phone/use-operator-alerts';
import { CaptureIndicator } from '@/features/pcap/capture-save-controls';
import { SettingsModal } from '@/features/settings/components/settings-modal';

function RootComponent() {
  const { startListening, stopListening } = useExecutionActions();
  useEffect(listenPhone, []);
  usePbxMonitoring();
  useOperatorAlerts();
  useEffect(() => {
    startListening();
    return stopListening;
  }, [startListening, stopListening]);

  return (
    <>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
        <CaptureIndicator />
        <div className="min-h-0 flex-1 overflow-hidden">
          <VoiceProvider><Outlet /></VoiceProvider>
        </div>
        <AppStatusFooter />
      </div>
      <SettingsModal />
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
