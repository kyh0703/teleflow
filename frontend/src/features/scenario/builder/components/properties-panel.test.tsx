// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import { PropertiesPanel } from './properties-panel';

const state = {
  selectedNodeId: 'cmd-1',
  nodes: [] as any[],
  edges: [] as any[],
  updateNodeData: vi.fn(),
};

vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorSelectedNodeId: () => state.selectedNodeId,
  useFlowEditorNodes: () => state.nodes,
  useFlowEditorEdges: () => state.edges,
  useFlowEditorActions: () => ({
    updateNodeData: state.updateNodeData,
  }),
}));

vi.mock('./properties/sip-instance-properties', () => ({
  SipInstanceProperties: () => <div>SIP Instance Properties</div>,
}));

vi.mock('./properties/command-properties', () => ({
  CommandProperties: () => <div>Command Properties Form</div>,
}));

vi.mock('./properties/event-properties', () => ({
  EventProperties: () => <div>Event Properties</div>,
}));

describe('PropertiesPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.selectedNodeId = 'cmd-1';
    state.edges = [];
  });

  it('renders no properties content for context-only commands', () => {
    state.nodes = [
      {
        id: 'inst-a',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: { label: 'Instance A', dn: '4300' },
      },
      {
        id: 'cmd-1',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { label: 'Answer', command: 'Answer' },
      },
    ];
    state.edges = [{ id: 'e1', source: 'inst-a', target: 'cmd-1' }];

    render(<PropertiesPanel />);

    expect(screen.queryByText('No editable properties. This command uses the current call context.')).not.toBeInTheDocument();
    expect(screen.queryByText('4300')).not.toBeInTheDocument();
    expect(screen.queryByText('Command Properties Form')).not.toBeInTheDocument();
  });

  it('renders command properties form for editable commands', () => {
    state.nodes = [
      {
        id: 'cmd-1',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { label: 'PlayAudio', command: 'PlayAudio' },
      },
    ];

    render(<PropertiesPanel />);

    expect(screen.getByText('Command Properties Form')).toBeInTheDocument();
  });

  it.each(['MakeCall', 'BlindTransfer', 'SendDTMF'])(
    'renders no command properties form for %s inline-input nodes',
    (command) => {
      state.nodes = [
        {
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { label: command, command },
        },
      ];

      render(<PropertiesPanel />);

      expect(screen.queryByText('Command Properties Form')).not.toBeInTheDocument();
    }
  );

  it('renders event properties form for editable events', () => {
    state.nodes = [
      {
        id: 'evt-1',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Held', event: 'HELD' },
      },
    ];
    state.selectedNodeId = 'evt-1';

    render(<PropertiesPanel />);

    expect(screen.getByText('Event Properties')).toBeInTheDocument();
  });

  it('renders no event properties form for incoming inline-input nodes', () => {
    state.nodes = [
      {
        id: 'evt-1',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Incoming', event: 'INCOMING', number: '4300' },
      },
    ];
    state.selectedNodeId = 'evt-1';

    render(<PropertiesPanel />);

    expect(screen.queryByText('Event Properties')).not.toBeInTheDocument();
  });

  it('renders no event properties form for timeout inline-input nodes', () => {
    state.nodes = [
      {
        id: 'evt-1',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Timeout', event: 'TIMEOUT', timeout: 5000 },
      },
    ];
    state.selectedNodeId = 'evt-1';

    render(<PropertiesPanel />);

    expect(screen.queryByText('Event Properties')).not.toBeInTheDocument();
  });
});
