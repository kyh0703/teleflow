import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as Wails from '@wailsio/runtime';
import { getTranslations } from '@/lib/i18n/messages';
import { logApi } from '@/features/logs/api';
import { chooseOption } from '@/test/choose-option';
import type { Preview } from '../../../bindings/teleflow/internal/app/pcapimport/models';
import { pcapImport } from './pcap-import-messages';
import { PcapImportPage } from './pcap-import-page';

const api = vi.hoisted(() => ({
  select: vi.fn(), create: vi.fn(), audio: vi.fn(), release: vi.fn(), status: vi.fn(), saved: vi.fn(),
  navigate: vi.fn(), locale: 'en' as 'en' | 'ko', desktop: false,
}));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  SelectPCAP: api.select, CreatePCAPScenario: api.create, PCAPAudio: api.audio, ReleasePCAP: api.release,
  LocalPCAPStatus: api.status, PreviewSavedPCAP: api.saved,
}));
vi.mock('@wailsio/runtime', async importOriginal => {
  const runtime = await importOriginal<typeof Wails>();
  return { ...runtime, System: { ...runtime.System, IsDesktop: () => api.desktop } };
});
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => api.navigate }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: api.locale, messages: getTranslations(api.locale) }) }));

const invite = {
  timestampMicros: 1_002_001, sourceAddr: '192.0.2.31:5060', destinationAddr: '192.0.2.32:5060', transport: 'UDP',
  callId: 'partial@example.test', method: 'INVITE', code: 0, cseq: 9,
  raw: 'INVITE [redacted] SIP/2.0\r\nCall-ID: partial@example.test\r\nContent-Type: application/sdp\r\n\r\nv=0\r\nm=audio 4010 RTP/AVP 0\r\n',
};
const register = {
  ...invite, timestampMicros: 1_002_300, callId: 'reg@test', method: 'REGISTER',
  raw: 'REGISTER [redacted] SIP/2.0\r\nCall-ID: reg@test\r\nCSeq: 9 REGISTER\r\n\r\n',
};

const preview: Preview = {
  token: 'capture-one', name: 'lab-192.0.2.11.pcapng', format: 'PCAPNG', packets: 7842, skipped: 6, messages: 15,
  flow: [
    invite, register,
    { ...invite, timestampMicros: 1_002_420, destinationAddr: '192.0.2.33:5060' },
    { ...invite, timestampMicros: 1_002_500, method: 'CANCEL', raw: 'CANCEL [redacted] SIP/2.0\r\nCSeq: 9 CANCEL\r\n\r\n' },
  ],
  calls: [
    {
      callId: 'connected@example.test', caller: '192.0.2.11:5060', receiver: '192.0.2.12:5060', transport: 'TCP',
      durationMs: 41200, finalCode: 200, duplicates: 3, rtpPackets: 147, blocked: '', warnings: ['dtmf', 'transport', 'timing'],
      signals: [
        { atMs: 0, caller: true, method: 'INVITE', code: 0, cseq: 81 },
        { atMs: 160, caller: false, method: 'INVITE', code: 200, cseq: 81 },
        { atMs: 170, caller: true, method: 'ACK', code: 0, cseq: 81 },
        { atMs: 2200, caller: true, method: 'INFO', code: 0, cseq: 82 },
        { atMs: 2210, caller: false, method: 'INFO', code: 200, cseq: 82 },
        { atMs: 41100, caller: false, method: 'BYE', code: 0, cseq: 98 },
        { atMs: 41200, caller: true, method: 'BYE', code: 200, cseq: 98 },
      ],
      steps: [
        { atMs: 160, caller: false, kind: 'answer', code: 200 },
        { atMs: 2200, caller: true, kind: 'info', code: 0 },
        { atMs: 4200, caller: false, kind: 'rtp-digit', code: 0 },
        { atMs: 41100, caller: false, kind: 'release', code: 0 },
      ],
    },
    {
      callId: 'partial@example.test', caller: '192.0.2.31:5060', receiver: '192.0.2.32:5060', transport: 'UDP',
      durationMs: 900, finalCode: 0, duplicates: 0, rtpPackets: 0, blocked: 'cancelled', warnings: ['auth'], steps: [],
      signals: [
        { atMs: 0, caller: true, method: 'INVITE', code: 0, cseq: 9 },
        { atMs: 900, caller: true, method: 'CANCEL', code: 0, cseq: 9 },
      ],
    },
    {
      callId: 'busy@example.test', caller: '192.0.2.41:5060', receiver: '192.0.2.42:5060', transport: 'UDP',
      durationMs: 90, finalCode: 486, duplicates: 0, rtpPackets: 0, blocked: '', warnings: [],
      signals: [
        { atMs: 0, caller: true, method: 'INVITE', code: 0, cseq: 4 },
        { atMs: 80, caller: false, method: 'INVITE', code: 486, cseq: 4 },
        { atMs: 90, caller: true, method: 'ACK', code: 0, cseq: 4 },
      ],
      steps: [{ atMs: 80, caller: false, kind: 'reject', code: 486 }],
    },
  ],
};

