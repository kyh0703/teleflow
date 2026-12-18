import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type * as WailsRuntime from '@wailsio/runtime';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import type { ActionLog } from '../types/execution';
import { SipTimeline } from './execution-timeline';

vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof WailsRuntime>()),
  System: { IsDesktop: () => false },
}));

const raw = (ip: string) => `INVITE sip:5000@${ip} SIP/2.0\r\nVia: SIP/2.0/UDP ${ip}:5060\r\nAuthorization: Digest username="private-user", response="secret123"\r\nContent-Type: application/sdp\r\n\r\nv=0\r\nc=IN IP4 ${ip}\r\na=ice-pwd:private-ice\r\n`;
function packet(sequence: number, outgoing: boolean, body?: string): ActionLog {
  const dn = outgoing ? '4000' : '5000';
  return {
    id: String(sequence), sequence, timestamp: sequence, nodeId: '', instanceId: dn, instanceLabel: dn, message: '', level: 'info', source: 'sip',
    sipMessage: { direction: outgoing ? 'sent' : 'received', method: 'INVITE', from: '4000', to: '5000', raw: body, hasRaw: true,
      callId: outgoing ? 'first' : 'second', cseq: 1, correlationToken: 'linked', routeKind: 'pbx', pbxId: 'office' },
  };
}
const calls = [packet(1, true, raw('192.0.2.1')), packet(2, false, raw('192.0.2.2'))];
const panel = () => screen.getByRole('region', { name: 'Raw SIP Message' });
const arrows = () => screen.getAllByRole('button', { name: 'INVITE raw SIP message' });
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
afterEach(() => {
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

it('moves through packets without wrapping, leaves search keys alone and restores focus on close', () => {
  render(<SipTimeline callMessages={calls} />, { wrapper: I18nProvider });
  const [a, b] = arrows();
  fireEvent.click(a);
  fireEvent.keyDown(a, { key: 'ArrowDown' });
  expect(b).toHaveFocus();
  expect(panel()).toHaveTextContent('192.0.2.2');
  fireEvent.keyDown(b, { key: 'ArrowDown' });
  expect(b).toHaveAttribute('aria-pressed', 'true');
  fireEvent.keyDown(b, { key: 'f', metaKey: true });
  const input = within(panel()).getByRole('searchbox');
  expect(input).toHaveFocus();
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(b).toHaveAttribute('aria-pressed', 'true');
  fireEvent.keyDown(panel(), { key: 'ArrowUp' });
  expect(panel()).toHaveTextContent('192.0.2.1');
  fireEvent.click(screen.getByRole('button', { name: 'Close SIP message' }));
  expect(a).toHaveFocus();
});

it('compares both legs from the receiving hop and copies only sanitized SIP with original line endings', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<SipTimeline callMessages={calls} />, { wrapper: I18nProvider });
  fireEvent.click(arrows()[1]);
  fireEvent.click(screen.getByRole('button', { name: 'Copy raw SIP message' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('INVITE sip:5000@192.0.2.2 SIP/2.0\r\nVia: SIP/2.0/UDP 192.0.2.2:5060\r\nAuthorization: [redacted]\r\nContent-Type: application/sdp\r\n\r\nv=0\r\nc=IN IP4 192.0.2.2\r\na=ice-pwd: [redacted]\r\n'));
  fireEvent.click(screen.getByRole('button', { name: 'Compare PBX legs' }));
  const diff = screen.getByRole('dialog', { name: 'Compare messages' });
  expect(diff).toHaveTextContent('192.0.2.1');
  expect(diff).toHaveTextContent('192.0.2.2');
  expect(diff).not.toHaveTextContent(/private-user|private-ice|secret123/);
  fireEvent.keyDown(diff, { key: 'Escape' });
  expect(arrows()[1]).toHaveAttribute('aria-pressed', 'true');
});

it('retains the selected signal when returning from full screen', () => {
  render(<SipTimeline callMessages={calls} />, { wrapper: I18nProvider });
  fireEvent.click(arrows()[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Expand SIP message' }));
  const dialog = screen.getByRole('dialog', { name: 'Raw SIP Message' });
  expect(dialog).toHaveTextContent('192.0.2.1');
  fireEvent.keyDown(dialog, { key: 'ArrowDown' });
  expect(dialog).toHaveTextContent('192.0.2.2');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Return to split view' }));
  expect(panel()).toHaveTextContent('192.0.2.2');
  expect(arrows()[1]).toHaveAttribute('aria-pressed', 'true');
});

it('can compare manually without inferring an unrelated pair', async () => {
  const third = packet(3, true, raw('192.0.2.9'));
  third.sipMessage!.method = 'BYE';
  render(<SipTimeline callMessages={[calls[0], third]} />, { wrapper: I18nProvider });
  fireEvent.click(arrows()[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Compare messages' }));
  const dialog = screen.getByRole('dialog', { name: 'Compare messages' });
  const select = within(dialog).getByRole('combobox', { name: 'Compare with' });
  expect(select).toHaveTextContent('Choose a second message');
  await chooseOption(select, /^#2 TX BYE/);
  expect(dialog).toHaveTextContent('192.0.2.9');
  expect(dialog).toHaveTextContent('192.0.2.1');
});

it('drops stale reads on rapid changes and never exposes backend errors', async () => {
  const deferred = Promise.withResolvers<string>();
  const load = vi.fn().mockReturnValueOnce(deferred.promise).mockRejectedValueOnce(new Error('sensitive details')).mockResolvedValueOnce(raw('192.0.2.2'));
  render(<SipTimeline callMessages={[packet(1, true), packet(2, false)]} loadRawMessage={load} />, { wrapper: I18nProvider });
  fireEvent.click(arrows()[0]);
  fireEvent.click(arrows()[1]);
  expect(await screen.findByRole('alert')).not.toHaveTextContent('sensitive details');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(panel()).toHaveTextContent('192.0.2.2'));
  await act(async () => { deferred.resolve(raw('192.0.2.1')); });
  expect(panel()).not.toHaveTextContent('192.0.2.1');
  expect(panel()).toHaveTextContent('192.0.2.2');
});
