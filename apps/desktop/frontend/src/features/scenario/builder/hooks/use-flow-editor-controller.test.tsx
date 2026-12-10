import { act, renderHook, waitFor } from '@testing-library/react';
import type { Node, NodeChange } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useScenarioStore } from '@/features/scenario/store/scenario-store';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { useFlowEditorController } from './use-flow-editor-controller';

const routeState = vi.hoisted(() => ({
  scenarioId: 'scenario-1' as string | null,
  scenarioName: 'Scenario 1' as string | null,
}));

const bindingMocks = vi.hoisted(() => ({
  loadScenario: vi.fn(),
  saveScenario: vi.fn(),
}));

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

const settingsState = vi.hoisted(() => ({
  pbxInstances: [] as PbxInstanceSettings[],
}));

vi.mock('../../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({
  LoadScenario: bindingMocks.loadScenario,
  SaveScenario: bindingMocks.saveScenario,
}));

vi.mock('sonner', () => ({
  toast: toastMocks,
}));

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: routeState.scenarioId,
    scenarioName: routeState.scenarioName,
    isFlowRoot: routeState.scenarioId === null,
    isFlowScenarioRoute: routeState.scenarioId !== null,
  }),
}));

vi.mock('@/features/settings/store/app-settings-store', () => ({
  usePbxInstances: () => settingsState.pbxInstances,
}));

