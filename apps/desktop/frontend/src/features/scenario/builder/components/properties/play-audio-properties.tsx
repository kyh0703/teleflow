import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { SelectWAVFile } from '../../../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding';
import {
  DEFAULT_PLAY_AUDIO_TIMEOUT,
  normalizePositiveMilliseconds,
  type CommandPropertySectionProps,
} from './command-properties-shared';

export function PlayAudioProperties({ node, onUpdate }: CommandPropertySectionProps) {
  const { data } = node;
  const [isSelecting, setIsSelecting] = useState(false);
  const playbackMode = data.playbackMode === 'loop' ? 'loop' : 'input_timeout';
  const timeoutValue = data.timeout ?? DEFAULT_PLAY_AUDIO_TIMEOUT;
  const isInputTimeoutMode = playbackMode === 'input_timeout';

  const handleSelectAudioFile = async () => {
    setIsSelecting(true);
    try {
      const filePath = await SelectWAVFile();
      if (!filePath) return;
      onUpdate({ filePath });
      toast.success('Audio file selected');
    } catch (err: any) {
      toast.error(`Invalid audio file: ${err?.message || err}`);
    } finally {
      setIsSelecting(false);
    }
  };

  return (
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
        <p className="text-xs text-muted-foreground">Required: 8kHz mono PCM WAV or raw PCM</p>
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
                timeout: timeoutValue,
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
            value={timeoutValue}
            onChange={(event) => onUpdate({ timeout: normalizePositiveMilliseconds(event.target.value) })}
            placeholder={String(DEFAULT_PLAY_AUDIO_TIMEOUT)}
          />
          <p className="text-xs text-muted-foreground">
            Set the duration in milliseconds before playback stops waiting for user input.
          </p>
        </div>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={data.measureRtp === true}
          onChange={(event) => onUpdate({ measureRtp: event.target.checked })}
        />
        Measure inbound RTP during playback
      </label>
    </div>
  );
}
