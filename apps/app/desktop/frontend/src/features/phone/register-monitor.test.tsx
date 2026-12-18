import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { useAppSettingsStore, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { ActionLog } from '@/features/execution/types/execution';
import { RegisterMonitor, useRegistrationHealth } from './register-monitor';

vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
  });
});
afterAll(() => vi.unstubAllGlobals());

const { checkCertificate } = vi.hoisted(() => ({ checkCertificate: vi.fn() }));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  CheckPbxCertificate: checkCertificate,
}));

function registration(profileId = 'pbx', expires = 2): ActionLog[] {
  return [
    {
      id: 'request',
      timestamp: 1000,
      nodeId: '',
      instanceId: 'phone',
      instanceLabel: 'Desk phone',
      message: '',
      level: 'info',
      source: 'sip',
      sipMessage: {
        direction: 'sent',
        messageType: 'request',
        method: 'REGISTER',
        from: '100',
        to: '100',
        callId: 'reg',
        cseq: 1,
        branch: 'b',
        pbxId: profileId,
        transport: 'WSS',
        registrationContacts: [{ uri: 'sip:100@phone.invalid' }],
      },
    },
    {
      id: 'response',
      timestamp: 1100,
      nodeId: '',
      instanceId: 'phone',
      instanceLabel: 'Desk phone',
      message: '',
      level: 'info',
      source: 'sip',
      sipMessage: {
        direction: 'received',
        messageType: 'response',
        method: 'REGISTER',
        from: '100',
        to: '100',
        callId: 'reg',
        cseq: 1,
        branch: 'b',
        pbxId: profileId,
        transport: 'WSS',
        responseCode: 200,
        registrationContacts: [{ uri: 'sip:100@phone.invalid', expires }],
      },
    },
  ];
}
function profile(id: string): PbxInstanceSettings {
  return {
    id,
    name: 'Secure PBX',
    host: 'localhost',
    port: '8443',
    transport: 'WSS',
    registerInterval: '60',
    wsPath: '/sip',
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(2000);
  checkCertificate.mockReset();
  useExecutionStore.getState().actions.reset();
  useAppSettingsStore.setState({ locale: 'en', pbxInstances: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useExecutionStore.getState().actions.reset();
  useAppSettingsStore.setState({ pbxInstances: [] });
});

describe('REGISTER monitor', () => {
  it('updates live registration health and the expiry countdown without another SIP message', () => {
    useExecutionStore.setState({ registerMessages: registration() });
    const { result } = renderHook(() => useRegistrationHealth());
    render(<RegisterMonitor />);
    expect(result.current[0]).toMatchObject({
      instanceId: 'phone',
      label: 'Desk phone',
      status: 'registered',
      expiresAt: 3100,
    });
    expect(screen.getByText('DN 100 WSS')).toBeInTheDocument();
    expect(screen.getByText('Registered')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current[0].status).toBe('expired');
    expect(screen.getByText('Registration expired')).toBeInTheDocument();
  });

  it('checks certificates only on request and propagates verified expiry with a warning', async () => {
    const pbx = profile('cert-expiry');
    const expiry = Date.now() + 86400000;
    useAppSettingsStore.setState({ pbxInstances: [pbx] });
    useExecutionStore.setState({ registerMessages: registration(pbx.id, 600) });
    checkCertificate.mockResolvedValue({ status: 'verified', certificateExpiresAt: expiry, checkedAt: 2000 });
    const { result } = renderHook(() => useRegistrationHealth());
    render(<RegisterMonitor />);
    expect(checkCertificate).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check certificate' })));
    expect(checkCertificate).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'localhost', port: 8443, transport: 'WSS' }),
    );
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(result.current[0].certificateExpiresAt).toBe(expiry);
    expect(screen.getByRole('status')).toHaveTextContent('Certificate expires within 30 days');
    act(() => useAppSettingsStore.getState().actions.updatePbxInstance(pbx.id, { host: 'different.invalid' }));
    expect(result.current[0].certificateExpiresAt).toBeUndefined();
    expect(screen.getByText('Certificate not checked')).toBeInTheDocument();
  });

  it('does not let a late result for an old profile overwrite a newer certificate check', async () => {
    const pbx = profile('cert-race');
    useAppSettingsStore.setState({ pbxInstances: [pbx] });
    const { promise, resolve: finishOld } = Promise.withResolvers<{
      status: string;
      certificateExpiresAt: number;
      checkedAt: number;
    }>();
    checkCertificate.mockReturnValueOnce(promise).mockResolvedValueOnce({ status: 'tls', checkedAt: 2000 });
    render(<RegisterMonitor />);
    fireEvent.click(screen.getByRole('button', { name: 'Check certificate' }));
    act(() => useAppSettingsStore.getState().actions.updatePbxInstance(pbx.id, { host: 'new.invalid' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check certificate' })));
    await act(async () => finishOld({ status: 'verified', certificateExpiresAt: 86400000, checkedAt: 2000 }));
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText('Certificate trust, hostname or TLS handshake failed')).toBeInTheDocument();
    expect(screen.queryByText('Verified server certificate')).not.toBeInTheDocument();
  });
});
