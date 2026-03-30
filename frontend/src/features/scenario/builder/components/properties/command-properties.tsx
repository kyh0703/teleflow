import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useFlowEditorEdges, useFlowEditorNodes } from '../../store/flow-editor-context';
import { getAssignedInstanceNode } from '../../lib/instance-assignment';
import type { CommandNode } from '../../types/scenario';
import { getInstanceDisplayName } from '../../lib/instance-key';
import { SelectWAVFile } from '../../../../../../wailsjs/go/binding/MediaBinding';

interface CommandPropertiesProps {
  node: CommandNode;
  onUpdate: (data: Partial<CommandNode['data']>) => void;
}

export function CommandProperties({ node, onUpdate }: CommandPropertiesProps) {
  const { data } = node;
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const [isSelecting, setIsSelecting] = useState(false);
  const assignedInstanceNode = useMemo(
    () => getAssignedInstanceNode(node.id, nodes, edges),
    [edges, node.id, nodes]
  );

  const handleSelectAudioFile = async () => {
    setIsSelecting(true);
    try {
      const filePath = await SelectWAVFile();
      if (!filePath) return;
      onUpdate({ filePath });
      toast.success('Audio file selected');
    } catch (err: any) {
      toast.error(`Invalid WAV file: ${err?.message || err}`);
    } finally {
      setIsSelecting(false);
    }
  };

  return (
    <div className="space-y-4 nodrag">
      {data.command !== 'MakeCall' && (
        <>
          <div className="space-y-2">
            <Label>Assigned SIP Number</Label>
            <div className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
              {assignedInstanceNode
                ? getInstanceDisplayName(assignedInstanceNode)
                : 'Connect this node to a SIP Instance chain from the canvas.'}
            </div>
          </div>

          <Separator />
        </>
      )}

      {data.command === 'PlayAudio' && (
        <div className="space-y-2">
          <Label>Audio File</Label>
          {data.filePath ? (
            <div className="flex items-center gap-2">
              <Badge variant="outline" title={data.filePath} className="max-w-[200px] truncate">
                {data.filePath.split(/[\\/]/).pop()}
              </Badge>
              <Button size="sm" variant="ghost" onClick={handleSelectAudioFile} disabled={isSelecting}>
                Change
              </Button>
            </div>
          ) : (
            <Button onClick={handleSelectAudioFile} disabled={isSelecting} size="sm">
              {isSelecting ? 'Selecting...' : 'Select File'}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">Required: 8kHz mono PCM WAV format</p>
        </div>
      )}

      {data.command === 'MuteTransfer' && (
        <>
          <div className="space-y-2">
            <Label htmlFor="primaryCallId">Primary Call ID</Label>
            <Input
              id="primaryCallId"
              value={data.primaryCallId || ''}
              onChange={(e) => onUpdate({ primaryCallId: e.target.value })}
              placeholder="primary"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="consultCallId">Consult Call ID</Label>
            <Input
              id="consultCallId"
              value={data.consultCallId || ''}
              onChange={(e) => onUpdate({ consultCallId: e.target.value })}
              placeholder="consult"
            />
          </div>
        </>
      )}
    </div>
  );
}
