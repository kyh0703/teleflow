import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { FlowEditorProvider, useFlowEditorActions, useFlowEditorNodes, useFlowEditorSelectedNodeId } from '../store/flow-editor-context';
import { nodeHasPropertiesPanel } from '../lib/command-number';
import { CommandNode } from './nodes/command-node';
import { EventNode } from './nodes/event-node';
import { StartPoolNode } from './nodes/start-pool-node';
import { PropertiesPanel } from './properties-panel';

const { loadScenario, saveScenario } = vi.hoisted(() => ({ loadScenario: vi.fn(), saveScenario: vi.fn() }));
vi.mock('../../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({
  LoadScenario: loadScenario,
  SaveScenario: saveScenario,
}));
vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({ scenarioId: 'inspection', scenarioName: 'Inspection' }),
}));
vi.mock('./limit-handle', () => ({ LimitHandle: () => null }));

function Editor() {
  const nodes = useFlowEditorNodes();
  const selected = useFlowEditorSelectedNodeId();
  const { setSelectedNode, saveNow } = useFlowEditorActions();
  const active = nodes.find(node => node.id === selected);
  return <>
    <section aria-label="Canvas">
      {nodes.map(node => {
        if (!nodeHasPropertiesPanel(node)) return null;
        const props = {
          id: node.id, selected: selected === node.id, draggable: true, dragging: false,
          selectable: true, deletable: true, isConnectable: true, positionAbsoluteX: 0, positionAbsoluteY: 0, zIndex: 0,
        };
        return <div key={node.id} onClick={() => setSelectedNode(node.id)}>
          {node.type === 'command' && <CommandNode {...props} type="command" data={node.data} />}
          {node.type === 'event' && <EventNode {...props} type="event" data={node.data} />}
          {node.type === 'phonePool' && <StartPoolNode {...props} type="phonePool" data={node.data} />}
        </div>;
      })}
    </section>
    {nodeHasPropertiesPanel(active) && <PropertiesPanel key={active.id} node={active} />}
    <button type="button" onClick={() => void saveNow()}>Save</button>
  </>;
}

