import { MiniMap, type Node } from '@xyflow/react';

type CanvasMinimapProps = {
  resolvedTheme?: string;
};

const LIGHT_MINIMAP_STYLE = {
  bgColor: 'transparent',
  maskColor: 'rgba(255, 255, 255, 0.08)',
  maskStrokeColor: 'rgba(71, 85, 105, 0.28)',
  nodeColor: '#cbd5e1',
  nodeStrokeColor: '#94a3b8',
};

const DARK_MINIMAP_STYLE = {
  bgColor: 'transparent',
  maskColor: 'rgba(15, 23, 42, 0.38)',
  maskStrokeColor: 'rgba(148, 163, 184, 0.24)',
  nodeBaseColor: '#475569',
  nodeBaseStrokeColor: '#94a3b8',
};

function getMiniMapNodeColor(node: Node, resolvedTheme?: string) {
  const isDark = resolvedTheme === 'dark';

  switch (node.type) {
    case 'sipInstance':
      return isDark ? '#526274' : '#dbeafe';
    case 'command':
      return isDark ? '#655d72' : '#ede9fe';
    case 'event':
      return isDark ? '#506b63' : '#dcfce7';
    default:
      return isDark ? DARK_MINIMAP_STYLE.nodeBaseColor : LIGHT_MINIMAP_STYLE.nodeColor;
  }
}

function getMiniMapNodeStrokeColor(node: Node, resolvedTheme?: string) {
  const isDark = resolvedTheme === 'dark';

  switch (node.type) {
    case 'sipInstance':
      return isDark ? '#6f849b' : '#bfdbfe';
    case 'command':
      return isDark ? '#877d98' : '#ddd6fe';
    case 'event':
      return isDark ? '#749289' : '#bbf7d0';
    default:
      return isDark ? DARK_MINIMAP_STYLE.nodeBaseStrokeColor : LIGHT_MINIMAP_STYLE.nodeStrokeColor;
  }
}

export function CanvasMinimap({ resolvedTheme }: CanvasMinimapProps) {
  const minimapStyle = resolvedTheme === 'dark' ? DARK_MINIMAP_STYLE : LIGHT_MINIMAP_STYLE;

  return (
    <MiniMap
      bgColor={minimapStyle.bgColor}
      maskColor={minimapStyle.maskColor}
      maskStrokeColor={minimapStyle.maskStrokeColor}
      nodeColor={(node) => getMiniMapNodeColor(node, resolvedTheme)}
      nodeStrokeColor={(node) => getMiniMapNodeStrokeColor(node, resolvedTheme)}
      nodeBorderRadius={12}
      pannable
      zoomable
    />
  );
}
