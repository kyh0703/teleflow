import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { sdpTools } from './sdp-tools-messages';
import { SdpWorkbench } from './sdp-workbench';

const copy = sdpTools.en;
const desktop = vi.hoisted(() => ({
  isDesktop: vi.fn(() => true),
  setText: vi.fn<(text: string) => Promise<void>>(),
}));

vi.mock('@wailsio/runtime', () => ({
  Clipboard: { SetText: desktop.setText },
  System: { IsDesktop: desktop.isDesktop },
}));

function renderWorkbench(initialText?: string) {
  return render(<SdpWorkbench initialText={initialText} />, { wrapper: I18nProvider });
}

describe('SdpWorkbench', () => {
  afterEach(() => {
    desktop.isDesktop.mockReset();
    desktop.setText.mockReset();
    vi.unstubAllGlobals();
  });

  it('detects the original line endings on open and on a full paste before the editor normalizes them', () => {
    renderWorkbench('SIP/2.0 200 OK\nl: 4\n\nv=0\n');
    expect(screen.getByText('Content-Length: 4')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'LF' })).toBeChecked();
    const input = screen.getByRole<HTMLTextAreaElement>('textbox');
    input.select();
    fireEvent.paste(input, { clipboardData: { getData: () => 'v=0\r\ns=한\r\n' } });
    fireEvent.change(input, { target: { value: 'v=0\ns=한\n' } });
    expect(screen.getByRole('radio', { name: 'CRLF' })).toBeChecked();
    expect(screen.getByText('Content-Length: 12')).toBeInTheDocument();
  });

  it.each(['[redacted]', '[REDACTED]'])('reports masked body bytes without asserting a wire mismatch for %s', (mask) => {
    renderWorkbench(`SIP/2.0 200 OK\r\nContent-Length: 6\r\n\r\ns=${mask}\r\n`);
    expect(screen.getByText('Content-Length: 14')).toBeInTheDocument();
    expect(screen.getByText(copy.status.masked)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.copy })).toHaveAccessibleDescription(copy.status.masked);
    expect(screen.queryByText(copy.status.mismatch)).not.toBeInTheDocument();
    expect(screen.queryByText('+8 B')).not.toBeInTheDocument();
  });

  it('distinguishes a missing body separator from a valid empty SIP body', () => {
    const headers = 'SIP/2.0 200 OK\nContent-Length: 0\n';
    renderWorkbench(headers);
    const editor = screen.getByRole('textbox', { name: copy.input });
    const copyButton = screen.getByRole('button', { name: copy.copy });
    expect(editor).toBeInvalid();
    expect(editor).toHaveAccessibleDescription(expect.stringContaining(copy.status.incomplete));
    expect(copyButton).toBeDisabled();
    fireEvent.change(editor, { target: { value: `${headers}\n` } });
    expect(editor).toBeValid();
    expect(screen.getByText('Content-Length: 0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.copy })).toBeEnabled();
  });

  it('compares the body when only a SIP header is redacted', () => {
    renderWorkbench('SIP/2.0 200 OK\r\nAuthorization: [redacted]\r\nl: 5\r\n\r\nv=0\r\n');
    expect(screen.getByText(copy.status.match)).toBeInTheDocument();
  });

  it('reconstructs SIP line endings after textarea normalization and copies only the corrected header', async () => {
    desktop.setText.mockResolvedValueOnce(undefined);
    renderWorkbench();
    const message = 'SIP/2.0 200 OK\nAuthorization: Digest response="private-value"\nl: 15\n\nv=0\ns=서울\n';
    fireEvent.change(screen.getByRole('textbox'), { target: { value: message } });
    expect(screen.getByText('Content-Length: 15')).toBeInTheDocument();
    expect(screen.getByText(copy.status.match)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'LF' }));
    expect(screen.getByText('Content-Length: 13')).toBeInTheDocument();
    expect(screen.getByText(copy.status.mismatch)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: copy.copy }));
    expect(await screen.findByText(copy.copied)).toBeInTheDocument();
    expect(desktop.setText).toHaveBeenCalledExactlyOnceWith('Content-Length: 13');
  });

  it('loads a working example and resets the editor, computed header and media together', () => {
    renderWorkbench();
    expect(screen.getByRole('button', { name: copy.copy })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: copy.example }));
    expect(screen.getByRole('textbox')).toHaveFocus();
    const streams = screen.getByRole('region', { name: copy.media });
    expect(within(streams).getByText('opus/48000/2')).toBeInTheDocument();
    expect(within(streams).getByText('H264/90000')).toBeInTheDocument();
    expect(screen.getByText(copy.status.match)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: copy.reset }));
    expect(screen.getByRole('textbox')).toHaveFocus();
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.getByRole('button', { name: copy.copy })).toBeDisabled();
    expect(within(streams).queryByText('H264/90000')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Content-Length: \d+/)).not.toBeInTheDocument();
  });

  it('leaves the header selectable when clipboard permission is denied, without exposing errors', async () => {
    desktop.isDesktop.mockReturnValueOnce(false);
    const writeText = vi.fn().mockRejectedValue(new Error('private-details'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    renderWorkbench();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'v=0' } });
    fireEvent.click(screen.getByRole('button', { name: copy.copy }));
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.copyFailed);
    expect(screen.getByText('Content-Length: 3')).toBeInTheDocument();
    expect(screen.queryByText(/private-details/)).not.toBeInTheDocument();
  });

  it('does not retain pasted credentials when the workbench is reopened', () => {
    const { unmount } = renderWorkbench();
    const value = 'SIP/2.0 200 OK\nAuthorization: Digest response="private-value"\n\nv=0';
    fireEvent.change(screen.getByRole('textbox'), { target: { value } });
    expect(screen.getByText('Content-Length: 3')).toBeInTheDocument();
    unmount();
    renderWorkbench();
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(JSON.stringify([localStorage, sessionStorage])).not.toContain('private-value');
  });
});
