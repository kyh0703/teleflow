import { useMemo, useState, type MouseEvent } from 'react';
import { useReactFlow, type Edge, type Node, type XYPosition } from '@xyflow/react';
import { CircleOff, Copy, Pin, PinOff, StickyNote, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n/provider';
import { useFlowEditorActions } from '../store/flow-editor-context';
import { useCanvasMode, type NodeAction } from '../store/canvas-mode';
import { buildLanes, layoutLanes } from '../lib/lane-layout';
import { isFailureEdge } from '../lib/flow-connection';
import { duplicateGraph } from '../lib/editor-graph';
import { useSelect } from '../hooks/use-select';
import { isStartSourceNodeType } from '../types/scenario';

interface Anchor extends XYPosition {
  id: string;
}

export function useCanvasActions(nodes: Node[], edges: Edge[], readOnly: boolean) {
  const { commitGraph, updateNodeData, addElements, setSelectedNode } = useFlowEditorActions();
  const { fitView, setCenter, getZoom } = useReactFlow();
  const { selectNode } = useSelect();
  const ko = useI18n().locale === 'ko';
  const [menu, setMenu] = useState<Anchor>();
  const [note, setNote] = useState<{ id: string; text: string }>();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const lanes = useMemo(() => buildLanes(nodes, edges), [nodes, edges]);
  const hidden = useMemo(() => {
    const ids = new Set<string>();
    for (const lane of lanes) if (collapsed.has(lane.id)) for (const id of lane.nodeIds) if (id !== lane.id) ids.add(id);
    return ids;
  }, [lanes, collapsed]);
  const displayNodes = useMemo(
    () =>
      nodes.map((node) => {
        if (hidden.has(node.id)) return { ...node, hidden: true, selected: false };
        if (readOnly || node.data.editorPinned)
          return { ...node, draggable: false, connectable: readOnly ? false : node.connectable };
        return node;
      }),
    [nodes, hidden, readOnly],
  );
  const displayEdges = useMemo(() => {
    const visible = hidden.size ? edges.filter(edge => !hidden.has(edge.source) && !hidden.has(edge.target)) : edges;
    let result = visible;
    visible.forEach((edge, index) => {
      const sourceHandle = isFailureEdge(edge) ? 'failure' : 'source';
      if (edge.type === 'branch' && edge.sourceHandle === sourceHandle && edge.targetHandle === 'target') return;
      if (result === visible) result = visible.slice();
      result[index] = { ...edge, type: 'branch', sourceHandle, targetHandle: 'target' };
    });
    return result;
  }, [edges, hidden]);
  function toggle(id: string) {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else {
      next.add(id);
      setSelectedNode(null);
    }
    setCollapsed(next);
  }
  function move(id: string, delta: XYPosition) {
    if (readOnly || (!delta.x && !delta.y)) return;
    const members = new Set(lanes.find((l) => l.id === id)?.nodeIds);
    if (nodes.some((n) => members.has(n.id) && n.data.editorPinned)) {
      toast.info(ko ? '위치를 고정한 노드를 먼저 해제하세요.' : 'Unpin nodes before moving this lane.');
      return;
    }
    commitGraph(
      nodes.map((n) =>
        members.has(n.id) ? { ...n, position: { x: n.position.x + delta.x, y: n.position.y + delta.y } } : n,
      ),
      edges,
    );
  }
  function focus(id: string) {
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
    const lane = lanes.find((l) => l.nodeIds.includes(id));
    if (lane && collapsed.has(lane.id)) toggle(lane.id);
    selectNode(id);
    void setCenter(node.position.x + 92, node.position.y + 46, { zoom: Math.max(0.9, getZoom()) });
  }
  function arrange(selectedOnly: boolean) {
    if (readOnly) return;
    const next = layoutLanes(nodes, edges, selectedOnly);
    if (next !== nodes) commitGraph(next, edges);
    if (!selectedOnly) setCollapsed(new Set());
    requestAnimationFrame(() => void fitView({ padding: { x: '5%', top: '120px', bottom: '96px' }, maxZoom: 1.15 }));
  }
  function context(event: MouseEvent, node: Node) {
    event.preventDefault();
    if (readOnly) return;
    setMenu({ id: node.id, x: event.clientX, y: event.clientY });
  }
  function action(id: string, kind: NodeAction) {
    if (readOnly) return;
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
    switch (kind) {
      case 'duplicate': {
        const result = duplicateGraph(nodes, edges, node);
        addElements(result.nodes, result.edges);
        const { position } = result.nodes[0];
        void setCenter(position.x + 92, position.y + 46, { zoom: getZoom() });
        break;
      }
      case 'pin':
        updateNodeData(id, { editorPinned: node.data.editorPinned ? undefined : true });
        break;
      case 'disable':
        updateNodeData(id, { disabled: node.data.disabled ? undefined : true });
        break;
      case 'note':
        setNote({ id, text: typeof node.data.editorNote === 'string' ? node.data.editorNote : '' });
        break;
    }
  }
  const menuNode = menu && nodes.find((n) => n.id === menu.id);
  const overlay = !readOnly && (
    <>
      {menu && menuNode && <NodeMenu anchor={menu} node={menuNode} edges={edges} close={() => setMenu(undefined)} />}
      {note && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setNote(undefined);
          }}
        >
          <DialogContent className="sm:max-w-sm">
            <DialogTitle>{ko ? '노드 메모' : 'Node note'}</DialogTitle>
            <DialogDescription>
              {ko
                ? '시나리오에 저장됩니다. 인증 정보는 입력하지 마세요.'
                : 'Saved with this scenario. Do not enter credentials.'}
            </DialogDescription>
            <Textarea
              autoFocus
              maxLength={500}
              aria-label={ko ? '메모' : 'Note'}
              value={note.text}
              onChange={(e) => setNote({ ...note, text: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setNote(undefined)}>
                {ko ? '취소' : 'Cancel'}
              </Button>
              <Button
                onClick={() => {
                  updateNodeData(note.id, { editorNote: note.text.trim() || undefined });
                  setNote(undefined);
                }}
              >
                {ko ? '적용' : 'Apply'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
  return {
    displayNodes,
    displayEdges,
    hidden,
    lanes,
    collapsed,
    toggle,
    move,
    focus,
    arrange,
    action,
    context,
    overlay,
    reset: () => {
      setMenu(undefined);
      setNote(undefined);
      setCollapsed(new Set());
    },
  };
}

function NodeMenu({ anchor, node, edges, close }: { anchor: Anchor; node: Node; edges: Edge[]; close: () => void }) {
  const { onNodeAction } = useCanvasMode();
  const { removeNode } = useFlowEditorActions();
  const ko = useI18n().locale === 'ko';
  const branch = edges.some(e => e.source === node.id && isFailureEdge(e));
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DropdownMenuTrigger
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none fixed size-px"
        style={{ left: anchor.x, top: anchor.y }}
      />
      <DropdownMenuContent align="start" className="min-w-44 rounded-xl" onCloseAutoFocus={(e) => e.preventDefault()}>
        <DropdownMenuItem onSelect={() => onNodeAction(node.id, 'duplicate')}>
          <Copy />
          {ko ? '복제' : 'Duplicate'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onNodeAction(node.id, 'pin')}>
          {node.data.editorPinned ? <PinOff /> : <Pin />}
          {node.data.editorPinned ? (ko ? '고정 해제' : 'Unpin') : ko ? '위치 고정' : 'Pin position'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onNodeAction(node.id, 'note')}>
          <StickyNote />
          {ko ? '메모' : 'Note'}
        </DropdownMenuItem>
        {!isStartSourceNodeType(node.type) && (
          <DropdownMenuItem disabled={branch && !node.data.disabled} onSelect={() => onNodeAction(node.id, 'disable')}>
            <CircleOff />
            {node.data.disabled ? (ko ? '활성화' : 'Enable') : ko ? '비활성화' : 'Disable'}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => removeNode(node.id)}>
          <Trash2 />
          {ko ? '삭제' : 'Delete'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
