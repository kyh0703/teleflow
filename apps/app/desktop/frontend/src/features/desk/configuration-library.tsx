import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { System } from '@wailsio/runtime';
import { Copy, Download, Ellipsis, FolderOpen, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { showTextInputModal } from '@/components/modal/text-input-modal';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { SaveDeskConfiguration } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { decodeShare, encodeShare, MAX_CONFIG_BYTES, readBook, summarize, writeBook, type Configuration } from './configurations';

async function exportSetup(item: Configuration) {
  const json = encodeShare(item);
  if ((await System.Environment()).PlatformInfo.mode !== 'server') return Boolean(await SaveDeskConfiguration(json));
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'teleflow-test.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

function snapshot() {
  try { return readBook(); } catch { return undefined; }
}

export function useConfigurations() {
  const ko = useI18n().locale === 'ko';
  const [book, setBook] = useState(snapshot);
  const [current, setCurrent] = useState('');
  const entries = book?.entries ?? [];
  const commit = (next: Configuration[]) => {
    try {
      if (!book) throw new Error('storage');
      setBook(writeBook(book.raw, next));
      return true;
    } catch (error) {
      if (error instanceof Error && error.message === 'conflict') {
        setBook(snapshot());
        toast.error(ko ? '다른 창에서 구성을 변경했습니다. 목록을 확인하고 다시 저장하세요.' : 'Configurations changed in another window. Review the list before saving.');
      } else toast.error(ko ? '구성을 저장하지 못했습니다. 저장 공간을 확인하세요.' : 'Unable to save. Check local storage.');
      return false;
    }
  };
  async function save(item: Configuration, replace = '', action: 'save' | 'copy' | 'import' | 'rename' = 'save') {
    const linked = item.kind === 'flow' && item.sources.some(source => !source.flow);
    const title = action === 'copy' ? (ko ? '시험 구성 복제' : 'Duplicate configuration') : action === 'import' ? (ko ? '시험 구성 가져오기' : 'Import configuration') : action === 'rename' ? (ko ? '구성 이름 변경' : 'Rename configuration') : (ko ? '시험 구성 저장' : 'Save configuration');
    const description = linked
      ? (ko ? '개인 음원·DTMF·사용자 헤더가 있는 흐름은 원본을 참조합니다. 원본이 있는 작업공간에서 사용하세요.' : 'Flows with private media, DTMF or headers require their original scenario in this workspace.')
      : action === 'import' ? (ko ? '가져온 뒤 PBX를 다시 선택하세요. 자동으로 실행되지 않습니다.' : 'Select a PBX after import. Nothing runs automatically.')
      : (ko ? '이 기기의 현재 작업공간에 저장합니다. REGISTER 계정은 프로파일에 두고 여기에는 인증 사용 여부만 저장합니다.' : 'Save on this device in the active workspace. REGISTER accounts stay in the profile; only the auth choice is saved here.');
    const titleInput = await showTextInputModal({ title, description, defaultValue: action === 'copy' ? `${item.name} ${ko ? '복사본' : 'copy'}` : replace || item.name,
      confirmLabel: ko ? '저장' : 'Save', cancelLabel: ko ? '취소' : 'Cancel' });
    const name = titleInput?.trim();
    if (!name) return;
    if (name.length > 160 || entries.some(e => e.name === name && name !== replace)) {
      toast.error(ko ? '중복되지 않는 160자 이내의 이름을 사용하세요.' : 'Use a unique name of at most 160 characters.');
      return;
    }
    const updated = { ...item, name };
    if (!commit([updated, ...entries.filter(e => e.name !== replace)])) return;
    if (action === 'save' || current === replace && replace) setCurrent(name);
    toast.success(ko ? `${name} 저장됨` : `Saved ${name}`);
    return updated;
  }
  async function remove(item: Configuration) {
    if (!await showConfirmModal(ko ? `‘${item.name}’ 시험 구성을 삭제할까요? 원본 시나리오와 실행 로그는 유지됩니다.` : `Delete “${item.name}”? Scenarios and logs are kept.`)) return;
    if (commit(entries.filter(e => e.name !== item.name)) && item.name === current) setCurrent('');
  }
  return { entries, current, setCurrent, save, remove, unreadable: !book };
}

export function ConfigurationLibrary({ library, onSelect, onNew }: {
  library: ReturnType<typeof useConfigurations>;
  onSelect: (item: Configuration) => void;
  onNew: () => void;
}) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const input = useRef<HTMLInputElement>(null);
  const download = useMutation({ mutationFn: exportSetup, onError: () => toast.error(ko ? '내보내지 못했습니다.' : 'Could not export.'),
    onSuccess: ok => { if (ok) toast.success(ko ? '시험 구성 내보내기 완료' : 'Configuration exported'); } });
  async function read(file: File) {
    try {
      if (file.size > MAX_CONFIG_BYTES) throw new Error('size');
      const item = decodeShare(await file.text());
      const saved = await library.save(item, '', 'import');
      if (saved) onSelect(saved);
    } catch { toast.error(ko ? '2MB 이하의 TeleFlow 시험 구성 JSON을 선택하세요.' : 'Choose a valid TeleFlow test JSON file up to 2 MB.'); }
  }
  return <div className="grid min-w-0 gap-2 border-b pb-3">
    <div className="flex items-center gap-1">
      <h2 className="mr-auto flex items-center gap-2 text-sm font-semibold"><FolderOpen className="size-4" />{ko ? '시험 구성' : 'Configurations'}</h2>
      <Input ref={input} type="file" accept="application/json,.json" className="hidden" onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (file) void read(file);
      }} />
      <Button variant="ghost" size="icon-sm" aria-label={ko ? '구성 가져오기' : 'Import configuration'} title={ko ? '구성 가져오기' : 'Import configuration'} onClick={() => input.current?.click()}><Upload /></Button>
      <Button size="sm" variant="secondary" className="text-xs" onClick={onNew}><Plus />{ko ? '새 시험' : 'New'}</Button>
    </div>
    {library.unreadable && <p role="alert" className="text-xs text-destructive">{ko ? '저장한 구성을 읽을 수 없습니다.' : 'Cannot read local configurations.'}</p>}
    {!library.entries.length ? <p className="px-1 text-xs leading-5 text-muted-foreground">{ko ? '아래에서 흐름을 선택해 첫 구성을 저장하세요.' : 'Choose a flow below to save your first test.'}</p>
      : <div className="grid min-w-0 gap-1 overflow-y-auto max-h-52 @min-[50rem]/desk:max-h-[30dvh]">
        {library.entries.map(item => {
          const stats = summarize(item);
          return <div key={item.name} className={cn('flex min-w-0 items-center rounded-lg pr-1', library.current === item.name ? 'operator-selection' : 'hover:bg-muted')}>
            <Button variant="ghost" size="custom" className="grid min-w-0 flex-1 justify-stretch gap-1 px-3 py-2.5 text-left hover:bg-transparent hover:text-current dark:hover:bg-transparent" aria-pressed={item.name === library.current} onClick={() => onSelect(item)}>
              <span className="truncate text-[13px] font-semibold">{item.name}</span>
              <span className="truncate text-[11px] opacity-80">DN {stats.dns}{stats.cps ? ` · ${stats.cps} CPS · ${ko ? '동시' : 'Max'} ${stats.concurrency}` : item.kind === 'quick' && item.plan.mode === 'register' ? ' · REGISTER' : ' · UAS'}</span>
            </Button>
            <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={`${item.name} · ${ko ? '구성 관리' : 'Manage'}`}><Ellipsis /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void library.save(item, item.name, 'rename')}><Pencil />{ko ? '이름 변경' : 'Rename'}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void library.save(item, '', 'copy').then(copy => { if (copy) onSelect(copy); })}><Copy />{ko ? '복제' : 'Duplicate'}</DropdownMenuItem>
                <DropdownMenuItem disabled={download.isPending} onSelect={() => download.mutate(item)}><Download />{ko ? 'JSON 내보내기' : 'Export JSON'}</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => void library.remove(item)}><Trash2 />{ko ? '삭제' : 'Delete'}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>;
        })}
      </div>}
  </div>;
}