const cancelled: Preview['calls'][number] = {
  callId: 'withdrawn@example.test', caller: '192.0.2.51:5060', receiver: '192.0.2.52:5060', transport: 'UDP',
  durationMs: 720, finalCode: 487, duplicates: 0, rtpPackets: 0, blocked: '', warnings: [],
  signals: [
    { atMs: 0, caller: true, method: 'INVITE', code: 0, cseq: 42 },
    { atMs: 70, caller: false, method: 'INVITE', code: 180, cseq: 42 },
    { atMs: 600, caller: true, method: 'CANCEL', code: 0, cseq: 42 },
    { atMs: 680, caller: false, method: 'INVITE', code: 487, cseq: 42 },
    { atMs: 690, caller: true, method: 'ACK', code: 0, cseq: 42 },
    { atMs: 720, caller: false, method: 'CANCEL', code: 200, cseq: 42 },
  ],
  steps: [
    { atMs: 70, caller: false, kind: 'ring', code: 180 },
    { atMs: 600, caller: true, kind: 'cancel', code: 0 },
  ],
};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  api.locale = 'en';
  api.desktop = false;
  api.select.mockReset().mockResolvedValue(preview);
  api.create.mockReset().mockResolvedValue('saved-flow');
  api.navigate.mockReset();
  api.status.mockReset().mockResolvedValue({ active: false, name: '' });
  api.saved.mockReset();
  api.audio.mockReset();
  api.release.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openCapture() {
  render(<PcapImportPage />);
  fireEvent.click(screen.getByRole('button', { name: pcapImport[api.locale].choose }));
  await screen.findByText(preview.name);
}

it('distinguishes message senders from call roles and previews sanitized actions before saving', async () => {
  await openCapture();
  const trace = screen.getByRole('table', { name: 'SIP messages' });
  expect(within(trace).getByRole('row', { name: /0\.160.*Receiver.*200.*INVITE.*81/ })).toBeVisible();
  expect(within(trace).getByRole('row', { name: /41\.200.*Caller.*200.*BYE.*98/ })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent(/Packets\s*7,842\s*SIP messages\s*15/);
  const details = screen.getByRole('region', { name: 'Captured call' });
  expect(details).toHaveTextContent(/SIP messages\s*10\s*Duplicates\s*3/);
  expect(details).toHaveTextContent(/RTP packets\s*147/);
  const steps = screen.getByRole('list', { name: 'Scenario actions' });
  expect(steps).toHaveTextContent(/Caller\s*SIP INFO DTMF 1/);
  expect(steps).toHaveTextContent(/Receiver\s*RTP DTMF 1/);
  expect(steps).toHaveTextContent(/Receiver\s*Hang up/);
  expect(api.create).not.toHaveBeenCalled();
  const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'Scenario name' }).value;
  expect(name.trim()).not.toBe('');
  expect(name).not.toMatch(/192\.0\.2|lab-|connected|example\.test/);
  fireEvent.click(screen.getByRole('button', { name: 'Create scenario' }));
  await waitFor(() => expect(api.create).toHaveBeenCalledWith('capture-one', 0, name, true));
});