describe('useFlowEditorController dirty tracking', () => {
  beforeEach(() => {
    routeState.scenarioId = 'scenario-1';
    routeState.scenarioName = 'Scenario 1';
    bindingMocks.loadScenario.mockReset();
    bindingMocks.saveScenario.mockReset();
    toastMocks.error.mockReset();
    toastMocks.success.mockReset();
    bindingMocks.loadScenario.mockResolvedValue({
      flow_data: JSON.stringify({
        nodes: [
          {
            id: 'node-1',
            type: 'command',
            position: { x: 0, y: 0 },
            data: { label: 'Answer', command: 'Answer' },
          },
        ],
        edges: [],
      }),
    });
    settingsState.pbxInstances = [];

    useScenarioStore.setState((state) => ({
      dirtyByScenarioId: {},
      saveStatusByScenarioId: {},
      actions: state.actions,
    }));
  });

  it('keeps a loaded scenario saved when React Flow reports measured node dimensions', async () => {
    const { result } = renderHook(() => useFlowEditorController());

    await waitFor(() => {
      expect(useScenarioStore.getState().saveStatusByScenarioId['scenario-1']).toBe('saved');
    });

    act(() => {
      result.current.actions.onNodesChange([
        {
          id: 'node-1',
          type: 'dimensions',
          dimensions: { width: 140, height: 80 },
        } satisfies NodeChange,
      ]);
    });

    expect(useScenarioStore.getState().dirtyByScenarioId['scenario-1']).toBe(false);
    expect(useScenarioStore.getState().saveStatusByScenarioId['scenario-1']).toBe('saved');
  });

  it('marks the scenario modified for persistent node changes', async () => {
    const { result } = renderHook(() => useFlowEditorController());

    await waitFor(() => {
      expect(useScenarioStore.getState().saveStatusByScenarioId['scenario-1']).toBe('saved');
    });

    act(() => {
      result.current.actions.onNodesChange([
        {
          id: 'node-1',
          type: 'remove',
        } satisfies NodeChange,
      ]);
    });

    expect(useScenarioStore.getState().dirtyByScenarioId['scenario-1']).toBe(true);
    expect(useScenarioStore.getState().saveStatusByScenarioId['scenario-1']).toBe('modified');
  });

  it('does not reload the same scenario when only the route scenario name changes', async () => {
    const { result, rerender } = renderHook(() => useFlowEditorController());

    await waitFor(() => {
      expect(useScenarioStore.getState().saveStatusByScenarioId['scenario-1']).toBe('saved');
    });

    act(() => {
      result.current.actions.updateNodeData('node-1', { label: 'Locally edited' });
    });

    expect(useScenarioStore.getState().dirtyByScenarioId['scenario-1']).toBe(true);

    routeState.scenarioName = 'Renamed scenario';
    rerender();

    expect(bindingMocks.loadScenario).toHaveBeenCalledTimes(1);
    expect(useScenarioStore.getState().dirtyByScenarioId['scenario-1']).toBe(true);
    expect(result.current.nodes[0].data.label).toBe('Locally edited');
  });

  it('snapshots the only configured PBX into a Start node with no explicit selection', async () => {
    settingsState.pbxInstances = [
      {
        id: 'pbx-1',
        name: 'Local PBX',
        host: '127.0.0.1',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      },
    ];
    bindingMocks.loadScenario.mockResolvedValue({
      flow_data: JSON.stringify({ nodes: [], edges: [] }),
    });

    const { result } = renderHook(() => useFlowEditorController());

    await waitFor(() => {
      expect(useScenarioStore.getState().saveStatusByScenarioId['scenario-1']).toBe('saved');
    });

    act(() => {
      result.current.actions.loadFromJSON(
        JSON.stringify({
          nodes: [
            {
              id: 'start-1',
              type: 'sipInstance',
              position: { x: 0, y: 0 },
              data: {
                label: '1000',
                dn: '1000',
                register: true,
              },
            },
          ],
          edges: [],
        })
      );
    });

    const payload = JSON.parse(result.current.actions.toFlowJSON());

    expect(payload.nodes[0].data).toMatchObject({
      pbxInstanceId: 'pbx-1',
      serverId: 'pbx-1',
      pbxHost: '127.0.0.1',
      pbxPort: '5060',
      pbxTransport: 'UDP',
      registerIntervalSeconds: 300,
    });
  });

  it('saves current linked TLS and NAT settings for every start node in an imported scenario', async () => {
    settingsState.pbxInstances = [{
      id: 'pbx-1',
      name: 'Secure PBX',
      host: 'sip.example.test',
      port: '',
      transport: 'TLS',
      registerInterval: '600',
      tlsServerName: 'pbx.example.test',
      tlsCaFile: '/certs/trust.pem',
      tlsCertFile: '/certs/teleflow.pem',
      tlsKeyFile: '/certs/teleflow.key',
      srtp: true,
      natBindIp: ' 127.0.0.1 ',
      natSipIp: ' 2001:0DB8:0000::12 ',
      natSipPort: ' 05080 ',
      natMediaIp: ' 198.51.100.25 ',
      natSymmetricRtp: true,
    }];
    const { result, rerender } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.nodes[0]?.id).toBe('node-1'));

    const startTypes = ['phone', 'trunk', 'phonePool', 'trunkPool', 'sipInstance', 'startPool'];
    act(() => result.current.actions.loadFromJSON(JSON.stringify({
      nodes: startTypes.map((type, index) => ({
        id: type,
        type,
        position: { x: 0, y: 0 },
        data: {
          label: type,
          ...(index % 2 === 0 ? { pbxInstanceId: 'pbx-1' } : { serverId: 'pbx-1' }),
          pbxHost: 'old-pbx.example.test',
          pbxPort: '5060',
          pbxTransport: 'UDP',
          useCustomLocalEndpoint: true,
          localIp: '127.0.0.2',
          localPort: '8120',
        },
      })),
      edges: [],
    })));
    await act(() => result.current.actions.saveNow({ force: true }));

    const saved = JSON.parse(bindingMocks.saveScenario.mock.calls[0][1]);
    for (const id of startTypes) {
      expect(saved.nodes.find((node: { id: string }) => node.id === id)?.data).toMatchObject({
        pbxHost: 'sip.example.test',
        pbxPort: '5061',
        pbxTransport: 'TLS',
        registerIntervalSeconds: 600,
        tlsServerName: 'pbx.example.test',
        tlsCaFile: '/certs/trust.pem',
        tlsCertFile: '/certs/teleflow.pem',
        tlsKeyFile: '/certs/teleflow.key',
        srtp: true,
        localIp: '127.0.0.2',
        localPort: '8120',
        natBindIp: '127.0.0.1',
        natSipIp: '2001:db8::12',
        natSipPort: '5080',
        natMediaIp: '198.51.100.25',
        natSymmetricRtp: true,
      });
    }

    settingsState.pbxInstances = [...settingsState.pbxInstances, {
      id: 'direct', name: 'Direct PBX', host: 'direct.example.test', port: '5080', transport: 'TCP', registerInterval: '600',
    }];
    rerender();
    act(() => result.current.actions.loadFromJSON(JSON.stringify({
      ...saved,
      nodes: saved.nodes.map((node: Node) => ({ ...node, data: { ...node.data, pbxInstanceId: 'direct' } })),
    })));
    await act(() => result.current.actions.saveNow({ force: true }));

    const updated = JSON.parse(bindingMocks.saveScenario.mock.calls[1][1]);
    for (const id of startTypes) {
      const data = updated.nodes.find((node: { id: string }) => node.id === id)?.data;
      expect(data).toMatchObject({
        pbxInstanceId: 'direct', serverId: 'direct', pbxHost: 'direct.example.test',
        pbxPort: '5080', pbxTransport: 'TCP', srtp: false,
      });
      expect(data).not.toHaveProperty('tlsServerName');
      expect(data).not.toHaveProperty('tlsCaFile');
      expect(data).not.toHaveProperty('tlsCertFile');
      expect(data).not.toHaveProperty('tlsKeyFile');
      expect(data).not.toHaveProperty('natBindIp');
      expect(data).not.toHaveProperty('natSipIp');
      expect(data).not.toHaveProperty('natSipPort');
      expect(data).not.toHaveProperty('natMediaIp');
      expect(data).not.toHaveProperty('natSymmetricRtp');
    }
  });

  it('retains an imported TLS listener without a PBX address instead of selecting a UDP profile', async () => {
    settingsState.pbxInstances = [{
      id: 'default', name: 'PBX', host: '127.0.0.1', port: '5060', transport: 'UDP', registerInterval: '300',
    }];
    bindingMocks.loadScenario.mockResolvedValue({
      flow_data: JSON.stringify({
        nodes: [{
          id: 'listener',
          type: 'trunk',
          position: { x: 0, y: 0 },
          data: {
            label: 'Listener', register: false, pbxTransport: 'TLS',
            tlsCertFile: '/certs/listener.pem', tlsKeyFile: '/certs/listener.key', srtp: true,
          },
        }],
        edges: [],
      }),
    });
    const { result } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.nodes[0]?.id).toBe('listener'));

    const { data } = JSON.parse(result.current.actions.toFlowJSON()).nodes[0];
    expect(data).toMatchObject({
      pbxTransport: 'TLS', tlsCertFile: '/certs/listener.pem', tlsKeyFile: '/certs/listener.key', srtp: true,
    });
    expect(data).not.toHaveProperty('pbxInstanceId');
  });

  it('keeps a standalone listener’s saved NAT bind address instead of selecting the default PBX', async () => {
    settingsState.pbxInstances = [{
      id: 'default', name: 'PBX', host: '127.0.0.1', port: '5060', transport: 'UDP', registerInterval: '300',
    }];
    bindingMocks.loadScenario.mockResolvedValue({
      flow_data: JSON.stringify({
        nodes: [{
          id: 'listener',
          type: 'trunk',
          position: { x: 0, y: 0 },
          data: { label: 'Listener', register: false, natBindIp: ' 127.0.0.2 ' },
        }],
        edges: [],
      }),
    });
    const { result } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.nodes[0]?.id).toBe('listener'));

    const { data } = JSON.parse(result.current.actions.toFlowJSON()).nodes[0];
    expect(data.natBindIp).toBe('127.0.0.2');
    expect(data).not.toHaveProperty('pbxInstanceId');
    expect(data).not.toHaveProperty('pbxHost');
  });

  it('rejects imported TLS key contents in a file path instead of serializing it', async () => {
    bindingMocks.loadScenario.mockResolvedValue({
      flow_data: JSON.stringify({
        nodes: [{
          id: 'listener',
          type: 'trunk',
          position: { x: 0, y: 0 },
          data: {
            label: 'Listener', register: false, pbxTransport: 'TLS',
            tlsCertFile: '/certs/listener.pem',
            tlsKeyFile: '-----BEGIN PRIVATE KEY-----',
          },
        }],
        edges: [],
      }),
    });
    const { result } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.nodes[0]?.id).toBe('listener'));

    expect(result.current.actions.toFlowJSON).toThrow(/PEM file paths/);
  });

  it('preserves an explicitly configured loopback endpoint when another PBX profile exists', async () => {
    settingsState.pbxInstances = [{
      id: 'other', name: 'Existing PBX', host: '192.0.2.25', port: '5070', transport: 'TCP', registerInterval: '300',
    }];
    bindingMocks.loadScenario.mockResolvedValue({
      flow_data: JSON.stringify({
        nodes: [{ id: 'trunk', type: 'trunk', position: { x: 0, y: 0 }, data: {
          label: 'Loopback', register: false, pbxHost: '127.0.0.1', pbxPort: '18090', pbxTransport: 'UDP',
        } }],
        edges: [],
      }),
    });
    const { result } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.nodes).toHaveLength(1));
    const { data } = JSON.parse(result.current.actions.toFlowJSON()).nodes[0];
    expect(data).toMatchObject({ pbxHost: '127.0.0.1', pbxPort: '18090', pbxTransport: 'UDP' });
    expect(data.pbxInstanceId).toBeUndefined();
  });

  it('shows a cause-specific toast and copy diagnostics action when scenario load fails', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    bindingMocks.loadScenario.mockRejectedValue(new Error('sqlite database is locked'));

    renderHook(() => useFlowEditorController());

    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalled();
    });

    const [title, options] = toastMocks.error.mock.calls[0];
    expect(title).toBe('Scenario storage could not be read');
    expect(options.description).toContain('local scenario database');
    expect(options.action.label).toBe('Copy diagnostics');

    options.action.onClick();

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining('cause: storage-failure')
      );
    });
    expect(toastMocks.success).toHaveBeenCalledWith('Scenario diagnostics copied');
  });

  it('explains missing scenarios when the binding returns no scenario', async () => {
    bindingMocks.loadScenario.mockResolvedValue(null);

    renderHook(() => useFlowEditorController());

    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalled();
    });

    const [title, options] = toastMocks.error.mock.calls[0];
    expect(title).toBe('Scenario not found');
    expect(options.description).toContain('deleted');
  });
});
