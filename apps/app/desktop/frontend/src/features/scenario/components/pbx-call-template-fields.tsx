import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { SelectField, SelectOption } from '@/components/ui/select';
import { AudioSourcePicker } from '@/features/scenario/builder/components/properties/audio-source-picker';
import { getPbxProfileLabel } from '@/features/settings/pbx-profile';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import { Field, selectClassName } from './scenario-fields';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { pbxCallSeconds, validatePbxCallTemplate, type PbxCallDirection, type PbxCallTemplateState } from './pbx-call-template';

const durations = [
  ['10', 'tenSeconds'], ['30', 'thirtySeconds'], ['60', 'oneMinute'], ['300', 'fiveMinutes'], ['custom', 'customDuration'],
] as const;

export function PbxCallTemplateFields({
  direction,
  state,
  profile,
  stale,
  onChange,
  onSelectProfile,
}: {
  direction: PbxCallDirection;
  state: PbxCallTemplateState;
  profile: PbxInstanceSettings | undefined;
  stale: boolean;
  onChange: (patch: Partial<PbxCallTemplateState>) => void;
  onSelectProfile: (profileId: string) => void;
}) {
  const { messages, locale } = useI18n();
  const copy = messages.pbxConnection;
  const profiles = usePbxInstances();
  const outgoing = direction === 'outgoing';
  const issue = validatePbxCallTemplate(direction, state);
  const seconds = pbxCallSeconds(state);
  const extension = state.extension.trim();
  const badDn = !!extension && !/^\d+$/.test(extension);
  const destination = state.targetNumber.trim();
  const badNumber = outgoing && !!destination && !/^[\da-zA-Z*#+._-]+$/.test(destination);
  const validDuration = seconds === 'peer' || (Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400);

  return (
    <div className="grid min-w-0 gap-3">
      <Field label={copy.pbxProfile}>
        {profiles.length > 0 ? (
          <SelectField className={selectClassName} name="pbxProfile" aria-label={copy.pbxProfile}
            value={!stale && profile ? profile.id : ''} placeholder={profile && !stale ? undefined : copy.pbxProfileReselect}
            aria-invalid={stale} aria-describedby={stale ? 'pbx-profile-changed' : undefined}
            onValueChange={onSelectProfile}>
            {profiles.map(item => <SelectOption key={item.id} value={item.id}>{getPbxProfileLabel(item)}</SelectOption>)}
          </SelectField>
        ) : (
          <p className="rounded-lg border bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground">{copy.pbxProfileMissing}</p>
        )}
      </Field>
      {stale && <p id="pbx-profile-changed" role="alert" className="text-xs leading-5 text-destructive">{copy.pbxProfileChanged}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={copy.dn}>
          <Input name="extension" inputMode="numeric" required value={state.extension} onChange={event => onChange({ extension: event.target.value })}
            aria-invalid={badDn} aria-describedby={badDn ? 'pbx-dn-error' : undefined} />
        </Field>
        {outgoing && <Field label={copy.destination}>
          <Input name="targetNumber" required value={state.targetNumber} onChange={event => onChange({ targetNumber: event.target.value })}
            aria-invalid={badNumber} aria-describedby={badNumber ? 'pbx-destination-error' : undefined} />
        </Field>}
        {badDn && <p className="text-xs text-destructive sm:col-span-2" id="pbx-dn-error" aria-live="polite">{copy.dnInvalid}</p>}
        {badNumber && <p className="text-xs text-destructive sm:col-span-2" id="pbx-destination-error" aria-live="polite">{copy.destinationInvalid}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={copy.authId}>
          <Input name="authId" placeholder={extension} autoCapitalize="none" spellCheck={false} value={state.authId}
            onChange={event => onChange({ authId: event.target.value })} />
        </Field>
        <Field label={copy.password}>
          <Input name="authPassword" type="password" autoComplete="new-password" value={state.password}
            onChange={event => onChange({ password: event.target.value })} aria-invalid={issue === 'passwordMissing'}
            aria-describedby="pbx-auth-hint" />
        </Field>
        <p id="pbx-auth-hint" className="text-xs leading-5 text-muted-foreground sm:col-span-2">
          {issue === 'passwordMissing' && <span className="block text-destructive">{copy.passwordMissing}</span>}{copy.authHint}
        </p>
      </div>
      <div className="grid min-w-0 gap-3 border-y py-3 sm:grid-cols-2 sm:gap-4">
        <RadioGroup className="min-w-0 gap-2" name="duration" aria-labelledby="pbx-duration-label" value={state.duration}
          onValueChange={value => onChange({ duration: value })}>
          <span id="pbx-duration-label" className="operator-section-title">{copy.duration}</span>
          <div className="grid grid-cols-[repeat(4,minmax(0,1fr))_auto] gap-1 rounded-lg bg-muted p-1">
            {durations.map(([value, title]) => <label key={value} className="min-w-0 cursor-pointer">
              <RadioGroupItem className="peer sr-only" value={value} />
              <span className="flex min-h-8 items-center justify-center rounded-md px-1 text-center text-xs font-medium text-muted-foreground peer-data-[state=checked]:bg-card peer-data-[state=checked]:text-[var(--accent-text)] peer-data-[state=checked]:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring">{copy[title]}</span>
            </label>)}
          </div>
          {state.duration === 'custom' && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex items-center gap-2 text-sm">{copy.durationSeconds}
              <Input type="number" name="callDurationSeconds" className="w-24 tabular-nums" min={1} max={86400} step={1} required
                value={state.customSeconds} onChange={event => onChange({ customSeconds: event.target.value })}
                aria-invalid={!!state.customSeconds && !validDuration} aria-describedby="pbx-duration-range" />
            </label>
            <span id="pbx-duration-range" className={`text-xs ${state.customSeconds && !validDuration ? 'text-destructive' : 'text-muted-foreground'}`}>{copy.durationRange}</span>
          </div>}
          <label className="flex min-h-7 cursor-pointer items-center gap-2 text-[13px] font-medium">
            <RadioGroupItem value="peer" />
            {copy.untilPeer}
          </label>
          {state.duration === 'peer' && <p className="pl-6 text-xs text-muted-foreground">{copy.peerHint}</p>}
          <p className="text-xs leading-5 text-muted-foreground" aria-live="polite">
            {state.duration === 'peer' ? (outgoing ? copy.peerOutbound : copy.peerInbound) : (outgoing ? copy.startOutbound : copy.startInbound)}
          </p>
        </RadioGroup>
        <fieldset className="min-w-0 space-y-2 text-[13px]">
          <legend className="operator-section-title">RTP · {locale === 'ko' ? '오디오' : 'Audio'}</legend>
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox checked={state.measureRtp} onCheckedChange={checked => {
              onChange(checked ? { measureRtp: true } : { measureRtp: false, recordAudio: false });
            }} />
            {copy.measureRtp}
          </label>
          <label className="flex cursor-pointer items-center gap-2 has-disabled:cursor-default has-disabled:text-muted-foreground">
            <Checkbox disabled={!state.measureRtp} checked={state.measureRtp && state.warnRtp} onCheckedChange={checked => onChange({ warnRtp: checked })} />
            {copy.warnRtp}
          </label>
          <label className="flex cursor-pointer items-center gap-2 has-disabled:cursor-default has-disabled:text-muted-foreground">
            <Checkbox disabled={!state.measureRtp} checked={state.recordAudio} onCheckedChange={checked => onChange({ recordAudio: checked })} />
            {copy.recordAudio}
          </label>
          {state.recordAudio && <p className="text-xs leading-5 text-muted-foreground">{copy.recordHint}</p>}
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox checked={state.repeatAudio} onCheckedChange={checked => onChange({ repeatAudio: checked })} />
            {copy.repeatAudio}
          </label>
        </fieldset>
        {state.repeatAudio && <div className="min-w-0 rounded-lg border bg-muted/30 p-3 sm:col-span-2">
          <AudioSourcePicker data={{ command: 'PlayAudio', label: copy.repeatAudio, ...state.audio }}
            onUpdate={audio => onChange({ audio })} />
          {!state.audio.builtinAudio && !state.audio.filePath && <p className="mt-2 text-xs text-destructive">{messages.audioSource.required}</p>}
        </div>}
      </div>
    </div>
  );
}
