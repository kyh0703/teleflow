import { useState } from 'react';
import { MiniMap, useStore, type Node } from '@xyflow/react';
import { ChevronUp, Map, Spline, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { nodeFill } from '../lib/node-category-theme';

interface CanvasMinimapProps {
  nodeCount: number;
  edgeCount: number;
  onFocus: (nodeId: string) => void;
}

function nodeColor(node: Node) {
  return node.selected ? 'var(--flow-active)' : nodeFill(node.type);
}

export function CanvasMinimap({ nodeCount, edgeCount, onFocus }: CanvasMinimapProps) {
  const { locale } = useI18n();
  const [open, setOpen] = useState<boolean>();
  const compact = useStore(({ width, height }) => width < 560 || height < 420);
  if (compact) return null;

  const expanded = open ?? nodeCount >= 8;
  const ko = locale === 'ko';
  const label = expanded ? (ko ? '미니맵 숨기기' : 'Hide minimap') : ko ? '미니맵 표시' : 'Show minimap';
  const summary = ko ? `노드 ${nodeCount}개, 연결 ${edgeCount}개` : `Nodes: ${nodeCount}, connections: ${edgeCount}`;

  return (
    <div className="scenario-glass nodrag nopan nowheel absolute top-3.5 right-3.5 z-[6] overflow-hidden rounded-[14px] p-1 text-muted-foreground">
      <Button
        className="rounded-[9px] aria-expanded:w-full aria-expanded:justify-between aria-expanded:px-2"
        type="button"
        variant="ghost"
        size="icon-sm"
        title={label}
        aria-label={label}
        aria-description={summary}
        aria-expanded={expanded}
        onClick={() => setOpen(!expanded)}
      >
        {expanded ? (
          <>
            <span className="flex items-center gap-1.5 text-xs tabular-nums" aria-hidden="true">
              <Square className="size-3" />
              {nodeCount}
              <Spline className="ml-2 size-3.5" />
              {edgeCount}
            </span>
            <ChevronUp aria-hidden="true" />
          </>
        ) : (
          <Map aria-hidden="true" />
        )}
      </Button>
      {expanded && (
        <MiniMap
          position="top-right"
          ariaLabel={ko ? '시나리오 미니맵' : 'Scenario minimap'}
          bgColor="transparent"
          maskColor="color-mix(in srgb, var(--muted) 64%, transparent)"
          maskStrokeColor="var(--flow-active-border)"
          nodeColor={nodeColor}
          nodeStrokeColor="var(--flow-edge)"
          nodeBorderRadius={12}
          style={{ position: 'static', margin: 0, width: 156, height: 80 }}
          pannable
          zoomable
          onNodeClick={(_, node) => onFocus(node.id)}
        />
      )}
    </div>
  );
}
