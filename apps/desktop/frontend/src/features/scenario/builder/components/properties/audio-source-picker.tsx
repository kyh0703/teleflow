import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import { SelectWAVFile } from '../../../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding';
import { BUILTIN_AUDIO, getBuiltinAudio, type CommandNodeData } from '../../types/scenario';
import { nodeSelectClass } from '../nodes/node-fields';

interface AudioSourcePickerProps {
  data: CommandNodeData;
  onUpdate: (source: Pick<CommandNodeData, 'builtinAudio' | 'filePath'>) => void;
}

export function AudioSourcePicker({ data, onUpdate }: AudioSourcePickerProps) {
  const { messages: { audioSource: copy } } = useI18n();
  const [selecting, setSelecting] = useState(false);
  const label = data.command === 'Ringing' ? copy.earlyMedia : copy.source;
  const voice = getBuiltinAudio(data.builtinAudio);
  const filePath = typeof data.filePath === 'string' && data.filePath.trim() ? data.filePath : undefined;
  const fileName = filePath?.split(/[\\/]/).pop();

  const selectFile = async () => {
    setSelecting(true);
    try {
      const path = await SelectWAVFile();
      if (!path) return;
      onUpdate({ filePath: path, builtinAudio: undefined });
      toast.success(copy.fileSelected);
    } catch (error) {
      toast.error(`${copy.fileError}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSelecting(false);
    }
  };

  return (
    <div className="min-w-0 space-y-2">
      <label className="grid grid-cols-1 gap-1.5">
        <span className="text-sm font-medium">{label}</span>
        <SelectField
          className={nodeSelectClass}
          aria-label={label}
          title={voice?.text ?? filePath}
          value={voice?.id ?? ''}
          disabled={selecting}
          onValueChange={(value) => onUpdate({ builtinAudio: getBuiltinAudio(value)?.id, filePath: undefined })}
        >
          <SelectOption value="" disabled>{fileName || copy.chooseVoice}</SelectOption>
          {BUILTIN_AUDIO.map(({ id }) => <SelectOption key={id} value={id}>{copy.voices[id]}</SelectOption>)}
        </SelectField>
      </label>
      <p className="text-xs leading-5 text-muted-foreground">{voice?.text ?? copy.fileHint}</p>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" title={copy.fileHint} disabled={selecting} onClick={selectFile}>
          {selecting ? copy.selecting : filePath ? copy.change : copy.selectFile}
        </Button>
        {filePath || data.builtinAudio !== undefined ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={selecting}
            onClick={() => onUpdate({ filePath: undefined, builtinAudio: undefined })}
          >
            {copy.clear}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
