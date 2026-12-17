import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { System } from '@wailsio/runtime';
import { FileArchive, Paperclip } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { logApi, type Recording } from '../api';

const copy = {
  en: {
    title: 'Incident ZIP', attach: 'Choose incident attachments', save: 'Save ZIP', saving: 'Saving…',
    contents: 'Offline SIP flow, masked SIP and SDP, RTP graphs, codecs, registration, failover, termination and diagnosis. Numbers, IPs and Call-IDs remain visible.',
    default: 'No recordings or packet capture by default.',
    warning: 'Attachments are unmasked. Audio and packet captures can contain conversations, credentials and unrelated traffic. Share only with trusted recipients.',
    audio: 'WAV recordings', pcap: 'Choose a local PCAP or PCAPNG when saving',
    picker: 'The entire file is included. TeleFlow cannot verify that it belongs to this run.',
    browser: 'Open this saved run in the TeleFlow desktop app and choose Incident ZIP to save the bundle or attach files.',
    copy: 'Copy run ID', copied: 'Run ID copied', copyFailed: 'Select and copy the run ID above.',
    failed: 'Could not save the ZIP. Check the attachments and choose a new file name.',
  },
  ko: {
    title: '장애 증거 ZIP', attach: '장애 증거 첨부 파일 선택', save: 'ZIP 저장', saving: '저장 중…',
    contents: '오프라인으로 볼 수 있는 SIP 흐름도, 마스킹한 SIP 원문과 SDP, RTP 그래프, 코덱, 등록·DR 전환, 종료 사유와 진단을 담습니다. 번호, IP, Call-ID는 그대로 표시됩니다.',
    default: '기본 내보내기에는 녹음과 패킷 캡처가 포함되지 않습니다.',
    warning: '첨부 파일은 마스킹하지 않습니다. 대화, 인증 정보, 다른 통화의 패킷이 포함될 수 있으니 신뢰하는 사람에게만 공유하세요.',
    audio: 'WAV 녹음', pcap: '저장할 때 로컬 PCAP 또는 PCAPNG 선택',
    picker: '파일 전체를 첨부합니다. 이 실행에서 캡처한 파일인지 직접 확인하세요.',
    browser: 'TeleFlow 데스크톱 앱에서 이 실행 기록을 열고 장애 증거 ZIP을 선택하면 파일을 첨부하거나 저장할 수 있습니다.',
    copy: '실행 ID 복사', copied: '실행 ID를 복사했습니다.', copyFailed: '위의 실행 ID를 선택해 복사하세요.',
    failed: 'ZIP을 저장하지 못했습니다. 첨부 파일을 확인하고 새 파일 이름을 선택하세요.',
  },
};

export function IncidentExport({ runId, recordings }: { runId: string; recordings?: Recording[] }) {
  const { locale, messages } = useI18n();
  const text = copy[locale];
  const desktop = System.IsDesktop();
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: ({ ids, pcap }: { ids: string[]; pcap: boolean }) => logApi.exportIncident(runId, ids, pcap, locale),
    onSuccess: path => {
      setOpen(false);
      if (path) toast.success(messages.runLogs.exported.replace('{path}', path));
    },
    onError: () => toast.error(text.failed),
  }, queryClient);
  const copyID = useMutation({
    mutationFn: () => navigator.clipboard.writeText(runId),
    onSuccess: () => toast.success(text.copied),
  }, queryClient);

  return <Dialog open={open} onOpenChange={setOpen}>
    <div className="ml-auto flex shrink-0 items-center gap-0.5 text-xs">
      <Button size="sm" className="text-xs" variant="outline" title={`${text.contents} ${text.default}`} disabled={save.isPending}
        onClick={() => desktop ? save.mutate({ ids: [], pcap: false }) : setOpen(true)}>
        <FileArchive aria-hidden="true" />{save.isPending ? text.saving : text.title}
      </Button>
      {desktop && <Button size="icon-sm" variant="ghost" aria-label={text.attach} title={text.attach} aria-haspopup="dialog"
        disabled={save.isPending} onClick={() => setOpen(true)}><Paperclip aria-hidden="true" /></Button>}
    </div>
    <DialogContent className="max-h-[90vh] max-w-[min(30rem,94vw)] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{text.title}</DialogTitle>
        <DialogDescription>{text.contents} {text.default}</DialogDescription>
      </DialogHeader>
      {desktop ? <form className="space-y-4 text-sm" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        save.mutate({ ids: data.getAll('wav').map(String), pcap: data.has('pcap') });
      }}>
        <p className="rounded-md bg-amber-500/10 p-3 text-xs leading-5 text-amber-900 dark:text-amber-200">{text.warning}</p>
        {recordings && recordings.length > 0 && <fieldset className="min-w-0 space-y-1" disabled={save.isPending}>
          <legend className="font-medium">{text.audio}</legend>
          <div className="max-h-44 overflow-auto">
            {recordings.map(item => <label key={item.id} className="flex cursor-pointer items-start gap-2 py-1.5 text-xs wrap-anywhere">
              <Checkbox name="wav" value={item.id} disabled={!item.url || save.isPending} />
              {redactSip(item.instanceLabel || item.instanceId)} · {new Date(item.startedAt).toLocaleTimeString(locale)} · {redactSip(item.sipCallId)}
            </label>)}
          </div>
        </fieldset>}
        <div className="space-y-1">
          <label className="flex cursor-pointer items-center gap-2 font-medium"><Checkbox name="pcap" disabled={save.isPending} />{text.pcap}</label>
          <p className="pl-6 text-xs text-muted-foreground">{text.picker}</p>
        </div>
        <DialogFooter><Button type="submit" disabled={save.isPending}>{save.isPending ? text.saving : text.save}</Button></DialogFooter>
      </form> : <>
        <p className="text-sm">{text.browser}</p>
        <code className="select-all rounded-md bg-muted p-2 text-xs wrap-anywhere">{runId}</code>
        {copyID.isError && <p role="alert" className="text-xs text-destructive">{text.copyFailed}</p>}
        <DialogFooter><Button disabled={copyID.isPending} onClick={() => copyID.mutate()}>{text.copy}</Button></DialogFooter>
      </>}
    </DialogContent>
  </Dialog>;
}
