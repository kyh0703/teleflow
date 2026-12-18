import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import {
  GetMonitorAlertSettings,
  SaveMonitorAlertSettings,
  TestMonitorAlert,
} from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';

const copy = {
  en: {
    title: 'Webhook alerts', off: 'Off', on: 'On', loading: 'Checking settings…', retry: 'Retry',
    summary: 'Send only the issue type and UTC time for failed scheduled checks, SIP registration issues, media problems and PBX failover.',
    privacy: 'Use a public HTTPS URL on port 443. The URL stays in a local settings file and is never shown again.',
    provider: 'Destination', generic: 'Generic HTTPS', url: 'Webhook URL', saved: 'Enter a new URL to replace the saved one',
    enable: 'Enable alerts', replace: 'Replace URL', test: 'Send test', disable: 'Disable and remove URL',
    testing: 'Sending test…', saving: 'Saving…', sent: 'The webhook accepted the test alert.',
    loadError: 'Could not read the settings. Retry or remove the saved URL.',
    saveError: 'Could not save. Check the provider, HTTPS URL and settings folder permissions.',
    disableError: 'Could not remove the URL. Check the settings folder permissions.',
    testError: 'Test failed. Check the URL and network, then try again in a minute.',
  },
  ko: {
    title: '웹훅 알림', off: '꺼짐', on: '켜짐', loading: '설정 확인 중…', retry: '다시 시도',
    summary: '예약 점검 실패, SIP 등록 오류, 미디어 문제, PBX 전환이 발생하면 문제 유형과 발생 시각(UTC)만 보냅니다.',
    privacy: '공개 HTTPS 주소(443 포트)를 사용하세요. 주소는 이 기기의 설정 파일에 저장하며 다시 표시하지 않습니다.',
    provider: '수신 서비스', generic: '일반 HTTPS', url: '웹훅 URL', saved: '저장된 주소를 바꾸려면 새 URL을 입력하세요',
    enable: '알림 켜기', replace: 'URL 변경', test: '테스트 전송', disable: '알림 끄고 URL 삭제',
    testing: '테스트 전송 중…', saving: '저장 중…', sent: '웹훅이 테스트 알림을 받았습니다.',
    loadError: '설정을 읽지 못했습니다. 다시 시도하거나 저장된 URL을 삭제하세요.',
    saveError: '저장하지 못했습니다. 수신 서비스, HTTPS 주소, 설정 폴더 권한을 확인하세요.',
    disableError: 'URL을 삭제하지 못했습니다. 설정 폴더 권한을 확인하세요.',
    testError: '테스트 전송에 실패했습니다. URL과 네트워크를 확인하고 1분 뒤에 다시 시도하세요.',
  },
};

const settingsKey = ['monitor-alerts', 'settings'] as const;
type Action = 'save' | 'disable' | 'test';

export function MonitorAlertSettings() {
  const { locale } = useI18n();
  const text = copy[locale];
  const input = useRef<HTMLInputElement>(null);
  const [hasURL, setHasURL] = useState(false);
  const [selection, setSelection] = useState<string>();
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: async () => {
      const { enabled, provider } = await GetMonitorAlertSettings();
      return { enabled, provider };
    },
    gcTime: 0,
  }, queryClient);
  const saved = settings.data;
  const provider = selection ?? (saved?.provider || 'slack');
  const action = useMutation({
    mutationFn: async (command: Action) => {
      try {
        if (command === 'test') {
          await TestMonitorAlert();
          return;
        }
        const { enabled, provider: next } = command === 'save'
          ? await SaveMonitorAlertSettings(true, provider, input.current?.value.trim() ?? '')
          : await SaveMonitorAlertSettings(false, '', '');
        return { enabled, provider: next };
      } catch {
        throw new Error('Webhook settings operation failed');
      }
    },
    onSuccess: result => {
      if (!result) return;
      if (input.current) input.current.value = '';
      setHasURL(false);
      setSelection(undefined);
      queryClient.setQueryData(settingsKey, result);
    },
  }, queryClient);
  const busy = settings.isFetching || action.isPending;
  const providers: Record<string, string> = { slack: 'Slack', teams: 'Microsoft Teams Workflows', generic: text.generic };
  const error = action.isError ? action.variables === 'test' ? text.testError : action.variables === 'disable' ? text.disableError : text.saveError
    : settings.isError ? text.loadError : undefined;

  return <section aria-labelledby="monitor-alert-title" aria-busy={busy} className="space-y-3 rounded-xl border bg-card p-5">
    <header className="flex flex-wrap items-center gap-3">
      <h2 id="monitor-alert-title" className="text-base font-semibold">{text.title}</h2>
      <span role="status" className="text-sm font-medium">
        {settings.isFetching ? text.loading : saved?.enabled ? `${text.on} · ${providers[saved.provider]}` : saved && text.off}
      </span>
    </header>
    <p className="text-[13px] leading-5 text-muted-foreground">{text.summary}<br />{text.privacy}</p>
    {saved && <form className="flex flex-wrap items-end gap-3" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      if (hasURL && !busy) action.mutate('save');
    }}>
      <label className="grid min-w-0 gap-1 text-[13px] font-medium">
        {text.provider}
        <SelectField className="min-w-0 bg-background px-2" aria-label={text.provider} value={provider} disabled={busy} onValueChange={value => {
          setSelection(value);
          action.reset();
        }}>
          {Object.entries(providers).map(([value, name]) => <SelectOption key={value} value={value}>{name}</SelectOption>)}
        </SelectField>
      </label>
      <label className="grid min-w-44 flex-1 gap-1 text-[13px] font-medium">
        {text.url}
        <Input ref={input} type="password" inputMode="url" autoComplete="one-time-code" spellCheck={false} maxLength={4096}
          placeholder={saved.enabled ? text.saved : 'https://'} disabled={busy} required onChange={event => {
            setHasURL(!!event.target.value.trim());
            action.reset();
          }} />
      </label>
      <Button type="submit" disabled={!hasURL || busy}>{saved.enabled ? text.replace : text.enable}</Button>
    </form>}
    {(saved?.enabled || settings.isError) && <div className="flex flex-wrap items-center gap-2">
      {settings.isError && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void settings.refetch()}>{text.retry}</Button>}
      {saved?.enabled && <Button type="button" variant="outline" size="sm" disabled={busy || hasURL || provider !== saved.provider} onClick={() => action.mutate('test')}>{text.test}</Button>}
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => action.mutate('disable')}>{text.disable}</Button>
    </div>}
    {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
    {action.isPending && <p role="status" className="text-[13px]">{action.variables === 'test' ? text.testing : text.saving}</p>}
    {action.isSuccess && action.variables === 'test' && <p role="status" className="text-[13px]">{text.sent}</p>}
  </section>;
}
