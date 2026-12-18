import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { TerminalSettings } from './terminal-settings';
import { terminalOptions, type TerminalOptions } from './terminal-options';

function Editor() {
  const [settings, set] = useState<TerminalOptions>({});
  return <TerminalSettings value={settings} onChange={patch => set(previous => ({ ...previous, ...patch }))} />;
}

it('separates idle monitoring from in-dialog OPTIONS and refresh negotiation', async () => {
  render(<I18nProvider><Editor /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: /Monitoring & session/ }));
  const monitor = screen.getByRole('switch', { name: 'OPTIONS monitoring' });
  expect(monitor).not.toBeChecked();
  fireEvent.click(monitor);
  const period = screen.getByLabelText('Probe interval (s)');
  expect(period).toHaveValue(60);
  fireEvent.change(period, { target: { value: '12' } });
  expect(screen.getByLabelText('Failure threshold')).toHaveValue(3);
  const method = screen.getByRole('combobox', { name: 'Session refresh method' });
  await chooseOption(method, 'OPTIONS');
  expect(screen.getByText(/without extending/)).toBeVisible();
  fireEvent.click(monitor);
  expect(screen.queryByLabelText('Probe interval (s)')).toBeNull();
  expect(screen.getByLabelText('Session interval (s)')).toHaveValue(1800);
  await chooseOption(method, 'UPDATE');
  expect(screen.getByText(/negotiated/)).toBeVisible();
  await chooseOption(method, 're-INVITE');
  expect(method).toHaveTextContent('re-INVITE');
  await chooseOption(method, 'NONE');
  expect(screen.queryByLabelText('Session interval (s)')).toBeNull();
});

it.each([{monitorIntervalSeconds: 0}, {monitorIntervalSeconds: 86401}, {monitorFailureLimit: 101}, {monitorFailureLimit: 1.5}, {sessionRefreshIntervalSeconds: 89}, {sessionRefreshMethod: 'OPTION'}])('rejects unsafe control values %o', value => {
  expect(terminalOptions.safeParse(value).success).toBe(false);
});
