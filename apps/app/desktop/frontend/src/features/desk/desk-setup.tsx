import { AudioLines, Clock3, Gauge, Network, Radio, Route, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { BUILTIN_AUDIO } from '@/features/scenario/builder/types/scenario';
import { PoolPerformanceFields } from '@/features/scenario/builder/components/properties/pool-performance-fields';
import { GroupRoute } from './groups';
import type { Setup } from './plan';

function MetricInput({
  label,
  value,
  unit,
  onChange,
  min = 1,
  max,
}: {
  label: string;
  value: string;
  unit: string;
  onChange: (v: string) => void;
  min?: number;
  max: number;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
      {label}
      <span className="relative">
        <Input
          aria-label={label}
          type="number"
          min={min}
          max={max}
          step={1}
          className="h-9 bg-background/50 pr-14 font-mono text-[14px] text-foreground tabular-nums"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[11px]">{unit}</span>
      </span>
    </label>
  );
}

type Props = {
  plan: Setup;
  profile?: PbxInstanceSettings;
  profiles: PbxInstanceSettings[];
  patch: (change: Partial<Setup>) => void;
  disabled: boolean;
};

export function DeskSetup({ plan, profile, profiles, patch, disabled }: Props) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const registration = plan.mode === 'register';
  const listen = !registration && plan.match.mode === 'listen';
  const single = plan.mode === 'basic';
  const duration = plan.load.loadPlan?.durationSeconds;
  const seconds = ko ? '초' : 'sec';
  const title =
    'flex items-center gap-2 text-[15px] font-semibold tracking-tight [&>svg]:size-4 [&>svg]:text-[var(--accent-text)]';
  return (
    <div className="grid min-w-0 items-start gap-4 @min-[65rem]/desk:grid-cols-[minmax(0,1.15fr)_minmax(26rem,1fr)]">
      <div className="operator-panel overflow-hidden">
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={title}>
              <Route aria-hidden />
              {registration ? (ko ? '등록 대상' : 'Registration target') : ko ? '통화 경로' : 'Call route'}
            </h2>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Network className="size-3.5" aria-hidden />
              {registration ? 'REGISTER' : listen ? 'PBX → UAS' : plan.match.mode === 'external' ? 'UAC → PBX' : 'UAC → PBX → UAS'}
            </span>
          </div>
          <GroupRoute
            caller={plan.caller}
            receiver={plan.receiver}
            match={plan.match}
            profile={profile}
            profiles={profiles}
            onProfile={(profileId) => patch({ profileId })}
            onCaller={(caller) => patch({ caller })}
            onReceiver={(receiver) => patch({ receiver })}
            onMatch={(match) => patch({ match })}
            registrationOnly={registration}
            disabled={disabled}
          />
        </div>
        {!registration && (
          <section className="space-y-4 border-t bg-muted/25 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={title}>
                <AudioLines aria-hidden />
                {ko ? '통화 및 미디어' : 'Call and media'}
              </h2>
              <label className="flex items-center gap-2 text-xs font-medium">
                {ko ? 'RTP 수신 감시' : 'Monitor RX RTP'}
                <Switch checked={plan.measure} onCheckedChange={(measure) => patch({ measure })} />
              </label>
            </div>
            <div className="grid grid-cols-1 gap-3 @min-[32rem]/desk:grid-cols-2">
              {!listen && <MetricInput
                label={ko ? '응답 후 통화 유지' : 'Hold after answer'}
                value={plan.hold}
                onChange={(hold) => patch({ hold })}
                max={86400}
                unit={seconds}
              />}
              {!single && !listen && (
                <MetricInput
                  label={ko ? '단말 재발신 대기' : 'DN cooldown'}
                  value={plan.cooldown}
                  min={0}
                  max={86400}
                  onChange={(cooldown) => patch({ cooldown })}
                  unit={seconds}
                />
              )}
              <div className="grid min-w-0 gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{ko ? '반복 송출 음원' : 'Looped audio'}</span>
                <Select value={plan.audio} onValueChange={(v) => patch({ audio: v as Setup['audio'] })}>
                  <SelectTrigger aria-label={ko ? '반복 송출 음원' : 'Looped audio'} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BUILTIN_AUDIO.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {messages.audioSource.voices[v.id]}
                      </SelectItem>
                    ))}
                    <SelectItem value="silent">{ko ? '송출 안 함' : 'No playback'}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid min-w-0 gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{ko ? '제안 코덱' : 'Offered codecs'}</span>
                <Select value={plan.codec} onValueChange={(v) => patch({ codec: v as Setup['codec'] })}>
                  <SelectTrigger aria-label={ko ? '제안 코덱' : 'Offered codecs'} className="w-full font-mono">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="both">PCMU · PCMA</SelectItem>
                    <SelectItem value="PCMU">PCMU</SelectItem>
                    <SelectItem value="PCMA">PCMA</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </section>
        )}
      </div>
      <section className="operator-panel min-w-0 space-y-4 p-5">
        {listen ? (
          <div className="space-y-3">
            <h2 className={title}><Radio aria-hidden />{ko ? 'UAS 수신 대기' : 'UAS listener'}</h2>
            <p className="font-mono text-sm font-semibold text-[var(--accent-text)]">REGISTER → Incoming → Answer → BYE</p>
            <p className="text-[13px] leading-5 text-muted-foreground">{ko
              ? '착신 단말만 등록합니다. 외부 SIPp나 교환기에서 전화를 걸면 응답하고, 통화가 끝나면 다시 대기합니다.'
              : 'Only receivers register. They answer external SIPp or PBX calls and listen again after hangup.'}</p>
          </div>
        ) : single || registration ? (
          <>
            <h2 className={title}>
              <Radio aria-hidden />
              {registration ? (ko ? '등록 유지' : 'Keep registrations') : ko ? '단일 통화' : 'Single call'}
            </h2>
            {registration && (
              <MetricInput
                label={ko ? '등록 유지 시간' : 'Registration duration'}
                value={plan.hold}
                max={259200}
                onChange={(hold) => patch({ hold })}
                unit={seconds}
              />
            )}
            <p className="text-[13px] leading-5 text-muted-foreground">
              {registration
                ? ko
                  ? '발신 없이 등록을 갱신합니다. 시험이 끝나면 등록을 해제합니다.'
                  : 'Refreshes registration without calling. Unregisters when the test ends.'
                : ko
                  ? '선택한 단말을 등록하고 한 통만 발신합니다. 응답 후 설정한 시간만큼 유지한 뒤 종료합니다.'
                  : 'Registers the selected phones and places one call. Hold time starts at answer.'}
            </p>
          </>
        ) : (
          <>
            <PoolPerformanceFields
              data={plan.load}
              disabled={disabled}
              onUpdate={(change) => patch({ load: { ...plan.load, ...change } })}
            />
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Clock3 aria-hidden className="size-3.5 text-muted-foreground" />
              <span className="mr-1 text-muted-foreground">{ko ? '발신 시간' : 'Dial window'}</span>
              {[
                [600, ko ? '10분' : '10m'],
                [3600, ko ? '1시간' : '1h'],
                [28800, ko ? '8시간' : '8h'],
                [86400, ko ? '24시간' : '24h'],
              ].map(([time, label]) => (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  key={time}
                  aria-pressed={duration === time}
                  className="rounded-md font-medium aria-pressed:border-primary/40 aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]"
                  onClick={() =>
                    patch({ load: { ...plan.load, loadPlan: { ...plan.load.loadPlan, durationSeconds: Number(time) } } })
                  }
                >
                  {label}
                </Button>
              ))}
            </div>
          </>
        )}
        <div className="grid items-end gap-3 border-t pt-4 @min-[32rem]/desk:grid-cols-2">
          <MetricInput
            label={ko ? '그룹별 등록 속도' : 'Registration rate per group'}
            value={plan.registerCps}
            max={1000}
            unit="REG/s"
            onChange={(registerCps) => patch({ registerCps })}
          />
          <div className="flex min-h-9 items-center gap-2 text-xs leading-4 text-muted-foreground">
            {registration ? (
              <Timer aria-hidden className="size-4 shrink-0" />
            ) : (
              <Gauge aria-hidden className="size-4 shrink-0" />
            )}
            {registration
              ? ko
                ? '최대 72시간'
                : 'Up to 72 hours'
              : listen ? (ko ? '종료할 때까지 반복 수신' : 'Listen until stopped')
              : ko
                ? plan.match.mode === 'external' ? '발신 단말 등록 후 발신' : 'UAS 등록 → UAC 등록 → 발신'
                : plan.match.mode === 'external' ? 'Register callers before dialing' : 'Register UAS → Register UAC → Dial'}
          </div>
        </div>
      </section>
    </div>
  );
}
