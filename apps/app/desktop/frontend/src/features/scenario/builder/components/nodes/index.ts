import { SipInstanceNode } from './sip-instance-node';
import { StartPoolNode } from './start-pool-node';
import { CommandNode } from './command-node';
import { EventNode } from './event-node';

// ReactFlow requires nodeTypes to be a stable reference (defined outside components)
export const nodeTypes = {
  phone: SipInstanceNode,
  trunk: SipInstanceNode,
  phonePool: StartPoolNode,
  trunkPool: StartPoolNode,
  sipInstance: SipInstanceNode,
  startPool: StartPoolNode,
  command: CommandNode,
  event: EventNode,
};

// Re-export node components
export { SipInstanceNode, StartPoolNode, CommandNode, EventNode };
