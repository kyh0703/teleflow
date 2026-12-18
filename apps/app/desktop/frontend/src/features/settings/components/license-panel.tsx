import { SettingsLink } from './settings-link';
import { Browser } from '@wailsio/runtime';
import { ArrowRight, KeyRound, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/provider';
import { ActivateTrial, GetLicenseStatus, InstallLicense } from '../../../../bindings/teleflow/apps/app/desktop/app';
import type { Status } from '../../../../bindings/teleflow/internal/app/entitlement/models';

const copy = {
  ko: {
    title: '라이선스', checking: '확인 중…', refresh: '다시 확인', pbx: 'PBX 설정',
    states: { development: '개발 빌드', free: '로컬 점검', pro: 'Pro', trial: 'Pro 체험 중', expired: '체험 종료', invalid: '인증 실패', unavailable: '확인 불가' },
    dev: '개발 빌드는 라이선스 검사 없이 실행됩니다.', paid: '이 버전은 오프라인에서도 사용할 수 있습니다.',
    local: '기본 SIP 점검과 저장한 결과는 라이선스 없이도 볼 수 있습니다.',
    trial: '처음 활성화한 시점부터 7일간 Pro를 이용합니다. 코드 재발급으로 기간이 늘어나지 않습니다. 체험 중에는 인터넷 연결이 필요합니다.',
    until: '체험 만료', online: '외부 PBX 테스트를 시작할 때 서버에서 체험 기간을 확인합니다.',
    get: '7일 체험 코드 받기', code: '체험 코드', start: '체험 시작', install: '라이선스 파일 가져오기',
    lookup: '라이선스 상태를 확인하지 못했습니다. 연결을 확인하고 다시 시도하세요.',
    issue: '체험 코드가 올바르지 않거나 이미 사용했습니다. 메일에서 30분 이내에 받은 새 코드를 확인하세요.',
    save: '체험 정보를 저장하지 못했습니다. 설정 폴더의 쓰기 권한을 확인하세요.',
    file: '이 버전에 유효한 .tfl 파일과 설정 폴더의 쓰기 권한을 확인하세요.',
    size: '64 KB 이하의 .tfl 파일을 선택하세요.', external: '체험 페이지를 열지 못했습니다.',
    expired: '7일 체험이 끝났습니다. 저장한 시나리오와 결과는 그대로 남아 있습니다.',
  },
  en: {
    title: 'License', checking: 'Checking…', refresh: 'Check again', pbx: 'PBX settings',
    states: { development: 'Development build', free: 'Local checks', pro: 'Pro', trial: 'Pro trial', expired: 'Trial ended', invalid: 'Invalid license', unavailable: 'Unavailable' },
    dev: 'Development builds run without a license check.', paid: 'This release works offline.',
    local: 'Built-in local checks and saved results are available without a license.',
    trial: 'The 7-day trial starts at first activation. A replacement code does not extend it. Trial runs require an internet connection.',
    until: 'Trial ends', online: 'TeleFlow checks the trial with the server before starting a PBX test.',
    get: 'Get a 7-day trial code', code: 'Trial code', start: 'Start trial', install: 'Import license file',
    lookup: 'Could not check your license. Check your connection and try again.',
    issue: 'Invalid or used code. Enter a new code from an email received in the last 30 minutes.',
    save: 'Could not save the trial. Check permissions on the settings folder.',
    file: 'Check that the .tfl file covers this release and the settings folder is writable.',
    size: 'Select a .tfl file no larger than 64 KB.', external: 'Could not open the trial page.',
    expired: 'The 7-day trial has ended. Your saved scenarios and results are still available.',
  },
};

type Problem = 'lookup' | 'issue' | 'save' | 'file' | 'size' | 'external';

export function LicensePanel() {
  const { locale } = useI18n();
  const text = copy[locale];
  const [problem, setProblem] = useState<Problem>();
  const [code, setCode] = useState('');
  const statusKey = ['license', 'status'] as const;
  const statusQuery = useQuery({
    queryKey: statusKey,
    queryFn: () => GetLicenseStatus(),
    staleTime: 30_000,
  }, queryClient);
  const status = statusQuery.data;
  const activateTrial = useMutation({
    mutationFn: (value: string) => ActivateTrial(value),
  }, queryClient);
  const installLicense = useMutation({
    mutationFn: (text: string) => InstallLicense(text),
  }, queryClient);
  const pending = statusQuery.isPending || activateTrial.isPending || installLicense.isPending;

  async function activate() {
    setProblem(undefined);
    try {
      const result = await activateTrial.mutateAsync(code.trim());
      if (result.state === 'invalid') setProblem('issue');
      else if (result.state === 'unavailable') setProblem('lookup');
      else {
        setCode('');
        queryClient.setQueryData(statusKey, result);
      }
    } catch {
      setProblem('save');
    }
  }

  async function install(file: File) {
    if (file.size > 65536) { setProblem('size'); return; }
    setProblem(undefined);
    try {
      await installLicense.mutateAsync(await file.text());
      await statusQuery.refetch();
    } catch {
      setProblem('file');
    }
  }

  const state = status?.state;
  const paid = state === 'pro';
  const trial = state === 'trial';
  const portal = status?.portalUrl;
  const issue = problem ?? (state === 'unavailable' || statusQuery.isError ? 'lookup' : undefined);
  return <section id="license" aria-labelledby="license-heading" aria-busy={pending} className="operator-panel min-w-0 space-y-2.5 p-4">
    <header className="flex flex-wrap items-center gap-2">
      <h2 id="license-heading" className="operator-section-title flex items-center gap-2">
        <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
        {text.title}
      </h2>
      <span role="status" className="rounded-md bg-muted px-2 py-1 text-xs font-medium">
        {pending ? text.checking : state && text.states[state as keyof typeof text.states]}
      </span>
      <Button className="ml-auto" size="sm" variant="ghost" disabled={pending} onClick={() => { setProblem(undefined); void statusQuery.refetch(); }}>
        <RefreshCw aria-hidden="true" />{text.refresh}
      </Button>
    </header>
    {status && <p className="text-[13px] leading-5 text-muted-foreground">
      {state === 'development' ? text.dev : paid ? text.paid : trial ? text.online : state === 'expired' ? text.expired : text.local}
      {status.expiresAt && <span className="block text-foreground tabular-nums">{text.until}: <time dateTime={status.expiresAt}>{new Date(status.expiresAt).toLocaleString(locale)}</time></span>}
    </p>}
    {portal && !paid && !trial && state !== 'expired' && <div className="space-y-2 border-t pt-2.5">
      <p className="text-[13px] leading-5 text-muted-foreground">{text.trial}</p>
      <form className="flex max-w-2xl flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); if (!pending && code.trim()) void activate(); }}>
        <Button type="button" size="sm" variant="outline" onClick={() => Browser.OpenURL(portal).catch(() => setProblem('external'))}>{text.get}</Button>
        <Input type="password" autoComplete="one-time-code" aria-label={text.code} placeholder={text.code} className="h-8 min-w-36 flex-1" value={code} onChange={event => setCode(event.target.value)} disabled={pending} />
        <Button size="sm" type="submit" disabled={pending || !code.trim()}>{text.start}</Button>
      </form>
    </div>}
    {issue && <p role="alert" className="text-[13px] text-destructive">{text[issue]}</p>}
    {status && state !== 'development' && <div className="flex flex-wrap items-center gap-3">
      {(paid || trial) && <Button asChild size="sm"><SettingsLink section="pbx">{text.pbx}<ArrowRight aria-hidden="true" /></SettingsLink></Button>}
      <label className="cursor-pointer rounded text-[13px] font-medium text-[var(--accent-text)] hover:underline focus-within:ring-2 focus-within:ring-ring">
        {text.install}
        <Input type="file" accept=".tfl" className="sr-only" disabled={pending} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void install(file);
        }} />
      </label>
    </div>}
  </section>;
}
