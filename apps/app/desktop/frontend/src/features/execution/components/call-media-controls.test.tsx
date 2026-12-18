import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { SendLiveDTMF } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { CallMediaControls } from './call-media-controls';

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({ SendLiveDTMF: vi.fn() }));
const track = { instanceId: 'alice', sipCallId: 'wire', sent: 10, received: 10, timestamp: 1, rxEnabled: true, rxActive: true, final: false };

it('shows a masked result only after sending on the selected wire call and stops input on hangup', async () => {
  const send = vi.mocked(SendLiveDTMF);
  send.mockRejectedValueOnce(new Error('unsupported')).mockResolvedValueOnce(undefined);
  const view = render(<CallMediaControls track={track} running label="4000" />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: '4000 DTMF' }));
  const digits = screen.getByLabelText('DTMF digits');
  fireEvent.change(digits, { target: { value: '45#' } });
  fireEvent.click(screen.getByText('Send'));
  expect(await screen.findByText(/Could not complete DTMF/)).toBeVisible();
  expect(screen.queryByText(/RTP sent/)).toBeNull();
  await chooseOption(screen.getByRole('combobox', { name: 'DTMF method' }), 'SIP INFO');
  fireEvent.click(screen.getByText('Send'));
  expect(await screen.findByText(/SIP INFO accepted/)).toBeVisible();
  expect(send).toHaveBeenLastCalledWith('alice', 'wire', '45#', 'sip-info');
  expect(digits).toHaveValue('');
  expect(document.body.textContent).not.toContain('45#');
  view.rerender(<CallMediaControls track={{ ...track, final: true, recording: 'ready', recordingUrl: '/call-audio/one.wav' }} running={false} label="4000" />);
  expect(screen.queryByLabelText('DTMF digits')).toBeNull();
});
