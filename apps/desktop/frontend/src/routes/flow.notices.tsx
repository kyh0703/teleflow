import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/flow/notices')({
  beforeLoad: () => { throw redirect({ to: '/flow/dashboard', replace: true }); },
});
