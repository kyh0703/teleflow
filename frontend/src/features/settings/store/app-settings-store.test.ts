import { beforeEach, describe, expect, it, vi } from 'vitest';

const bindingMocks = vi.hoisted(() => ({
  CreatePBXInstance: vi.fn(),
  DeletePBXInstance: vi.fn(),
  ListPBXInstances: vi.fn(),
  UpdatePBXInstance: vi.fn(),
}));

vi.mock('../../../../bindings/teleflow/internal/binding/settingsbinding', () => bindingMocks);

function installMemoryLocalStorage() {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    clear: vi.fn(() => values.clear()),
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    key: vi.fn((index: number) => Array.from(values.keys())[index] ?? null),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
  });
}

describe('app settings PBX persistence', () => {
  beforeEach(() => {
    vi.resetModules();
    installMemoryLocalStorage();
    localStorage.clear();
    bindingMocks.CreatePBXInstance.mockReset();
    bindingMocks.DeletePBXInstance.mockReset();
    bindingMocks.DeletePBXInstance.mockResolvedValue(undefined);
    bindingMocks.ListPBXInstances.mockReset();
    bindingMocks.UpdatePBXInstance.mockReset();
  });

  it('imports legacy flat PBX settings into backend SQLite on first load', async () => {
    localStorage.setItem(
      'teleflow-app-settings',
      JSON.stringify({
        state: {
          locale: 'ko',
          name: 'Legacy PBX',
          pbxHost: '10.0.0.10',
          pbxPort: '5070',
          transport: 'TCP',
          registerInterval: '180',
        },
        version: 0,
      })
    );
    bindingMocks.ListPBXInstances.mockResolvedValue([]);
    bindingMocks.CreatePBXInstance.mockResolvedValue({
      id: 'generated-pbx',
      name: 'SIP 1',
      host: '',
      port: '5060',
      transport: 'UDP',
      registerInterval: '300',
    });
    bindingMocks.UpdatePBXInstance.mockImplementation(async (input) => input);

    const { useAppSettingsStore } = await import('./app-settings-store');

    await useAppSettingsStore.getState().actions.loadPbxInstances();

    expect(bindingMocks.CreatePBXInstance).toHaveBeenCalledTimes(1);
    expect(bindingMocks.UpdatePBXInstance).toHaveBeenCalledWith({
      id: 'generated-pbx',
      name: 'Legacy PBX',
      host: '10.0.0.10',
      port: '5070',
      transport: 'TCP',
      registerInterval: '180',
    });
    expect(useAppSettingsStore.getState().pbxInstances).toEqual([
      {
        id: 'generated-pbx',
        name: 'Legacy PBX',
        host: '10.0.0.10',
        port: '5070',
        transport: 'TCP',
        registerInterval: '180',
      },
    ]);
    expect(useAppSettingsStore.getState().pbxInstancesLoaded).toBe(true);
    expect(localStorage.getItem('teleflow-app-settings:legacy-pbx-import')).toBeNull();
  });

  it('keeps the legacy PBX import pending when the first backend import fails', async () => {
    localStorage.setItem(
      'teleflow-app-settings',
      JSON.stringify({
        state: {
          name: 'Legacy PBX',
          pbxHost: '10.0.0.10',
          pbxPort: '5070',
          transport: 'TCP',
          registerInterval: '180',
        },
        version: 0,
      })
    );
    bindingMocks.ListPBXInstances.mockResolvedValue([]);
    bindingMocks.CreatePBXInstance
      .mockResolvedValueOnce({
        id: 'failed-pbx',
        name: 'SIP 1',
        host: '',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      })
      .mockResolvedValueOnce({
        id: 'generated-pbx',
        name: 'SIP 1',
        host: '',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      });
    bindingMocks.UpdatePBXInstance
      .mockRejectedValueOnce(new Error('temporary backend failure'))
      .mockImplementationOnce(async (input) => input);

    const { useAppSettingsStore } = await import('./app-settings-store');

    await expect(useAppSettingsStore.getState().actions.loadPbxInstances()).rejects.toThrow(
      'temporary backend failure'
    );
    expect(bindingMocks.DeletePBXInstance).toHaveBeenCalledWith('failed-pbx');
    expect(localStorage.getItem('teleflow-app-settings:legacy-pbx-import')).not.toBeNull();

    await useAppSettingsStore.getState().actions.loadPbxInstances();

    expect(bindingMocks.CreatePBXInstance).toHaveBeenCalledTimes(2);
    expect(useAppSettingsStore.getState().pbxInstances[0]).toMatchObject({
      id: 'generated-pbx',
      name: 'Legacy PBX',
      host: '10.0.0.10',
      port: '5070',
      transport: 'TCP',
      registerInterval: '180',
    });
    expect(localStorage.getItem('teleflow-app-settings:legacy-pbx-import')).toBeNull();
  });

  it('keeps importing legacy PBX settings when failed cleanup leaves an orphan backend row', async () => {
    localStorage.setItem(
      'teleflow-app-settings',
      JSON.stringify({
        state: {
          name: 'Legacy PBX',
          pbxHost: '10.0.0.10',
          pbxPort: '5070',
          transport: 'TCP',
          registerInterval: '180',
        },
        version: 0,
      })
    );
    bindingMocks.ListPBXInstances
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'failed-pbx',
          name: 'SIP 1',
          host: '',
          port: '5060',
          transport: 'UDP',
          registerInterval: '300',
        },
      ]);
    bindingMocks.CreatePBXInstance
      .mockResolvedValueOnce({
        id: 'failed-pbx',
        name: 'SIP 1',
        host: '',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      })
      .mockResolvedValueOnce({
        id: 'generated-pbx',
        name: 'SIP 2',
        host: '',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      });
    bindingMocks.UpdatePBXInstance
      .mockRejectedValueOnce(new Error('temporary backend failure'))
      .mockImplementationOnce(async (input) => input);
    bindingMocks.DeletePBXInstance.mockRejectedValueOnce(new Error('cleanup failed'));

    const { useAppSettingsStore } = await import('./app-settings-store');

    await expect(useAppSettingsStore.getState().actions.loadPbxInstances()).rejects.toThrow(
      'temporary backend failure'
    );
    expect(localStorage.getItem('teleflow-app-settings:legacy-pbx-import')).not.toBeNull();

    await useAppSettingsStore.getState().actions.loadPbxInstances();

    expect(useAppSettingsStore.getState().pbxInstances).toEqual([
      {
        id: 'failed-pbx',
        name: 'SIP 1',
        host: '',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      },
      {
        id: 'generated-pbx',
        name: 'Legacy PBX',
        host: '10.0.0.10',
        port: '5070',
        transport: 'TCP',
        registerInterval: '180',
      },
    ]);
    expect(localStorage.getItem('teleflow-app-settings:legacy-pbx-import')).toBeNull();
  });

  it('records a PBX settings load error without marking settings as loaded', async () => {
    localStorage.setItem(
      'teleflow-app-settings',
      JSON.stringify({
        state: {
          name: 'Legacy PBX',
          pbxHost: '10.0.0.10',
          pbxPort: '5070',
          transport: 'TCP',
          registerInterval: '180',
        },
        version: 0,
      })
    );
    bindingMocks.ListPBXInstances.mockRejectedValue(new Error('database locked'));

    const { useAppSettingsStore } = await import('./app-settings-store');

    await expect(useAppSettingsStore.getState().actions.loadPbxInstances()).rejects.toThrow(
      'database locked'
    );

    expect(useAppSettingsStore.getState().pbxInstancesLoaded).toBe(false);
    expect(useAppSettingsStore.getState().pbxInstancesLoadError).toBe('database locked');
    expect(useAppSettingsStore.getState().pbxInstances).toEqual([]);
  });

  it('serializes backend writes while keeping PBX edits local immediately', async () => {
    bindingMocks.ListPBXInstances.mockResolvedValue([
      {
        id: 'pbx-1',
        name: 'SIP 1',
        host: '',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      },
    ]);

    const writes: Array<{
      input: {
        id: string;
        name: string;
        host: string;
        port: string;
        transport: string;
        registerInterval: string;
      };
      resolve: (value: unknown) => void;
    }> = [];
    bindingMocks.UpdatePBXInstance.mockImplementation(
      (input) =>
        new Promise((resolve) => {
          writes.push({ input, resolve });
        })
    );

    const { useAppSettingsStore } = await import('./app-settings-store');
    await useAppSettingsStore.getState().actions.loadPbxInstances();

    const first = useAppSettingsStore.getState().actions.updatePbxInstance('pbx-1', {
      host: '10.0.0.1',
    });
    const second = useAppSettingsStore.getState().actions.updatePbxInstance('pbx-1', {
      host: '10.0.0.12',
    });

    expect(useAppSettingsStore.getState().pbxInstances[0].host).toBe('10.0.0.12');
    await vi.waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    expect(writes[0].input.host).toBe('10.0.0.12');

    writes[0].resolve(writes[0].input);
    await first;
    await vi.waitFor(() => {
      expect(writes).toHaveLength(2);
    });
    expect(writes[1].input.host).toBe('10.0.0.12');

    writes[1].resolve(writes[1].input);
    await second;
    expect(useAppSettingsStore.getState().pbxInstances[0].host).toBe('10.0.0.12');
  });

  it('reloads backend PBX settings when an optimistic edit fails to persist', async () => {
    bindingMocks.ListPBXInstances
      .mockResolvedValueOnce([
        {
          id: 'pbx-1',
          name: 'SIP 1',
          host: '10.0.0.1',
          port: '5060',
          transport: 'UDP',
          registerInterval: '300',
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'pbx-1',
          name: 'SIP 1',
          host: '10.0.0.1',
          port: '5060',
          transport: 'UDP',
          registerInterval: '300',
        },
      ]);
    bindingMocks.UpdatePBXInstance.mockRejectedValue(new Error('write failed'));

    const { useAppSettingsStore } = await import('./app-settings-store');
    await useAppSettingsStore.getState().actions.loadPbxInstances();

    await expect(
      useAppSettingsStore.getState().actions.updatePbxInstance('pbx-1', {
        host: '10.0.0.99',
      })
    ).rejects.toThrow('write failed');

    expect(useAppSettingsStore.getState().pbxInstances[0].host).toBe('10.0.0.1');
    expect(useAppSettingsStore.getState().pbxInstancesLoadError).toBeNull();
  });
});
