import { getStraightPath, type ConnectionLineComponentProps } from '@xyflow/react';

export function ConnectionLine({
  fromX,
  fromY,
  toX,
  toY,
}: Readonly<ConnectionLineComponentProps>) {
  const [edgePath] = getStraightPath({
    sourceX: fromX,
    sourceY: fromY,
    targetX: toX,
    targetY: toY,
  });

  return (
    <g>
      <path d={edgePath} fill="none" className="stroke-slate-400 stroke-[1.5]" strokeLinecap="round" />
    </g>
  );
}
