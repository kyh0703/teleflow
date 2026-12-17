import { createFileRoute } from '@tanstack/react-router';
import { PhoneWorkspace } from '@/features/phone/phone-workspace';

export const Route = createFileRoute('/flow/phone')({ component: PhoneWorkspace });
