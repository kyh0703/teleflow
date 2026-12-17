import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SelectField, SelectOption } from '@/components/ui/select';
import { MAX_PLAY_AUDIO_TIMEOUT_MS, PLAY_AUDIO_PLAYBACK_MODES } from '../../types/scenario';
import { nodeSelectClass } from '../nodes/node-fields';
import { useI18n } from '@/lib/i18n/provider';
import { nodeMessages } from '../nodes/node-messages';
import { AudioSourcePicker } from './audio-source-picker';
import {
  DEFAULT_PLAY_AUDIO_TIMEOUT,
  type CommandPropertySectionProps,
} from './command-properties-shared';

export function PlayAudioProperties({ node, onUpdate }: CommandPropertySectionProps) {
  const { locale } = useI18n();
  const copy = nodeMessages[locale].playback;
  const { data } = node;
  const playbackMode = data.playbackMode === 'loop' || data.playbackMode === 'until_bye' ? data.playbackMode : 'once';
  const timeoutValue = data.timeout ?? DEFAULT_PLAY_AUDIO_TIMEOUT;
  const autoRecoverRtp = data.autoRecoverRtp === true;

  return (
    <div className="space-y-4">
      <AudioSourcePicker data={data} onUpdate={onUpdate} />

      <div className="space-y-2 border-t pt-3">
        <Label htmlFor="playbackMode">{copy.title}</Label>
        <SelectField className={nodeSelectClass} id="playbackMode" value={playbackMode}
          onValueChange={next => {
            const mode = PLAY_AUDIO_PLAYBACK_MODES.find(value => value === next);
            if (mode) onUpdate({ playbackMode: mode });
          }}>
          <SelectOption value="once">{copy.once}</SelectOption>
          <SelectOption value="loop">{copy.timed}</SelectOption>
          <SelectOption value="until_bye">{copy.peer}</SelectOption>
        </SelectField>
      </div>

      {playbackMode === 'loop' ? (
        <div className="space-y-1.5">
          <Label htmlFor="playAudioTimeout">{copy.timeoutField}</Label>
          <Input
            id="playAudioTimeout"
            aria-label={copy.timeoutField}
            className="tabular-nums shadow-none"
            type="number"
            min={1}
            step={1}
            max={MAX_PLAY_AUDIO_TIMEOUT_MS}
            value={timeoutValue}
            onChange={event => {
              const timeout = event.target.valueAsNumber;
              if (Number.isInteger(timeout) && timeout >= 1 && timeout <= MAX_PLAY_AUDIO_TIMEOUT_MS) onUpdate({ timeout });
            }}
            placeholder={String(DEFAULT_PLAY_AUDIO_TIMEOUT)}
          />
        </div>
      ) : null}
      <div className="space-y-1 border-t pt-3">
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <Checkbox
            checked={autoRecoverRtp || (data.measureRtp ?? playbackMode !== 'once')}
            onCheckedChange={measureRtp => {
              onUpdate(!measureRtp && autoRecoverRtp ? { measureRtp, autoRecoverRtp: false } : { measureRtp });
            }}
          />
          {copy.measureRtp}
        </label>
        <div className="space-y-1">
          <label className="flex min-h-6 items-center gap-2 text-sm">
            <Checkbox
              aria-describedby="playAudioAutoRecoverRtpHint"
              checked={autoRecoverRtp}
              onCheckedChange={checked =>
                onUpdate(checked ? { autoRecoverRtp: true, measureRtp: true } : { autoRecoverRtp: false })
              }
            />
            {copy.recoverRtp}
          </label>
          <p id="playAudioAutoRecoverRtpHint" className="text-xs leading-5 text-muted-foreground">
            {copy.recoveryHint}
          </p>
        </div>
      </div>
    </div>
  );
}
