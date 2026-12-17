import { createFileRoute } from '@tanstack/react-router';
import { TestDashboard } from '@/features/dashboard/test-dashboard';

export const Route = createFileRoute('/flow/dashboard')({ component: TestDashboard });
