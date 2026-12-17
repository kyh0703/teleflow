import type { Node, XYPosition } from '@xyflow/react';

const gap = 32;

export function findInsertionPosition(
  nodes: Node[],
  id: string,
  { width: nodeWidth, height: nodeHeight }: { width: number; height: number },
  center: XYPosition,
  width: number,
  height: number,
  anchor?: XYPosition
) {
  const startX = anchor?.x ?? center.x - nodeWidth / 2;
  const startY = (anchor?.y ?? center.y) - nodeHeight / 2;
  const stepX = nodeWidth + gap;
  const stepY = nodeHeight + gap;
  const columns = anchor ? 0 : Math.max(0, Math.floor((width - nodeWidth) / (2 * stepX)));
  const rows = Math.max(0, Math.floor((height - nodeHeight) / (2 * stepY)));

  function placement(x: number, y: number) {
    const position = { x, y };
    const dx = Math.max(0, (width - nodeWidth) / 2);
    const dy = Math.max(0, (height - nodeHeight) / 2);
    const midX = x + nodeWidth / 2;
    const midY = y + nodeHeight / 2;
    const panX = Math.max(midX - dx, Math.min(center.x, midX + dx));
    const panY = Math.max(midY - dy, Math.min(center.y, midY + dy));
    const panTo = panX === center.x && panY === center.y ? null : { x: panX, y: panY };
    return { position, panTo };
  }

  function isFree(x: number, y: number) {
    return !nodes.some((node) => {
      if (node.id === id) return false;
      const w = node.measured?.width ?? node.width ?? nodeWidth;
      const h = node.measured?.height ?? node.height ?? nodeHeight;
      return x < node.position.x + w + gap && x + stepX > node.position.x &&
        y < node.position.y + h + gap && y + stepY > node.position.y;
    });
  }

  for (let row = 0; row <= 2 * rows; row++) {
    const y = startY + (row % 2 ? 1 : -1) * Math.ceil(row / 2) * stepY;
    for (let col = 0; col <= 2 * columns; col++) {
      const x = startX + (col % 2 ? 1 : -1) * Math.ceil(col / 2) * stepX;
      if (isFree(x, y)) return placement(x, y);
    }
  }

  let x = startX;
  for (const node of nodes) {
    if (node.id === id || node.position.y >= startY + stepY ||
        node.position.y + (node.measured?.height ?? node.height ?? nodeHeight) + gap <= startY) continue;
    x = Math.max(x, node.position.x + (node.measured?.width ?? node.width ?? nodeWidth) + gap);
  }
  return placement(x, startY);
}