it('saves the original call index after filtering, trims the name and opens only the saved editor', async () => {
  const saving = Promise.withResolvers<string>();
  api.create.mockReturnValueOnce(saving.promise);
  await openCapture();
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: '192.0.2.42' } });
  expect(screen.getByRole('radio', { name: /busy@example.test/ })).toBeChecked();
  fireEvent.change(search, { target: { value: 'no such call' } });
  expect(screen.queryByRole('button', { name: 'Create scenario' })).toBeNull();
  fireEvent.change(search, { target: { value: 'BUSY@' } });
  expect(screen.getByRole('radio')).toBeChecked();
  await chooseOption(screen.getByRole('combobox', { name: 'Call result' }), 'Rejected');
  fireEvent.change(search, { target: { value: '486' } });
  expect(screen.getByRole('list', { name: 'Scenario actions' })).toHaveTextContent(/Reject\s*486/);
  const name = screen.getByRole('textbox', { name: 'Scenario name' });
  const create = screen.getByRole('button', { name: 'Create scenario' });
  fireEvent.change(name, { target: { value: '   ' } });
  expect(create).toBeDisabled();
  fireEvent.change(name, { target: { value: '   Busy branch   ' } });
  fireEvent.click(screen.getByRole('switch', { name: 'Keep timing' }));
  fireEvent.change(search, { target: { value: '' } });
  await chooseOption(screen.getByRole('combobox', { name: 'Call result' }), 'All results');
  expect(screen.getByRole('radio', { name: /busy@example.test/ })).toBeChecked();
  fireEvent.click(create);
  expect(create).toBeDisabled();
  expect(api.navigate).not.toHaveBeenCalled();
  await waitFor(() => expect(api.create).toHaveBeenCalledWith('capture-one', 2, 'Busy branch', false));
  await act(async () => saving.resolve('saved-busy'));
  expect(api.navigate).toHaveBeenCalledWith({ to: '/flow/$id', params: { id: 'saved-busy' }, search: { name: 'Busy branch' } });
});

it('filters a cancelled INVITE separately from rejections and saves its original capture index', async () => {
  api.select.mockResolvedValueOnce({ ...preview, messages: 21, calls: [...preview.calls, cancelled] });
  await openCapture();
  const filter = screen.getByRole('combobox', { name: 'Call result' });
  await chooseOption(filter, 'Rejected');
  expect(screen.getByRole('radio')).toHaveAccessibleName(/486 Rejected/);
  await chooseOption(filter, 'Cancelled');
  expect(screen.getByRole('radio')).toHaveAccessibleName(/487 Cancelled.*withdrawn@example.test/);
  expect(screen.getByRole('radio')).toBeChecked();

  const trace = screen.getByRole('table', { name: 'SIP messages' });
  expect(trace).toHaveTextContent(/Caller\s*CANCEL.*Receiver\s*487\s*\(INVITE\).*Caller\s*ACK.*Receiver\s*200\s*\(CANCEL\)/);
  const actions = screen.getByRole('list', { name: 'Scenario actions' });
  expect(actions).toHaveTextContent(/Receiver\s*Ring\s*180.*Caller\s*Send CANCEL/);
  expect(actions).toHaveTextContent(/200 \(CANCEL\).*487 \(INVITE\).*ACK/);
  expect(actions).not.toHaveTextContent(/Reject|Hang up/);
  fireEvent.click(screen.getByRole('button', { name: 'Create scenario' }));
  await waitFor(() => expect(api.create).toHaveBeenCalledWith('capture-one', 3, expect.any(String), true));
});

it('explains missing cancellation responses in Korean without inserting them into the capture', async () => {
  api.locale = 'ko';
  api.select.mockResolvedValueOnce({ ...preview, messages: 4, calls: [{
    ...cancelled, durationMs: 680, signals: cancelled.signals.slice(0, 4), warnings: ['missing-cancel-ok', 'missing-ack'],
  }] });
  await openCapture();
  expect(screen.getByRole('radio')).toHaveAccessibleName(/487 발신 취소/);
  expect(screen.getByRole('table')).not.toHaveTextContent(/200|ACK/);
  expect(screen.getByText(/캡처.*200 \(CANCEL\).*확인/)).toBeVisible();
  expect(screen.getByText(/캡처.*ACK/)).toBeVisible();
  expect(screen.getByRole('button', { name: pcapImport.ko.create })).toBeEnabled();
});

