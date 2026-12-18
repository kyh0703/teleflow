import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import * as settings from '@/features/settings/store/app-settings-store';
import { FlowEditorProvider, useFlowEditorActions, useFlowEditorNodes, useFlowEditorSelectedNodeId } from '../../store/flow-editor-context';
import { nodeHasPropertiesPanel } from '../../lib/command-number';
import { PropertiesPanel } from '../properties-panel';

const { loadScenario, saveScenario } = vi.hoisted(() => ({ loadScenario: vi.fn(), saveScenario: vi.fn() }));
vi.mock('../../../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({
  LoadScenario: loadScenario,
  SaveScenario: saveScenario,
}));
vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({ scenarioId: 'pool-scenario', scenarioName: 'Pool scenario' }),
}));

function PoolEditor() {
  const [pool] = useFlowEditorNodes();
  const selected = useFlowEditorSelectedNodeId();
  const { setSelectedNode, saveNow } = useFlowEditorActions();
  return <>
    {pool && <button type="button" onClick={() => setSelectedNode(pool.id)}>Edit pool</button>}
    <button type="button" onClick={() => void saveNow()}>Save pool</button>
    {nodeHasPropertiesPanel(pool) && pool.id === selected && <PropertiesPanel node={pool} />}
  </>;
}

it('shows the effective registrar before a new role calls through the only configured PBX', async ({ onTestFinished }) => {
  const profiles = vi.spyOn(settings, 'usePbxInstances').mockReturnValue([{
    id: 'office', name: 'Office PBX', host: 'office.test', port: '5060', transport: 'UDP', registerInterval: '300',
  }]);
  onTestFinished(() => { profiles.mockRestore(); });
  loadScenario.mockResolvedValue({ flow_data: JSON.stringify({
    nodes: [{
      id: 'pool', type: 'phonePool', position: { x: 0, y: 0 },
      data: { poolRole: 'uas', register: true, startDn: '5000', endDn: '5000' },
    }],
    edges: [],
  }) });
  render(<I18nProvider><FlowEditorProvider><PoolEditor /></FlowEditorProvider></I18nProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pool' }));
  expect(screen.getByRole('combobox', { name: 'Registrar' })).toHaveTextContent('Office PBX');
});

it.each(['uas', 'uac'])('edits the registered %s pool without changing the role or detaching its first step', async (poolRole) => {
  const inbound = poolRole === 'uas';
  const position = { x: 0, y: 0 };
  const data = {
    label: 'Phone Pool', register: true, poolRole, startDn: '5000', endDn: '5001',
    ...(!inbound && {
      cps: 3, maxCall: 7, concurrencyCall: 1, dispatch: { mode: 'external', target: '8000', cooldownMs: 3500 },
    }),
  };
  const step = inbound ? { event: 'Incoming' } : { command: 'MakeCall', number: '8000' };
  loadScenario.mockResolvedValue({ flow_data: JSON.stringify({
    nodes: [
      { id: 'pool', type: 'phonePool', position, data },
      { id: 'step', type: inbound ? 'event' : 'command', position, data: step },
    ],
    edges: [{ source: 'pool', target: 'step' }],
  }) });
  saveScenario.mockReset().mockResolvedValue(undefined);
  render(<I18nProvider><FlowEditorProvider><PoolEditor /></FlowEditorProvider></I18nProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pool' }));
  expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(poolRole.toUpperCase());
  expect(screen.queryByRole('switch', { name: 'Register' })).toBeNull();
  if (inbound) {
    expect(screen.queryByLabelText('CPS')).toBeNull();
    expect(screen.queryByLabelText('Max calls')).toBeNull();
    expect(screen.queryByLabelText('Concurrency')).toBeNull();
  } else {
    expect(screen.getByLabelText('CPS')).toHaveValue(3);
    fireEvent.change(screen.getByDisplayValue('8000'), { target: { value: '8123' } });
  }
  fireEvent.click(screen.getByRole('switch', { name: /manual/i }));
  fireEvent.change(screen.getByLabelText('End DN'), { target: { value: '5009' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save pool' })); });
  expect(JSON.parse(saveScenario.mock.lastCall?.[1] ?? '{}')).toMatchObject({
    nodes: [
      { id: 'pool', data: {
        poolRole, startPaused: true, endDn: '5009', register: true,
        ...(!inbound && { dispatch: { mode: 'external', target: '8123', cooldownMs: 3500 } }),
      } },
      { id: 'step', data: inbound ? { event: 'Incoming' } : { command: 'MakeCall', number: '8123' } },
    ],
    edges: [{ source: 'pool', target: 'step' }],
  });
});

it.each(['phonePool', 'trunkPool'])('saves explicit load mode changes for %s', async (type) => {
  const data = type === 'phonePool' ? { startDn: '100', endDn: '101' } : { ani: '100' };
  loadScenario.mockResolvedValue({ flow_data: JSON.stringify({
    nodes: [{ id: 'pool', type, position: { x: 0, y: 0 }, data: { label: 'Pool', register: false, ...data } }],
    edges: [],
  }) });
  saveScenario.mockReset().mockResolvedValue(undefined);

  render(<I18nProvider><FlowEditorProvider><PoolEditor /></FlowEditorProvider></I18nProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pool' }));
  const mode = screen.getByRole('switch', { name: 'Continue after call failure' });
  expect(mode).not.toBeChecked();

  for (const enabled of [true, false]) {
    fireEvent.click(mode);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save pool' }));
    });
    expect(JSON.parse(saveScenario.mock.lastCall?.[1] ?? '{}')).toMatchObject({
      nodes: [{ id: 'pool', data: { continueOnCallFailure: enabled } }],
    });
  }
});
