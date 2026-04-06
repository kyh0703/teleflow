import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { useFlowEditorEdges, useFlowEditorNodes } from '../../store/flow-editor-context';
import { getAssignedInstanceNode } from '../../lib/instance-assignment';
import type { CommandNode } from '../../types/scenario';
import { getInstanceDisplayName } from '../../lib/instance-key';
import { SelectWAVFile } from '../../../../../../wailsjs/go/binding/MediaBinding';

const DEFAULT_PLAY_AUDIO_TIMEOUT = 10000;

function normalizePositiveMilliseconds(value: string): number {
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return DEFAULT_PLAY_AUDIO_TIMEOUT;
  }

  return Math.max(1, parsed);
}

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

  const playAudioPlaybackMode = data.playbackMode === 'loop' ? 'loop' : 'input_timeout';
  const playAudioDurationValue = data.timeout ?? DEFAULT_PLAY_AUDIO_TIMEOUT;
  const isInputTimeoutMode = playAudioPlaybackMode === 'input_timeout';

  return (
    <div className="space-y-4 nodrag">
      {data.command !== 'MakeCall' && data.command !== 'PlayAudio' && (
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
        <div className="space-y-4">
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

          <div className="space-y-2">
            <Label>Playback Mode</Label>
            <div className="flex items-center justify-between rounded-md border px-3 py-2">
              <div className="space-y-0.5">
                <div className="text-sm font-medium">User Input Timeout</div>
                <p className="text-xs text-muted-foreground">
                  Turn on to stop playback after a timeout instead of looping.
                </p>
              </div>
              <Switch
                aria-label="Enable user input timeout"
                checked={isInputTimeoutMode}
                onCheckedChange={(checked) =>
                  onUpdate({
                    playbackMode: checked ? 'input_timeout' : 'loop',
                    timeout: playAudioDurationValue,
                  })
                }
              />
            </div>
          </div>

          {isInputTimeoutMode ? (
            <div className="space-y-2">
              <Label htmlFor="playAudioTimeout">User Input Timeout (ms)</Label>
              <Input
                id="playAudioTimeout"
                aria-label="User Input Timeout (ms)"
                type="number"
                min={1}
                step={100}
                value={playAudioDurationValue}
                onChange={(event) => onUpdate({ timeout: normalizePositiveMilliseconds(event.target.value) })}
                placeholder={String(DEFAULT_PLAY_AUDIO_TIMEOUT)}
              />
              <p className="text-xs text-muted-foreground">
                Set the duration in milliseconds before playback stops waiting for user input.
              </p>
            </div>
          ) : null}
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