it('blocks an answered INVITE that crossed a failed CANCEL rather than offering an answered scenario', async () => {
  api.select.mockResolvedValueOnce({ ...preview, messages: 5, calls: [{
    ...cancelled, finalCode: 200, blocked: 'cancel-race', steps: [],
    signals: [
      ...cancelled.signals.slice(0, 3),
      { atMs: 680, caller: false, method: 'INVITE', code: 200, cseq: 42 },
      { atMs: 720, caller: false, method: 'CANCEL', code: 481, cseq: 42 },
    ],
  }] });
  await openCapture();
  expect(screen.getByRole('radio')).toHaveAccessibleName(/200 Blocked/);
  expect(screen.getByText(/CANCEL failed.*final response/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Create scenario' })).toBeNull();
});

it('keeps blocked calls inspectable without offering to create them', async () => {
  api.locale = 'ko';
  await openCapture();
  fireEvent.click(screen.getByRole('radio', { name: /partial@example.test/ }));
  expect(screen.getByText(/CANCEL.*487 \(INVITE\)/)).toBeVisible();
  expect(screen.getByText(pcapImport.ko.warning.auth)).toBeVisible();
  expect(screen.getByRole('table')).toHaveTextContent('CANCEL');
  expect(screen.queryByRole('button', { name: pcapImport.ko.create })).toBeNull();
});

it('keeps the draft when the picker is cancelled but drops it for a new capture', async () => {
  await openCapture();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft' } });
  api.select.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...preview, token: 'other', name: 'other.pcap', calls: [preview.calls[2]] });
  fireEvent.click(screen.getByRole('button', { name: pcapImport.en.replace }));
  await waitFor(() => expect(screen.getByRole('button', { name: pcapImport.en.replace })).toBeEnabled());
  expect(screen.getByRole('textbox')).toHaveValue('Draft');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: pcapImport.en.replace }));
  await screen.findByText('other.pcap');
  expect(screen.getByRole('textbox')).not.toHaveValue('Draft');
  fireEvent.click(screen.getByRole('button', { name: 'Create scenario' }));
  await waitFor(() => expect(api.create).toHaveBeenCalledWith('other', 0, expect.any(String), true));
});

it('shows interleaving and isolates the selected blocked leg even when Call-IDs match', async () => {
  await openCapture();
  fireEvent.click(screen.getByRole('radio', { name: /partial@example.test/ }));
  fireEvent.click(screen.getByRole('button', { name: 'SIP flow' }));
  const table = screen.getByRole('table', { name: 'Captured SIP messages' });
  expect(table).toHaveTextContent(/INVITE.*REGISTER.*INVITE.*CANCEL/);
  expect(table).toHaveTextContent(/\.002001.*\.002300.*\.002420.*\.002500/);
  fireEvent.click(within(table).getByRole('button', { name: 'REGISTER' }));
  expect(screen.getByRole('region', { name: pcapImport.en.raw })).toHaveTextContent('CSeq: 9 REGISTER');
  fireEvent.click(within(table).getAllByRole('button', { name: /partial@example.test/ })[0]);
  const ladder = screen.getByTestId('timeline-detail');
  expect(ladder).toHaveTextContent('192.0.2.31:5060 → 192.0.2.32:5060');
  expect(ladder).not.toHaveTextContent('192.0.2.33');
  expect(ladder).toHaveTextContent(/INVITE.*CANCEL/);
  fireEvent.click(within(ladder).getByRole('button', { name: 'INVITE raw SIP message' }));
  await waitFor(() => expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent(/INVITE \[redacted\].*m=audio 4010 RTP\/AVP 0/));
  expect(screen.queryByRole('button', { name: 'Create scenario' })).toBeNull();
});

it('isolates the message leg from the masked preview without changing the scenario draft', async () => {
  await openCapture();
  fireEvent.change(screen.getByRole('textbox', { name: 'Scenario name' }), { target: { value: 'Connected draft' } });
  fireEvent.click(screen.getByRole('button', { name: pcapImport.en.flow }));
  const packet = screen.getAllByRole('button', { name: 'INVITE' })[0];
  fireEvent.click(packet);
  fireEvent.click(screen.getByRole('button', { name: pcapImport.en.close }));
  expect(packet).toHaveFocus();
  fireEvent.click(packet);
  const detail = screen.getByRole('region', { name: pcapImport.en.raw });
  fireEvent.click(within(detail).getByRole('button', { name: pcapImport.en.callFlow }));
  const ladder = screen.getByTestId('timeline-detail');
  expect(ladder).toHaveTextContent('192.0.2.31:5060 → 192.0.2.32:5060');
  expect(ladder).not.toHaveTextContent('192.0.2.33');
  fireEvent.click(screen.getByRole('button', { name: pcapImport.en.scenarios }));
  expect(screen.getByRole('radio', { name: /connected@example.test/ })).toBeChecked();
  expect(screen.getByRole('textbox', { name: 'Scenario name' })).toHaveValue('Connected draft');
});

