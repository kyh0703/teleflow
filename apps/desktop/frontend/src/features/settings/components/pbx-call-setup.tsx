import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, LoaderCircle, PhoneIncoming, PhoneOutgoing } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { shallow } from 'zustand/shallow';
import { Modal } from '@/components/modal/modal';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Field } from '@/features/scenario/components/scenario-fields';
import { AudioSourcePicker } from '@/features/scenario/builder/components/properties/audio-source-picker';
import type { CommandNodeData } from '@/features/scenario/builder/types/scenario';
import { useI18n } from '@/lib/i18n/provider';
import { CreateScenarioFromTemplate } from '../../../../bindings/teleflow/apps/desktop/app';
import { getPbxNatSettings, getPbxPort, getPbxProfileLabel, getPbxSecuritySettings, getPbxWebSocketPath } from '../pbx-profile';
import { usePbxInstances, type PbxInstanceSettings } from '../store/app-settings-store';
import { useSettingsModal } from '../store/settings-modal-store';

type Props = { profile: PbxInstanceSettings; onClose: () => void };

const durations = [
  ['10', 'tenSeconds'], ['30', 'thirtySeconds'], ['60', 'oneMinute'], ['300', 'fiveMinutes'], ['custom', 'customDuration'],
] as const;

export function PbxCallSetup({ profile, onClose }: Props) {
  const { messages, locale } = useI18n();
  const copy = messages.pbxConnection;
  const createHint = locale === 'ko'
    ? '시나리오를 만들면 편집기가 열립니다. 등록(REGISTER)과 통화는 실행을 눌러야 시작됩니다.'
    : 'This opens the scenario in the editor. Registration (REGISTER) and calling start only when you choose Run.';
  const navigate = useNavigate();
  const profiles = usePbxInstances();
  const changed = !shallow(profile, profiles.find(item => item.id === profile.id));
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>('outgoing');
  const [dn, setDn] = useState('');
  const [number, setNumber] = useState('');
  const [authId, setAuthId] = useState('');
  const [password, setPassword] = useState('');
  const [customName, setCustomName] = useState('');
  const [duration, setDuration] = useState('30');
  const [customSeconds, setCustomSeconds] = useState('');
  const [measureRtp, setMeasureRtp] = useState(true);
  const [warnRtp, setWarnRtp] = useState(true);
  const [repeatAudio, setRepeatAudio] = useState(false);
  const [recordAudio, setRecordAudio] = useState(false);
  const [audio, setAudio] = useState<Pick<CommandNodeData, 'builtinAudio' | 'filePath'>>({ builtinAudio: 'hello-ko' });
  const [pending, setPending] = useState(false);
  const [savedId, setSavedId] = useState('');
  const [error, setError] = useState<'createError' | 'openError'>();
  const outgoing = direction === 'outgoing';
  const extension = dn.trim();
  const destination = number.trim();
  const badDn = !!extension && !/^\d+$/.test(extension);
  const badNumber = outgoing && !!destination && !/^[\da-zA-Z*#+._-]+$/.test(destination);
  const needsPassword = !!authId.trim() && !password;
  const seconds = duration === 'peer' ? 'peer' : Number(duration === 'custom' ? customSeconds : duration);
  const validDuration = seconds === 'peer' || (Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400);
  const validAudio = !repeatAudio || audio.builtinAudio || audio.filePath;
  const valid = (!changed || !!savedId) && validDuration && validAudio && extension && !badDn && !needsPassword &&
    (!outgoing || (destination && !badNumber));
  const { transport, host } = profile;
  const port = getPbxPort(profile.port, transport);
  const wsPath = getPbxWebSocketPath(profile.wsPath, transport);
  const label = getPbxProfileLabel(profile);
  const route = outgoing && extension && destination ? `${extension} → ${destination}` : `${copy[direction]} ${extension}`.trim();
  const defaultName = `${label} · ${route}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !valid) return;
    setPending(true);
    setError(undefined);
    const name = customName.trim() || defaultName;
    let id = savedId;
    try {
      if (!id) {
        id = await CreateScenarioFromTemplate({
          kind: outgoing ? 'pbx-outgoing' : 'pbx-incoming', name, extension,
          pbxInstanceId: profile.id, pbxHost: host.trim(), pbxPort: Number(port), transport, wsPath,
          registrationPolicy: 'single', registerIntervalSeconds: Number(profile.registerInterval),
          ...(seconds === 'peer' ? { waitForPeerHangup: true } : { callDurationSeconds: seconds }),
          measureRtp, warnRtp: measureRtp && warnRtp,
          ...(recordAudio && { recordAudio: true }),
          ...(repeatAudio && (audio.builtinAudio ? { builtinAudio: audio.builtinAudio } : { audioPath: audio.filePath })),
          ...getPbxSecuritySettings(transport, profile),
          ...getPbxNatSettings(profile),
          ...(outgoing && { targetNumber: destination }),
          ...(password && { authId: authId.trim() || extension, authPassword: password }),
        });
        setSavedId(id);
        setPassword('');
        setAuthId('');
      }
      await navigate({ to: '/flow/$id', params: { id }, search: { name } });
      onClose();
      useSettingsModal.getState().closeSettings();
    } catch {
      setError(id ? 'openError' : 'createError');
    } finally {
      setPending(false);
    }
  }

  return <Modal isOpen title={copy.setupTitle} onExit={pending ? undefined : onClose}
    className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] min-w-0 max-w-2xl scroll-pb-24 justify-start gap-4 overflow-y-auto rounded-xl p-4 pb-0 wrap-anywhere sm:rounded-xl sm:px-5 [&>div:first-child]:pr-6 [&>div:first-child>p]:select-text [&>div:first-child>p]:font-mono [&>div:first-child>p]:text-[13px] [&>div:first-child>p]:text-muted-foreground"
    description={`${label} · ${host}:${port}${wsPath ?? ''} · ${transport}`}>
    <form onSubmit={submit} autoComplete="off" aria-busy={pending}>
      {changed && !savedId && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {locale === 'ko' ? 'PBX 설정이 변경되었습니다. 통화 설정을 다시 열어 주세요.' : 'PBX settings changed. Reopen call setup to review the new settings.'}
        </p>
      )}
      <fieldset className="grid min-w-0 gap-3" disabled={pending || !!savedId}>
        <RadioGroup name="direction" aria-label={copy.direction} className="min-w-0 grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-sm"
          value={direction} onValueChange={value => setDirection(value === 'incoming' ? 'incoming' : 'outgoing')}>
          {(['outgoing', 'incoming'] as const).map(value => {
            const Icon = value === 'outgoing' ? PhoneOutgoing : PhoneIncoming;
            return (
              <label key={value} className="cursor-pointer">
                <RadioGroupItem className="peer sr-only" value={value} />
                <span className="flex min-h-8 items-center justify-center gap-2 rounded-md font-medium text-muted-foreground peer-data-[state=checked]:bg-card peer-data-[state=checked]:text-[var(--accent-text)] peer-data-[state=checked]:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                  <Icon className="size-4" aria-hidden="true" />{copy[value]}
                </span>
              </label>
            );
          })}
        </RadioGroup>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={copy.dn}>
            <Input name="extension" inputMode="numeric" required value={dn} onChange={event => setDn(event.target.value)} aria-invalid={badDn} aria-describedby={badDn ? 'dn-error' : undefined} />
          </Field>
          {outgoing && <Field label={copy.destination}>
            <Input name="targetNumber" required value={number} onChange={event => setNumber(event.target.value)} aria-invalid={badNumber} aria-describedby={badNumber ? 'destination-error' : undefined} />
          </Field>}
          {badDn && <p className="text-xs text-destructive sm:col-span-2" id="dn-error" aria-live="polite">{copy.dnInvalid}</p>}
          {badNumber && <p className="text-xs text-destructive sm:col-span-2" id="destination-error" aria-live="polite">{copy.destinationInvalid}</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={copy.authId}>
            <Input name="authId" placeholder={extension} autoCapitalize="none" spellCheck={false} value={authId} onChange={event => setAuthId(event.target.value)} />
          </Field>
          <Field label={copy.password}>
            <Input name="authPassword" type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} aria-invalid={needsPassword} aria-describedby="auth-hint" />
          </Field>
          <p id="auth-hint" className="text-xs leading-5 text-muted-foreground sm:col-span-2">
            {needsPassword && <span className="block text-destructive">{copy.passwordMissing}</span>}{copy.authHint}
          </p>
        </div>
        <div className="grid min-w-0 gap-3 border-y py-3 sm:grid-cols-2 sm:gap-4">
          <RadioGroup className="min-w-0 gap-2" name="duration" aria-labelledby="pbx-duration-label" value={duration} onValueChange={setDuration}>
            <span id="pbx-duration-label" className="operator-section-title">{copy.duration}</span>
            <div className="grid grid-cols-[repeat(4,minmax(0,1fr))_auto] gap-1 rounded-lg bg-muted p-1">
              {durations.map(([value, title]) => <label key={value} className="min-w-0 cursor-pointer">
                <RadioGroupItem className="peer sr-only" value={value} />
                <span className="flex min-h-8 items-center justify-center rounded-md px-1 text-center text-xs font-medium text-muted-foreground peer-data-[state=checked]:bg-card peer-data-[state=checked]:text-[var(--accent-text)] peer-data-[state=checked]:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring">{copy[title]}</span>
              </label>)}
            </div>
            {duration === 'custom' && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <label className="flex items-center gap-2 text-sm">{copy.durationSeconds}
                <Input type="number" name="callDurationSeconds" className="w-24 tabular-nums" min={1} max={86400} step={1} required
                  value={customSeconds} onChange={event => setCustomSeconds(event.target.value)}
                  aria-invalid={!!customSeconds && !validDuration} aria-describedby="duration-range" />
              </label>
              <span id="duration-range" className={`text-xs ${customSeconds && !validDuration ? 'text-destructive' : 'text-muted-foreground'}`}>{copy.durationRange}</span>
            </div>}
            <label className="flex min-h-7 cursor-pointer items-center gap-2 text-[13px] font-medium">
              <RadioGroupItem value="peer" />
              {copy.untilPeer}
            </label>
            {duration === 'peer' && <p className="pl-6 text-xs text-muted-foreground">{copy.peerHint}</p>}
            <p className="text-xs leading-5 text-muted-foreground" aria-live="polite">
              {duration === 'peer' ? (outgoing ? copy.peerOutbound : copy.peerInbound) : (outgoing ? copy.startOutbound : copy.startInbound)}
            </p>
          </RadioGroup>
          <fieldset className="min-w-0 space-y-2 text-[13px]">
            <legend className="operator-section-title">RTP · {locale === 'ko' ? '오디오' : 'Audio'}</legend>
            <label className="flex cursor-pointer items-center gap-2">
              <Checkbox checked={measureRtp} onCheckedChange={checked => {
                setMeasureRtp(checked);
                if (!checked) setRecordAudio(false);
              }} />
              {copy.measureRtp}
            </label>
            <label className="flex cursor-pointer items-center gap-2 has-disabled:cursor-default has-disabled:text-muted-foreground">
              <Checkbox disabled={!measureRtp} checked={measureRtp && warnRtp} onCheckedChange={setWarnRtp} />
              {copy.warnRtp}
            </label>
            <label className="flex cursor-pointer items-center gap-2 has-disabled:cursor-default has-disabled:text-muted-foreground">
              <Checkbox disabled={!measureRtp} checked={recordAudio} onCheckedChange={setRecordAudio} />
              {copy.recordAudio}
            </label>
            {recordAudio && <p className="text-xs leading-5 text-muted-foreground">{copy.recordHint}</p>}
            <label className="flex cursor-pointer items-center gap-2">
              <Checkbox checked={repeatAudio} onCheckedChange={setRepeatAudio} />
              {copy.repeatAudio}
            </label>
          </fieldset>
          {repeatAudio && <div className="min-w-0 rounded-lg border bg-muted/30 p-3 sm:col-span-2">
            <AudioSourcePicker data={{ command: 'PlayAudio', label: copy.repeatAudio, ...audio }} onUpdate={setAudio} />
            {!validAudio && <p className="mt-2 text-xs text-destructive">{messages.audioSource.required}</p>}
          </div>}
        </div>
        <Field label={copy.scenarioName}>
          <Input name="scenarioName" placeholder={defaultName} value={customName} onChange={event => setCustomName(event.target.value)} />
        </Field>
      </fieldset>
      <div className="sticky bottom-0 z-10 mt-3 flex flex-wrap items-center justify-end gap-2 border-t bg-card py-3">
        <p id="pbx-create-hint" className="mr-auto basis-full text-xs leading-5 text-muted-foreground sm:flex-1">
          {error ? <span role="alert" className="text-destructive">{copy[error]}</span> : createHint}
        </p>
        <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>{messages.settingsSip.addModal.cancelLabel}</Button>
        <Button type="submit" aria-describedby="pbx-create-hint" disabled={pending || !valid}>
          {savedId ? copy.open : copy.create}
          {pending ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
        </Button>
      </div>
    </form>
  </Modal>;
}
