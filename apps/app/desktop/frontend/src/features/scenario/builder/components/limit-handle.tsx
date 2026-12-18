import { Handle, useNodeConnections, type HandleProps } from '@xyflow/react';
import { useCanvasMode } from '../store/canvas-mode';

type LimitHandleProps = HandleProps & {
  connectionCount: number;
};

export function LimitHandle({ connectionCount, id, type, ...props }: LimitHandleProps) {
  const { readOnly } = useCanvasMode();
  const connections = useNodeConnections({ handleType: type, handleId: id ?? undefined });
  const connectable = !readOnly && props.isConnectable !== false && connections.length < connectionCount;

  return (
    <Handle
      id={id}
      type={type}
      {...props}
      isConnectable={connectable}
      isConnectableStart={connectable && props.isConnectableStart !== false}
      isConnectableEnd={connectable && props.isConnectableEnd !== false}
    />
  );
}