it('opens saved registrations without a call and releases the selection on navigation', async () => {
  api.status.mockResolvedValue({ active: false, name: 'new.pcap', packets: 1, bytes: 512, dropped: 0 });
  api.saved.mockResolvedValue({ ...preview, token: 'registration', name: 'saved.pcap', messages: 1, calls: [], flow: [register] });
  const view = render(<PcapImportPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Analyze saved PCAP' }));
  fireEvent.click(await screen.findByRole('button', { name: /reg@test/ }));
  fireEvent.click(screen.getByRole('button', { name: 'REGISTER raw SIP message' }));
  await waitFor(() => expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('CSeq: 9 REGISTER'));
  expect(screen.queryByRole('button', { name: 'Create scenario' })).toBeNull();
  view.unmount();
  await waitFor(() => expect(api.release).toHaveBeenCalledWith('registration'));
});

it('plays only matched RTP and passes sequence gaps to the switchable waveform', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ duration: 5, rx: [1, 0.2], tx: [0.2, 0.8] }));
  api.audio.mockResolvedValue({ url: '/call-audio/selected.wav', startedAt: 1000, rx: 'PCMA', tx: 'PCMU',
    gaps: [{ at: 2100, side: 'rx', seq: 65535, count: 2, durationMs: 40 }] });
  api.select.mockResolvedValueOnce({ ...preview, calls: [
    { ...preview.calls[0], audio: 'encrypted' }, { ...preview.calls[1], audio: 'ready' },
  ] });
  await openCapture();
  expect(screen.getByText(pcapImport.en.audioReason.encrypted)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Load call audio' })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: /partial@example.test/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Load call audio' }));
  expect(await screen.findByRole('button', { name: /RX.*gap.*65535.*40 ms/i })).toBeVisible();
  expect(api.audio).toHaveBeenCalledWith('capture-one', 1);
  fireEvent.click(screen.getByRole('button', { name: 'TX' }));
  expect(document.querySelector('audio')).toHaveAttribute('src', '/call-audio/selected.wav?channel=tx');
  expect(screen.getByRole('link', { name: 'Save TX WAV' })).toHaveAttribute('href', '/call-audio/selected.wav?channel=tx&download=1');
});

it('saves just the requested channel on desktop and closes the temporary preview explicitly', async () => {
  api.desktop = true;
  const save = vi.spyOn(logApi, 'saveRecording').mockResolvedValue(undefined);
  vi.stubGlobal('fetch', async () => Response.json({ duration: 2, rx: [1], tx: [0.25] }));
  api.audio.mockResolvedValue({ url: '/call-audio/clip.wav', startedAt: 2000, rx: 'PCMU', tx: 'PCMU', gaps: [] });
  api.select.mockResolvedValueOnce({ ...preview, calls: [{ ...preview.calls[0], audio: 'ready' }] });
  await openCapture();
  fireEvent.click(screen.getByRole('button', { name: 'Load call audio' }));
  fireEvent.click(await screen.findByRole('button', { name: 'RX' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save RX WAV' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith('/call-audio/clip.wav', 'rx'));
  fireEvent.click(screen.getByRole('button', { name: 'Close capture' }));
  await waitFor(() => expect(api.release).toHaveBeenCalledWith('capture-one'));
  expect(document.querySelector('audio')).toBeNull();
  expect(screen.queryByText(preview.name)).toBeNull();
});

it('localizes native failures without leaking paths and requires a fresh capture after expiry', async () => {
  api.select.mockRejectedValueOnce(new Error('PCAP: too-large /private/secret.pcap'));
  api.create.mockRejectedValueOnce('PCAP: stale');
  render(<PcapImportPage />);
  fireEvent.click(screen.getByRole('button', { name: pcapImport.en.choose }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/128 MiB/);
  expect(screen.queryByText(/secret\.pcap/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: pcapImport.en.choose }));
  fireEvent.click(await screen.findByRole('button', { name: 'Create scenario' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(pcapImport.en.errors.stale);
  expect(screen.queryByRole('button', { name: 'Create scenario' })).toBeNull();
  expect(screen.getByRole('button', { name: pcapImport.en.choose })).toBeEnabled();
  expect(api.navigate).not.toHaveBeenCalled();
});
