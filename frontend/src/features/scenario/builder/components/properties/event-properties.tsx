import { useMemo } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { useFlowEditorEdges, useFlowEditorNodes } from '../../store/flow-editor-context';
import { getAssignedInstanceNode } from '../../lib/instance-assignment';
import { type EventNode } from '../../types/scenario';
import { getInstanceDisplayName } from '../../lib/instance-key';

interface EventPropertiesProps {
  node: EventNode;
  onUpdate: (data: Partial<EventNode['data']>) => void;
}

export function EventProperties({ node, onUpdate }: EventPropertiesProps) {
  const { data } = node;
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const assignedInstanceNode = useMemo(
    () => getAssignedInstanceNode(node.id, nodes, edges),
    [edges, node.id, nodes]
  );

  return (
    <div className="space-y-4 nodrag">
      {data.event === 'INCOMING' ? (
        <div className="space-y-2">
          <Label htmlFor="incomingNumber">Number</Label>
          <Input
            id="incomingNumber"
            value={data.number || ''}
            onChange={(e) => onUpdate({ number: e.target.value })}
            placeholder="4300"
          />
        </div>
      ) : (
        <div className="space-y-2">
          <Label>Assigned SIP Number</Label>
          <div className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
            {assignedInstanceNode
              ? getInstanceDisplayName(assignedInstanceNode)
              : 'Connect this node to a SIP Instance chain from the canvas.'}
          </div>
        </div>
      )}

      {/* Timeout - only visible for TIMEOUT event */}
      {data.event === 'TIMEOUT' && (
        <>
          <Separator />
          <div className="space-y-2">
            <Label htmlFor="timeout">Timeout (ms)</Label>
            <Input
              id="timeout"
              type="number"
              value={data.timeout || 5000}
              onChange={(e) => onUpdate({ timeout: parseInt(e.target.value, 10) })}
            />
          </div>
        </>
      )}

      {/* DTMFReceived - expectedDigit and timeout */}
      {data.event === 'DTMFReceived' && (
        <>
          <Separator />
          <div className="space-y-2">
            <Label htmlFor="expectedDigit">Expected Digit (optional)</Label>
            <Input
              id="expectedDigit"
              value={data.expectedDigit || ''}
              onChange={(e) => {
                // 단일 유효 DTMF 문자만 허용
                const filtered = e.target.value.replace(/[^0-9*#A-Da-d]/g, '').toUpperCase().slice(0, 1);
                onUpdate({ expectedDigit: filtered });
              }}
              placeholder="Leave empty to accept any digit"
              maxLength={1}
            />
            <p className="text-xs text-muted-foreground">
              If set, waits for this specific digit. Empty accepts any.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="timeout">Timeout (ms)</Label>
            <Input
              id="timeout"
              type="number"
              value={data.timeout ?? 10000}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || 10000;
                onUpdate({ timeout: Math.max(1000, Math.min(60000, val)) });
              }}
              min={1000}
              max={60000}
              step={1000}
            />
            <p className="text-xs text-muted-foreground">
              Maximum wait time for DTMF digit (default: 10000ms)
            </p>
          </div>
        </>
      )}

      {/* HELD/RETRIEVED/TRANSFERRED - timeout */}
      {(data.event === 'HELD' || data.event === 'RETRIEVED' || data.event === 'TRANSFERRED') && (
        <>
          <Separator />
          <div className="space-y-2">
            <Label htmlFor="timeout">Timeout (ms)</Label>
            <Input
              id="timeout"
              type="number"
              value={data.timeout ?? 10000}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || 10000;
                onUpdate({ timeout: Math.max(1000, Math.min(60000, val)) });
              }}
              min={1000}
              max={60000}
              step={1000}
            />
            <p className="text-xs text-muted-foreground">
              Maximum wait time for SIP event (default: 10000ms)
            </p>
          </div>
        </>
      )}
    </div>
  );
}
