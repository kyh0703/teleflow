import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import type { PbxInstanceSettings } from '../store/app-settings-store';
import { SettingsPanel } from './settings-panel';

const mocks = vi.hoisted(() => ({
  pbxInstances: [{
    id: 'pbx-1', name: 'SIP 1', host: '127.0.0.1', port: '5060', transport: 'UDP', registerInterval: '300',
  }] as PbxInstanceSettings[],
}));

vi.mock('../store/app-settings-store', () => ({
  usePbxInstances: () => mocks.pbxInstances,
}));
vi.mock('../store/pbx-catalog', () => ({
  usePbxCatalog: () => ({
    phase: 'ready',
    addPbxInstance: vi.fn(),
    updatePbxInstance: vi.fn(),
    removePbxInstance: vi.fn(),
  }),
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'en', messages: getTranslations('en') }),
}));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  DeviceRegistrations: async () => ({}),
}));
vi.mock('@/components/modal/confirm-modal', () => ({ showConfirmModal: vi.fn() }));
vi.mock('./pbx-settings-modal', () => ({ showPbxSettingsModal: vi.fn() }));

describe('PBX settings hints', () => {
  it('removes the OPTIONS scope and scenario hint lines from the profile list', () => {
    render(<SettingsPanel />);
    const card = screen.getByRole('listitem', { name: 'SIP 1' });
    expect(card).toBeVisible();
    expect(screen.queryByText(getTranslations('en').pbxConnection.scope)).toBeNull();
    expect(screen.queryByText(/Create a call scenario from the scenario list/)).toBeNull();
    expect(screen.queryByText(/Checks only the SIP OPTIONS response/)).toBeNull();
    expect(screen.getByRole('list', { name: 'PBX Settings' })).not.toHaveAttribute('aria-describedby');
  });
});
