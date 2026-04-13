import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { SelectWAVFile } from '../../../../../../wailsjs/go/binding/MediaBinding';
import type { CommandPropertySectionProps } from './command-properties-shared';

export function RingingProperties({ node, onUpdate }: CommandPropertySectionProps) {
  const { data } = node;
  const [isSelecting, setIsSelecting] = useState(false);

  const handleSelectAudioFile = async () => {
    setIsSelecting(true);
    try {
      const filePath = await SelectWAVFile();
      if (!filePath) return;
      onUpdate({ filePath });
      toast.success('Early media file selected');
    } catch (err: any) {
      toast.error(`Invalid WAV file: ${err?.message || err}`);
    } finally {
      setIsSelecting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label>Early Media File</Label>
        {data.filePath ? (
          <div className="flex items-center gap-2">
            <Badge variant="outline" title={data.filePath} className="max-w-[200px] truncate">
              {data.filePath.split(/[\\/]/).pop()}
            </Badge>
            <Button size="sm" variant="ghost" onClick={handleSelectAudioFile} disabled={isSelecting}>
              Change
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onUpdate({ filePath: undefined })}>
              Clear
            </Button>
          </div>
        ) : (
          <Button onClick={handleSelectAudioFile} disabled={isSelecting} size="sm">
            {isSelecting ? 'Selecting...' : 'Select File'}
          </Button>
        )}
        <p className="text-xs text-muted-foreground">Optional. No file sends 180 Ringing. Selecting a WAV sends 183 Session Progress with SDP and starts early media.</p>
      </div>
    </div>
  );
}
