import { fireEvent, render, screen } from '@testing-library/react';
import type { MouseEvent, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSettingsModal } from '../store/settings-modal-store';
import { SettingsLink } from './settings-link';

const router = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, onClick }: { to: string; children: ReactNode; onClick: (event: MouseEvent) => void }) => (
    <a
      href={to}
      onClick={(event) => {
        onClick(event);
        if (!event.defaultPrevented) router.navigate(to);
        event.preventDefault();
      }}
    >
      {children}
    </a>
  ),
}));

beforeEach(() => {
  router.navigate.mockReset();
  useSettingsModal.setState({ open: false });
});

it.each([
  ['pbx', '/settings/sip'],
  ['register', '/settings/register'],
] as const)('links the %s section to its own page and closes the settings modal on the way', (section, href) => {
  useSettingsModal.setState({ open: true });
  render(<SettingsLink section={section}>Open</SettingsLink>);

  fireEvent.click(screen.getByRole('link', { name: 'Open' }));

  expect(router.navigate.mock.calls).toEqual([[href]]);
  expect(useSettingsModal.getState().open).toBe(false);
});

it('opens general settings in the modal instead of following the link', () => {
  render(<SettingsLink>Open</SettingsLink>);

  fireEvent.click(screen.getByRole('link', { name: 'Open' }));

  expect(router.navigate).not.toHaveBeenCalled();
  expect(useSettingsModal.getState().open).toBe(true);
});
