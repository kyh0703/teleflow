import { act, renderHook, waitFor } from '@testing-library/react';
import type { NodeChange } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useScenarioStore } from '@/features/scenario/store/scenario-store';
import { useFlowEditorController } from './use-flow-editor-controller';

const routeState = vi.hoisted(() => ({
  scenarioId: 'scenario-1' as string | null,
}));

const bindingMocks = vi.hoisted(() => ({
  loadScenario: vi.fn(),
  saveScenario: vi.fn(),
}));

const settingsState = vi.hoisted(() => ({
  pbxInstances: [] as Array<{
    id: string;
    name: string;
    host: string;
    port: string;
    transport: 'UDP' | 'TCP';
    registerInterval: string;
  }>,
}));

vi.mock('../../../../../bindings/teleflow/internal/binding/scenariobinding', () => ({
  LoadScenario: bindingMocks.loadScenario,
  SaveScenario: bindingMocks.saveScenario,
}));

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: routeState.scenarioId,
    scenarioName: routeState.scenarioId,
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
    bindingMocks.loadScenario.mockReset();
    bindingMocks.saveScenario.mockReset();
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
});
