import { ReactFlowProvider, type Edge, type Node } from '@xyflow/react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import type { SipInstanceNodeData } from '../../types/scenario';
import { SipInstanceNode } from './sip-instance-node';
import { StartPoolNode } from './start-pool-node';

const state = {
  validationErrors: [] as Array<{ nodeId: string }>,
  nodes: [] as Node[],
  edges: [] as Edge[],
  nodeStates: {} as Record<string, { status: string }>,
  instanceStates: {} as Record<string, { status: string }>,
  activeScenarioId: 'scenario-1',
  actionLogs: [{ instanceId: 'pool', message: 'Phone Pool call 1' }],
  sipInstances: [{ id: 'pbx-1', name: 'HQ SIP', host: 'pbx.example.com', port: '5070', transport: 'UDP' }],
};

vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorLoadedScenarioId: () => 'scenario-1',
  useFlowEditorValidationErrors: () => state.validationErrors,
  useFlowEditorNodes: () => state.nodes,
  useFlowEditorEdges: () => state.edges,
}));
vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionNodeStates: () => state.nodeStates,
  useExecutionInstanceStates: () => state.instanceStates,
  useExecutionStore: (select: (current: typeof state) => unknown) => select(state),
}));
vi.mock('@/features/settings/store/app-settings-store', () => ({ usePbxInstances: () => state.sipInstances }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en', messages: getTranslations('en') }) }));
vi.mock('../limit-handle', () => ({ LimitHandle: () => null }));

const props = { selected: false, dragging: false, draggable: true, selectable: true, deletable: true,
  isConnectable: true, positionAbsoluteX: 0, positionAbsoluteY: 0, zIndex: 0 };
const phone = { label: '4300', dn: '4300', register: true, color: '#000', pbxInstanceId: 'pbx-1' };

function card(data: SipInstanceNodeData, type: 'phone' | 'sipInstance' | 'trunk' = 'phone') {
  return <ReactFlowProvider><SipInstanceNode {...props} id="sip-1" type={type} data={data} /></ReactFlowProvider>;
}

describe('Start node summaries', () => {
  beforeEach(() => {
    state.validationErrors = [];
    state.nodes = [];
    state.edges = [];
    state.nodeStates = {};
    state.instanceStates = {};
    state.activeScenarioId = 'scenario-1';
  });

  it('distinguishes a WebSocket listener from a phone registering with a PBX', () => {
    const data = {
      label: 'WebSocket · 101', dn: '101', wsPeerDn: '202', wsWebRTC: true, register: false, color: '#000',
      useCustomLocalEndpoint: true, localIp: '127.0.0.1', localPort: '9443', pbxTransport: 'WSS', wsPath: '/edge',
      tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem', codecs: ['PCMU'],
    };
    const { rerender } = render(card(data));
    expect(screen.getByText('wss://127.0.0.1:9443/edge')).toBeVisible();
    expect(screen.getByText(/101.*202.*WebRTC/)).toBeVisible();
    expect(screen.queryByText(/Registrar|Registering|No SIP settings|key.pem/)).toBeNull();
    state.instanceStates['sip-1'] = { status: 'running' };
    rerender(card(data));
    expect(screen.getByText('Waiting for handset')).toBeVisible();
    state.instanceStates['sip-1'].status = 'completed';
    rerender(card(data));
    expect(screen.getByText('Handset registered')).toBeVisible();
    state.instanceStates = {};
    rerender(card({ ...data, wsPeerDn: '' }));
    expect(screen.getByText('WebSocket server')).toBeVisible();
    expect(screen.queryByText(/HQ SIP|Registering/)).toBeNull();
  });

  it('identifies both dynamic call legs as local instead of missing PBX profiles', () => {
    const source = { label: 'Caller · 100', ani: '100', register: false, color: '#2178dd', loopbackPeerId: 'peer', pbxHost: '127.0.0.1' };
    const peer = { label: 'Receiver · 200', register: false, color: '#15aa88', pbxHost: '127.0.0.1' };
    state.nodes = [
      { id: 'caller', type: 'trunk', data: source, position: { x: 0, y: 0 } },
      { id: 'peer', type: 'trunk', data: peer, position: { x: 0, y: 120 } },
    ];
    render(<ReactFlowProvider>
      <SipInstanceNode {...props} type="trunk" id="caller" data={source} />
      <SipInstanceNode {...props} type="trunk" id="peer" data={peer} />
    </ReactFlowProvider>);
    expect(screen.getByText('Caller · 100')).toBeVisible();
    expect(screen.getByText('Receiver · 200')).toBeVisible();
    expect(screen.getAllByText('Loopback · UDP')).toHaveLength(2);
    expect(screen.queryByText('No SIP settings')).toBeNull();
  });

  it('shows the effective registrar and authentication state without exposing credentials', () => {
    const { rerender } = render(card({ ...phone, register: false }, 'sipInstance'));
    expect(screen.getByText('Phone')).toBeVisible();
    expect(screen.getByText(/DN.*4300/)).toBeVisible();
    expect(screen.getByText(/HQ SIP/)).toBeVisible();
    expect(screen.getByTitle(/pbx\.example\.com:5070/)).toBeVisible();
    expect(screen.queryByText(/Auth/)).toBeNull();
    rerender(card({ ...phone, registerAuth: true, authPassword: 'private' }));
    expect(screen.getByText(/Auth/)).toBeVisible();
    expect(screen.queryByText(/private/)).toBeNull();
  });

  it('keeps phone registration independent of other chains and downstream failures', () => {
    state.nodes = [
      { id: 'sip-1', type: 'phone', data: phone, position: { x: 0, y: 0 } },
      { id: 'cmd-1', type: 'command', data: { command: 'Answer' }, position: { x: 240, y: 0 } },
    ];
    state.edges = [{ id: 'edge-1', source: 'sip-1', target: 'cmd-1' }];
    state.nodeStates = { 'cmd-2': { status: 'running' } };
    const { rerender } = render(card(phone));
    expect(screen.queryByText(/Active|Registering|Registered/)).toBeNull();
    state.nodeStates = { 'cmd-1': { status: 'failed' } };
    state.instanceStates = { 'sip-1': { status: 'completed' } };
    rerender(card(phone));
    expect(screen.getByText('Registered')).toBeVisible();
    expect(screen.queryByText('Failed')).toBeNull();
  });

  it('shows the assigned call outcome for a trunk, not a registration result', () => {
    const trunk = { label: 'trunk', ani: '07012345678', register: false, color: '#000' };
    state.nodes = [
      { id: 'sip-1', type: 'trunk', data: trunk, position: { x: 0, y: 0 } },
      { id: 'cmd', type: 'command', data: { command: 'Answer' }, position: { x: 240, y: 0 } },
    ];
    state.edges = [{ id: 'edge-1', source: 'sip-1', target: 'cmd' }];
    state.nodeStates = { cmd: { status: 'completed' } };
    render(card(trunk, 'trunk'));
    expect(screen.getByText('Done')).toBeVisible();
    expect(screen.getByText(/ANI.*07012345678/)).toBeVisible();
    expect(screen.queryByText(/Register|Auth/)).toBeNull();
  });

  it('identifies an independent UAS without showing stale caller targets on the card or tooltip', () => {
    render(<ReactFlowProvider><StartPoolNode {...props} id="pool" type="phonePool" data={{
      label: 'Phone Pool', startDn: '5000', endDn: '5099', color: '#000', register: true, poolRole: 'uas', startPaused: true,
      cps: 8, maxCall: 100, concurrencyCall: 20,
    }} /></ReactFlowProvider>);
    expect(screen.getByText(/UAS/)).toBeVisible();
    expect(screen.getByText(/manual/i)).toBeVisible();
    expect(screen.queryByText(/CPS|1\/100/)).toBeNull();
    expect(screen.queryByTitle(/Concurrent calls|1\/100/)).toBeNull();
  });

  it('uses the initial load stage and excludes attempts from a different scenario with the same pool id', () => {
    const pool = () => <ReactFlowProvider><StartPoolNode {...props} id="pool" type="phonePool" data={{
      label: 'Phone Pool', startDn: '101', endDn: '109', color: '#000', register: false, cps: 2, maxCall: 40,
      loadPlan: { stages: [{ seconds: 5, cps: 6, concurrent: 10 }] },
    }} /></ReactFlowProvider>;
    const { rerender } = render(pool());
    expect(screen.getByText(/101.*109/)).toBeVisible();
    expect(screen.getByText(/6 CPS.*1\/40/)).toBeVisible();
    state.activeScenarioId = 'scenario-2';
    rerender(pool());
    expect(screen.queryByText(/1\/40/)).toBeNull();
  });
});