it.each(['uac', 'uas'])('saves an editable %s template name and codec order without adding endpoint settings', async poolRole => {
  const data = { poolRole, template: true, label: 'Main line', color: '#2178dd' };
  loadScenario.mockResolvedValue({ flow_data: JSON.stringify({
    nodes: [{ id: 'pool', type: 'phonePool', position: { x: 0, y: 0 }, data }],
    edges: [],
  }) });
  saveScenario.mockReset().mockResolvedValue(undefined);
  render(<I18nProvider><FlowEditorProvider><ReactFlowProvider><Editor /></ReactFlowProvider></FlowEditorProvider></I18nProvider>);
  const canvas = within(screen.getByRole('region', { name: 'Canvas' }));
  fireEvent.click(await canvas.findByText('Main line'));
  expect(canvas.queryByText(/DN |CPS|Not set/)).toBeNull();
  expect(canvas.queryByTitle(/Registrar|Local:|Concurrent calls/)).toBeNull();
  const panel = within(screen.getByRole('complementary'));
  expect(panel.queryByLabelText(/Start DN|End DN|CPS|Concurrency|Max calls|Destination|Registrar|Local Port|Password/i)).toBeNull();
  expect(panel.queryByRole('switch')).toBeNull();
  fireEvent.change(panel.getByRole('textbox', { name: /template name/i }), { target: { value: 'Sales' } });
  expect(canvas.getByText('Sales')).toBeVisible();
  fireEvent.drop(panel.getByText('PCMU'), { dataTransfer: { types: ['text/plain'], getData: () => '1' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  const saved = JSON.parse(saveScenario.mock.lastCall?.[1] ?? '{}');
  expect(saved.nodes[0].data).toEqual({ ...data, label: 'Sales', codecs: ['PCMA', 'PCMU'] });
});

it('defers the first active UAC destination but keeps its timeout and other dial steps editable', async () => {
  const position = { x: 0, y: 0 };
  loadScenario.mockResolvedValue({ flow_data: JSON.stringify({
    nodes: [
      { id: 'pool', type: 'phonePool', position, data: { poolRole: 'uac', template: true, label: 'Sales', color: '#2178dd' } },
      { id: 'skip', type: 'event', position, data: { event: 'Timeout', disabled: true } },
      { id: 'dial', type: 'command', position, data: { command: 'MakeCall', label: 'Dial', timeout: 30000 } },
      { id: 'other', type: 'command', position, data: { command: 'MakeCall', label: 'Other', number: '300' } },
    ],
    edges: [{ source: 'pool', target: 'skip' }, { source: 'skip', target: 'dial' }],
  }) });
  saveScenario.mockReset().mockResolvedValue(undefined);
  render(<I18nProvider><FlowEditorProvider><ReactFlowProvider><Editor /></ReactFlowProvider></FlowEditorProvider></I18nProvider>);
  const canvas = within(screen.getByRole('region', { name: 'Canvas' }));
  fireEvent.click(await canvas.findByText('Dial'));
  expect(canvas.getByText(/destination.*run/i)).toBeVisible();
  expect(screen.queryByLabelText('MakeCall number')).toBeNull();
  fireEvent.change(screen.getByRole('spinbutton', { name: /timeout/i }), { target: { value: '4500' } });
  expect(canvas.getByText(/4\.5 s/)).toBeVisible();
  fireEvent.click(canvas.getByText('Other'));
  expect(screen.getByLabelText('MakeCall number')).toHaveValue('300');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  const saved = JSON.parse(saveScenario.mock.lastCall?.[1] ?? '{}');
  expect(saved.nodes[2].data).toEqual({ command: 'MakeCall', label: 'Dial', timeout: 4500 });
});

it('edits a selected step once, updates the canvas summary and saves changes across selection and close', async () => {
  loadScenario.mockResolvedValue({ flow_data: JSON.stringify({
    nodes: [
      { id: 'dial', type: 'command', position: { x: 0, y: 0 }, data: { command: 'MakeCall', label: 'MakeCall', number: '4300' } },
      { id: 'receive', type: 'event', position: { x: 240, y: 0 }, data: { event: 'Incoming', label: 'Incoming', matchMode: 'any_caller' } },
    ],
    edges: [],
  }) });
  saveScenario.mockResolvedValue(undefined);
  render(<I18nProvider><FlowEditorProvider><ReactFlowProvider><Editor /></ReactFlowProvider></FlowEditorProvider></I18nProvider>);
  const canvas = within(screen.getByRole('region', { name: 'Canvas' }));
  const dial = await canvas.findByText('MakeCall');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(dial);
  expect(screen.getByRole('complementary')).toContainElement(screen.getByLabelText('MakeCall number'));
  expect(canvas.queryByRole('button', { name: /SIP headers/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('MakeCall number'), { target: { value: '4301' } });
  expect(canvas.getByText('4301')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Record call' }));
  fireEvent.click(canvas.getByText('Incoming'));
  expect(screen.queryByLabelText('MakeCall number')).toBeNull();
  await chooseOption(screen.getByLabelText('Incoming match mode'), 'Specific');
  fireEvent.change(screen.getByLabelText('Incoming caller number'), { target: { value: '1200' } });
  expect(canvas.getByText(/1200/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close properties' }));
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(dial);
  expect(screen.getByLabelText('MakeCall number')).toHaveValue('4301');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  expect(JSON.parse(saveScenario.mock.lastCall?.[1] ?? '{}')).toMatchObject({
    nodes: [
      { id: 'dial', data: { number: '4301', recordAudio: true } },
      { id: 'receive', data: { matchMode: 'caller_number', number: '1200' } },
    ],
  });
});
