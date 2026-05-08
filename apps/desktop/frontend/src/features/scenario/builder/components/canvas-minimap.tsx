import { MiniMap, type Node } from '@xyflow/react';

type CanvasMinimapProps = {
  resolvedTheme?: string;
};

const LIGHT_MINIMAP_STYLE = {
  bgColor: 'transparent',
  maskColor: 'rgba(255, 255, 255, 0.18)',
  maskStrokeColor: 'rgba(0, 0, 0, 0.16)',
  nodeColor: '#d2d2d7',
  nodeStrokeColor: '#6e6e73',
};

const DARK_MINIMAP_STYLE = {
  bgColor: 'transparent',
  maskColor: 'rgba(0, 0, 0, 0.42)',
  maskStrokeColor: 'rgba(255, 255, 255, 0.22)',
  nodeBaseColor: '#3a3a3c',
  nodeBaseStrokeColor: '#86868b',
};

function getMiniMapNodeColor(node: Node, resolvedTheme?: string) {
  const isDark = resolvedTheme === 'dark';

  switch (node.type) {
    case 'sipInstance':
    case 'phone':
    case 'trunk':
    case 'phonePool':
    case 'trunkPool':
      return isDark ? '#3a3a3c' : '#ffffff';
    case 'command':
      return isDark ? '#424245' : '#ededf2';
    case 'event':
      return isDark ? '#303033' : '#f5f5f7';
    default:
      return isDark ? DARK_MINIMAP_STYLE.nodeBaseColor : LIGHT_MINIMAP_STYLE.nodeColor;
  }
}

function getMiniMapNodeStrokeColor(node: Node, resolvedTheme?: string) {
  const isDark = resolvedTheme === 'dark';

  switch (node.type) {
    case 'sipInstance':
    case 'phone':
    case 'trunk':
    case 'phonePool':
    case 'trunkPool':
      return isDark ? '#86868b' : '#d2d2d7';
    case 'command':
      return isDark ? '#a1a1a6' : '#c7c7cc';
    case 'event':
      return isDark ? '#6e6e73' : '#d2d2d7';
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
