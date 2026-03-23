import { Handle, useHandleConnections, type HandleProps } from '@xyflow/react';

type LimitHandleProps = HandleProps & {
  connectionCount: number;
};

export function LimitHandle({ connectionCount, id, type, ...props }: LimitHandleProps) {
  const connections = useHandleConnections({ type });

  return (
    <Handle
      id={id}
      type={type}
      isConnectable={connections.length < connectionCount}
      {...props}
    />
  );
}
