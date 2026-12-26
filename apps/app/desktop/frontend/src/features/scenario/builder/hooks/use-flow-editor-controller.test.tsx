import { act, renderHook, waitFor } from '@testing-library/react';
import type { Node, NodeChange } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useScenarioStore } from '@/features/scenario/store/scenario-store';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { useFlowEditorController } from './use-flow-editor-controller';
import { buildBranchEdge } from '../lib/flow-connection';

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

  it('keeps a reattached UAC dial step free of execution settings through save and reopen', async () => {
    settingsState.pbxInstances = [{ id: 'pbx', host: 'switch.test', port: '5060', transport: 'UDP', name: 'PBX', registerInterval: '300' }];
    const { result } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.loadedScenarioId).toBe('scenario-1'));
    const root = { poolRole: 'uac', template: true, label: 'Agents', color: '#123456', codecs: ['PCMA'], editorNote: 'Queue' };
    const dial = { command: 'MakeCall', label: 'Dial', timeout: 4500, sipHeaders: [{ name: 'X-Group', value: 'A' }] };
    act(() => result.current.actions.loadFromJSON(JSON.stringify({
      nodes: [
        { id: 'pool', type: 'phonePool', data: { ...root, localPort: '5080', registerAuth: true, authPassword: 'old' } },
        { id: 'skip', type: 'event', data: { event: 'Timeout', disabled: true, timeout: 1000 } },
        { id: 'dial', type: 'command', data: { ...dial, number: '8000', targetUri: 'sip:8000@old.test' } },
        { id: 'end', type: 'command', data: { command: 'Cancel' } },
      ],
      edges: [{ source: 'skip', target: 'dial' }, { source: 'dial', target: 'end' }],
    })));
    expect(result.current.nodes[0].data).toEqual(root);
    expect(result.current.nodes[2].data.number).toBe('8000');
    act(() => result.current.actions.onConnect({ source: 'pool', target: 'skip', sourceHandle: null, targetHandle: null }));
    expect(result.current.nodes[2].data).toEqual(dial);
    act(() => result.current.actions.updateNodeData('dial', { timeout: 6000, number: '8100' }));
    const connection = result.current.edges.find(edge => edge.source === 'pool')!;
    act(() => result.current.actions.removeEdge(connection.id));
    expect(result.current.nodes[2].data).toEqual({ ...dial, timeout: 6000 });
    act(() => result.current.actions.undo());
    await act(() => result.current.actions.saveNow({ force: true }));
    const saved = bindingMocks.saveScenario.mock.calls.at(-1)?.[1];
    expect(JSON.parse(saved).nodes[0].data).toEqual(root);
    expect(JSON.parse(saved).nodes[2].data).toEqual({ ...dial, timeout: 6000 });
    act(() => result.current.actions.loadFromJSON(saved));
    expect(result.current.nodes[2].data).toEqual({ ...dial, timeout: 6000 });
  });

  it('keeps handset edits, the fixed listener and the linked dial target together across saves', async () => {
    settingsState.pbxInstances = [{ id: 'pbx', host: 'external.test', port: '5060', transport: 'UDP', name: 'PBX', registerInterval: '300' }];
    const { result } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.loadedScenarioId).toBe('scenario-1'));
    const phone = {
      register: false, dn: '100', wsPeerDn: '200', wsWebRTC: true, pbxTransport: 'WS', wsPath: '/sip',
      useCustomLocalEndpoint: true, localIp: '127.0.0.1', localPort: '8080',
    };
    act(() => result.current.actions.loadFromJSON(JSON.stringify({
      nodes: [{ id: 'p', type: 'phone', data: phone }, { id: 'd', type: 'command', data: { command: 'MakeCall', number: '200' } }],
      edges: [{ id: 'pd', source: 'p', target: 'd' }],
    })));
    act(() => result.current.actions.updateNodeData('p', { wsPeerDn: '', localPort: '' }));
    act(() => result.current.actions.loadFromJSON(result.current.actions.toFlowJSON()));
    expect(result.current.nodes[0].data).toEqual({ ...phone, wsPeerDn: '', localPort: '' });
    act(() => result.current.actions.updateNodeData('p', { wsPeerDn: '301', localPort: '8081' }));
    await act(() => result.current.actions.saveNow({ force: true }));
    const saved = bindingMocks.saveScenario.mock.calls.at(-1)?.[1];
    act(() => result.current.actions.loadFromJSON(saved));
    expect(result.current.nodes[0].data).toEqual({ ...phone, wsPeerDn: '301', localPort: '8081' });
    expect(result.current.nodes[1].data.number).toBe('301');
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

  it('undoes a linked insertion in one step even after measuring the new card', async () => {
    const { result } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.nodes[0]?.id).toBe('node-1'));
    const before = result.current.actions.toFlowJSON();
    const next = {
      id: 'end', type: 'command', selected: true, position: { x: 300, y: 0 },
      data: { label: 'Release', command: 'Release' },
    };
    const branch = buildBranchEdge({ source: 'node-1', target: 'end' });
    act(() => result.current.actions.addElements([next], [branch]));
    act(() => result.current.actions.onNodesChange([
      { type: 'dimensions', id: 'end', dimensions: { width: 240, height: 50 } },
      { type: 'position', id: 'end', position: { x: 360, y: 30 } },
    ]));
    expect(result.current.selectedNodeId).toBe('end');
    expect(result.current.edges).toEqual([branch]);
    act(() => result.current.actions.undo());
    expect(result.current.actions.toFlowJSON()).toBe(before);
    expect(result.current.canUndo).toBe(false);

    act(() => result.current.actions.addNode(next));
    act(() => result.current.actions.onConnect({ source: 'node-1', target: 'end', sourceHandle: 'source', targetHandle: 'target' }));
    expect(result.current.edges).toEqual([branch]);
  });

  it('restores a lane move and its links as a single undo step',async()=>{
    const {result}=renderHook(()=>useFlowEditorController());
    await waitFor(()=>expect(result.current.nodes[0]?.id).toBe('node-1'));
    const before=result.current.actions.toFlowJSON();
    const moved=result.current.nodes.map(node=>({...node,position:{x:420,y:190}}));
    act(()=>result.current.actions.commitGraph(moved,result.current.edges));
    expect(result.current.nodes[0].position.x).toBe(420);
    act(()=>result.current.actions.undo());
    expect(result.current.actions.toFlowJSON()).toBe(before);
  });

  it('switches authentication for every registering phone in one step and saves it with the scenario', async () => {
    bindingMocks.loadScenario.mockResolvedValue({ flow_data: JSON.stringify({
      nodes: [
        { id: 'caller', type: 'phone', position: { x: 0, y: 0 }, data: { dn: '0200', register: true } },
        { id: 'pool', type: 'phonePool', position: { x: 400, y: 0 }, data: { startDn: '1000', endDn: '1009', register: true } },
        { id: 'trunk', type: 'trunk', position: { x: 800, y: 0 }, data: { ani: '0100888', register: false } },
      ],
      edges: [],
    }) });
    const { result } = renderHook(() => useFlowEditorController());
    await waitFor(() => expect(result.current.nodes).toHaveLength(3));
    const auth = () => result.current.nodes.map(({ data }) => data.registerAuth);

    act(() => result.current.actions.setRegisterAuth(false));
    expect(useScenarioStore.getState().dirtyByScenarioId['scenario-1']).toBeFalsy();
    expect(result.current.canUndo).toBe(false);

    act(() => result.current.actions.setRegisterAuth(true));
    expect(auth()).toEqual([true, true, undefined]);
    expect(useScenarioStore.getState().dirtyByScenarioId['scenario-1']).toBe(true);
    const saved = JSON.parse(result.current.actions.toFlowJSON());
    expect(saved.nodes.map((node: Node) => node.data.registerAuth)).toEqual([true, true, undefined]);

    act(() => result.current.actions.undo());
    expect(auth()).toEqual([undefined, undefined, undefined]);
    expect(result.current.canUndo).toBe(false);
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
        pbxPort: '5080', pbxTransport: 'TCP',
      });
      expect(data).not.toHaveProperty('srtp');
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
