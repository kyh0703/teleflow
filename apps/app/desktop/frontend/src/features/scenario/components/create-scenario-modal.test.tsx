import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OverlayProvider } from 'overlay-kit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/provider';
import { getTranslations } from '@/lib/i18n/messages';
import { chooseOption } from '@/test/choose-option';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { showCreateScenarioModal } from './create-scenario-modal';
import { pbxConnectionEn } from '@/features/settings/pbx-connection-messages';

const mocks = vi.hoisted(() => ({
  profiles: [] as PbxInstanceSettings[],
  selectAudio: vi.fn(),
  createScenario: vi.fn(),
}));

vi.mock('@/features/settings/store/app-settings-store', () => ({
  usePbxInstances: () => mocks.profiles,
  useAppLocale: () => 'en',
  useAppSettingsActions: () => ({ setLocale: () => {} }),
}));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding', () => ({
  SelectWAVFile: mocks.selectAudio,
}));
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({}));

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterAll(() => vi.unstubAllGlobals());

afterEach(() => {
  cleanup();
  mocks.selectAudio.mockReset();
  mocks.createScenario.mockReset();
  mocks.profiles = [];
});

const defaultProfile: PbxInstanceSettings = {
  id: 'branch',
  name: 'Branch',
  host: 'sip.example.test',
  port: '8443',
  transport: 'WSS',
  wsPath: '/sip',
  tlsCertFile: '/test.pem',
  tlsKeyFile: '/test.key',
  natSipIp: '192.0.2.15',
  natSipPort: '5090',
  natSymmetricRtp: true,
  registerInterval: '600',
};

async function openCreateModal() {
  const messages = getTranslations('en');
  render(
    <I18nProvider>
      <OverlayProvider>
        <button type="button" onClick={() => {
          void showCreateScenarioModal(messages.scenarioTree.createModal).then(value => {
            mocks.createScenario(value);
          });
        }}>Open</button>
      </OverlayProvider>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Use template' }));
  return dialog;
}

async function chooseTemplate(dialog: ReturnType<typeof within>, kind: string) {
  await chooseOption(dialog.getByRole('combobox', { name: getTranslations('en').scenarioTree.createModal.fields.kind }), kind);
}

describe('PBX call scenario templates', () => {
  it('creates an outbound call from a saved PBX profile with credentials, timing and audio', async () => {
    mocks.profiles = [defaultProfile];
    mocks.selectAudio.mockResolvedValueOnce('/tmp/test.MP3');
    const dialog = await openCreateModal();
    fireEvent.change(dialog.getByLabelText('Scenario name'), { target: { value: 'Branch out' } });
    await chooseTemplate(dialog, 'Call through a saved PBX');
    fireEvent.change(dialog.getByLabelText('My extension (DN)'), { target: { value: '0100' } });
    fireEvent.change(dialog.getByLabelText('Destination'), { target: { value: '200' } });
    fireEvent.change(dialog.getByLabelText('Auth password'), { target: { value: 'test-secret' } });
    fireEvent.click(dialog.getByLabelText('Record call'));
    fireEvent.click(dialog.getByLabelText('Loop audio during the call'));
    fireEvent.click(dialog.getByRole('button', { name: 'Select File' }));
    await waitFor(() => expect(dialog.getByRole('combobox', { name: 'Audio source' })).toHaveTextContent('test.MP3'));
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(mocks.createScenario).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'pbx-outgoing', name: 'Branch out', extension: '0100', targetNumber: '200',
      pbxInstanceId: 'branch', pbxHost: 'sip.example.test', pbxPort: 8443, transport: 'WSS', wsPath: '/sip',
      tlsCertFile: '/test.pem', tlsKeyFile: '/test.key', natSipIp: '192.0.2.15', natSipPort: '5090', natSymmetricRtp: true,
      registrationPolicy: 'single', registerIntervalSeconds: 600, callDurationSeconds: 30,
      measureRtp: true, warnRtp: true, recordAudio: true, audioPath: '/tmp/test.MP3',
      authId: '0100', authPassword: 'test-secret',
    })));
  });

  it('waits for the peer on an incoming call, drops the destination and validates custom seconds', async () => {
    mocks.profiles = [defaultProfile];
    const dialog = await openCreateModal();
    fireEvent.change(dialog.getByLabelText('Scenario name'), { target: { value: 'Branch in' } });
    await chooseTemplate(dialog, 'Receive through a saved PBX');
    expect(dialog.queryByLabelText('Destination')).toBeNull();
    fireEvent.change(dialog.getByLabelText('My extension (DN)'), { target: { value: '001' } });
    const create = dialog.getByRole('button', { name: 'Create' });
    fireEvent.click(dialog.getByLabelText('Until the other party hangs up'));
    expect(create).toBeEnabled();
    fireEvent.click(create);
    await waitFor(() => expect(mocks.createScenario).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'pbx-incoming', name: 'Branch in', extension: '001', waitForPeerHangup: true,
    })));
    expect(mocks.createScenario.mock.calls[0][0]).not.toHaveProperty('targetNumber');
    expect(mocks.createScenario.mock.calls[0][0]).not.toHaveProperty('callDurationSeconds');
    cleanup();
    mocks.createScenario.mockReset();
    const second = await openCreateModal();
    fireEvent.change(second.getByLabelText('Scenario name'), { target: { value: 'Custom' } });
    await chooseTemplate(second, 'Receive through a saved PBX');
    fireEvent.change(second.getByLabelText('My extension (DN)'), { target: { value: '4000' } });
    fireEvent.click(second.getByLabelText('Custom'));
    const seconds = second.getByLabelText('Call duration (seconds)');
    for (const invalid of ['', '0', '1.5', '86401']) {
      fireEvent.change(seconds, { target: { value: invalid } });
      expect(second.getByRole('button', { name: 'Create' })).toBeDisabled();
    }
    fireEvent.change(seconds, { target: { value: '95' } });
    expect(second.getByRole('button', { name: 'Create' })).toBeEnabled();
  });

  it('requires a saved PBX profile before creating a PBX call scenario', async () => {
    const dialog = await openCreateModal();
    fireEvent.change(dialog.getByLabelText('Scenario name'), { target: { value: 'No profile' } });
    await chooseTemplate(dialog, 'Call through a saved PBX');
    expect(dialog.getByText(/No saved PBX profile/)).toBeVisible();
    expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled();
  });
});
