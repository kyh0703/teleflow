import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { RunLogWorkspace } from './run-log-workspace';
import { openRunLog, useRunLogStore } from '../store/run-log-store';

const mocks = vi.hoisted(() => ({ resize: undefined as undefined | ((size: { inPixels: number; asPercentage: number }) => void) }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ messages: getTranslations('en') }) }));
vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({ useCurrentFlowScenario: () => ({ scenarioId: 'current-scenario' }) }));
vi.mock('./run-log-sidebar', () => ({ RunLogSidebar: () => <section aria-label="Saved run browser" /> }));
vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children, onResize }: { children: React.ReactNode; onResize?: typeof mocks.resize }) => { if (onResize) mocks.resize = onResize; return <div>{children}</div>; },
  ResizableHandle: () => <div />,
}));
beforeEach(() => {
  useRunLogStore.setState({ request: null, revision: 0 });
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
});

it('opens a closed sidebar when results request a saved run', () => {
  render(<RunLogWorkspace><div>Canvas contents</div></RunLogWorkspace>);
  act(() => openRunLog({ runId: 'saved-log', sipCallId: 'requested-call' }));
  expect(screen.getByRole('button', { name: 'Run logs' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('region', { name: 'Saved run browser' })).toBeInTheDocument();
});

it('keeps the canvas mounted and remembers the sidebar state and resized width after reopening', () => {
  const first = render(<RunLogWorkspace><div>Canvas contents</div></RunLogWorkspace>);
  expect(screen.queryByRole('region', { name: 'Saved run browser' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Run logs' }));
  expect(screen.getByRole('region', { name: 'Saved run browser' })).toBeInTheDocument();
  expect(screen.getByText('Canvas contents')).toBeInTheDocument();
  act(() => { mocks.resize?.({ inPixels: 520, asPercentage: 40 }); });
  first.unmount();
  render(<RunLogWorkspace><div>Canvas contents</div></RunLogWorkspace>);
  expect(screen.getByRole('button', { name: 'Run logs' })).toHaveAttribute('aria-expanded', 'true');
  expect(JSON.parse(localStorage.getItem('teleflow-run-log-sidebar')!)).toEqual({ open: true, width: 520 });
  fireEvent.click(screen.getByRole('button', { name: 'Close run logs' }));
  expect(screen.queryByRole('region', { name: 'Saved run browser' })).not.toBeInTheDocument();
});
