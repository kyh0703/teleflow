import { createFileRoute } from '@tanstack/react-router';
import { SdpWorkbench } from '@/features/tools/sdp-workbench';

export const Route = createFileRoute('/flow/sdp')({ component: SdpWorkbench });
