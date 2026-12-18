import { Activity, Network, Pencil, Plus, Search, Server, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/lib/i18n/provider';
import { getPbxPort, getPbxWebSocketPath } from '../pbx-profile';
import { createPbxSettingsSchema } from '../pbx-settings-schema';
import { isSingleRegistration } from '../pbx-redundancy';
import { probePbxConnection, showPbxCheckToast } from '../pbx-probe';
import { usePbxInstances, type PbxInstanceSettings } from '../store/app-settings-store';
import { usePbxCatalog } from '../store/pbx-catalog';
import { showPbxSettingsModal } from './pbx-settings-modal';

const profileCopy = {
  en: {
    empty: 'Add a PBX address to prepare a call test.',
    shared: 'Changes to PBX profiles apply to everyone in this workspace. Sign-in credentials are not shared.',
    loading: 'Loading workspace PBX profiles…',
    loadingFailed: 'Could not load the workspace PBX profiles. Changes are disabled until the list is available.',
    retry: 'Retry',
    saving: 'Saving PBX profiles…',
    saveFailed: 'Could not save the PBX profiles. Check the settings and try again.',
    conflict: 'PBX profiles changed in this workspace. Your changes were not saved. Review the current list and try again.',
    search: 'Name, address or transport',
    noMatch: 'No matching PBX profiles.',
    clear: 'Clear search',
    next: 'Create a call scenario from the scenario list and choose a saved PBX profile.',
    legacySetup: 'Legacy pairing. New calls use only this address.',
    legacy: {
      convert: 'Saving switches this profile to a single PBX and removes its legacy pairing and failover settings. The other PBX profile is not deleted.',
      unlink: 'Changing this endpoint removes its link from these profiles:',
      confirm: 'Remove these settings when I save',
    },
    removeBackup: 'Deleting this PBX breaks the legacy links from these profiles:',
    monitor: 'OPTIONS monitoring',
    monitorHint: 'Sends a SIP OPTIONS probe every minute and shows errors or recovery as notifications.',
    monitorUnset: 'Off',
    automatic: 'Automatic', on: 'On', off: 'Off',
  },
  ko: {
    empty: '통화를 테스트할 PBX 주소를 추가하세요.',
    shared: 'PBX 설정 변경은 이 워크스페이스의 모든 사용자에게 적용됩니다. 로그인 인증 정보는 공유하지 않습니다.',
    loading: '워크스페이스의 PBX 설정을 불러오는 중입니다.',
    loadingFailed: '워크스페이스의 PBX 설정을 불러오지 못했습니다. 목록을 불러온 뒤 변경할 수 있습니다.',
    retry: '다시 시도',
    saving: 'PBX 설정을 저장하는 중입니다.',
    saveFailed: 'PBX 설정을 저장하지 못했습니다. 설정을 확인하고 다시 시도해 주세요.',
    conflict: '워크스페이스의 PBX 설정이 변경되어 저장하지 못했습니다. 새 목록을 확인하고 다시 시도해 주세요.',
    search: '이름, 주소 또는 전송 방식',
    noMatch: '일치하는 PBX가 없습니다.',
    clear: '검색 지우기',
    next: '시나리오 목록에서 저장된 PBX 프로필로 통화 시나리오를 만드세요.',
    legacySetup: '이전 버전의 이중화 설정이 있습니다. 새 통화는 이 주소만 사용합니다.',
    legacy: {
      convert: '저장하면 단일 PBX로 전환하고 기존 이중화 및 장애 전환 설정을 삭제합니다. 다른 PBX 프로필은 삭제하지 않습니다.',
      unlink: '접속 정보를 변경하면 다음 프로필에서 이 PBX와의 연결이 해제됩니다.',
      confirm: '저장할 때 해당 설정을 삭제합니다.',
    },
    removeBackup: '이 PBX를 삭제하면 다음 프로필의 기존 연결이 끊어집니다.',
    monitor: 'OPTIONS 모니터링',
    monitorHint: '1분마다 SIP OPTIONS로 상태를 확인하고 오류와 복구를 알림으로 표시합니다.',
    monitorUnset: '꺼짐',
    automatic: '자동', on: '켜짐', off: '꺼짐',
  },
};

export function SettingsPanel() {
  const pbxInstances = usePbxInstances();
  const catalog = usePbxCatalog();
  const editable = catalog.phase === 'ready';
  const { messages, locale } = useI18n();
  const copy = messages.settingsSip;
  const connection = messages.pbxConnection;
  const text = profileCopy[locale];
  const [query, setQuery] = useState('');
  const [probingId, setProbingId] = useState<string>();
  const [focusTarget, setFocusTarget] = useState<string>();
  const monitoring = useRef(new Set<string>());

  useEffect(() => {
    if (!focusTarget) return;
    const target = document.getElementById(`pbx-name-${focusTarget}`);
    if (!target) return;
    setFocusTarget(undefined);
    target.focus();
  }, [focusTarget, pbxInstances]);

  function revealSavedProfile(profile: PbxInstanceSettings) {
    setFocusTarget(profile.id);
    setQuery('');
  }

  const addModalCopy = useMemo(
    () => ({
      ...copy.addModal,
      addressPlaceholder: copy.addressPlaceholder,
      addressValidationMessage: copy.addressValidationMessage,
      endpointPlaceholder: copy.endpointPlaceholder,
      endpointHint: copy.endpointHint,
      security: copy.security,
      nat: copy.nat,
      connection: messages.pbxConnection,
      legacy: text.legacy,
    }),
    [copy, messages.pbxConnection, text.legacy]
  );

  const editModalCopy = useMemo(
    () => ({
      ...addModalCopy,
      title: copy.editModal.title,
    }),
    [addModalCopy, copy.editModal.title]
  );

  const rows = useMemo(() => {
    const schema = createPbxSettingsSchema(addModalCopy);
    return pbxInstances.map(profile => {
      const valid = schema.safeParse(profile).success;
      const port = getPbxPort(profile.port, profile.transport);
      const path = getPbxWebSocketPath(profile.wsPath, profile.transport) ?? '';
      return { profile, valid, port, path };
    });
  }, [addModalCopy, pbxInstances]);

  const visibleRows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? rows.filter(({ profile, port, path }) =>
      `${profile.name} ${profile.host}:${port}${path} ${profile.transport}`.toLowerCase().includes(term)
    ) : rows;
  }, [rows, query]);

  const handleAddInstance = async () => {
    const submission = await showPbxSettingsModal({
      copy: addModalCopy,
      defaultValue: {
        name: `SIP ${pbxInstances.length + 1}`,
        host: '',
        port: '',
        transport: 'UDP',
        registerInterval: '300',
      },
    });

    if (!submission) return;
    const instance = await catalog.addPbxInstance(submission.profile);
    if (!instance) return;
    revealSavedProfile(instance);
    toast.success(copy.addSuccess);
  };

  const handleRemoveInstance = async (instance: PbxInstanceSettings) => {
    const dependents = pbxInstances.filter(p => p.secondaryId === instance.id).map(p => p.name || copy.unnamedInstance);
    const prompt = copy.removeConfirm.replace('{name}', instance.name || copy.unnamedInstance);
    const confirmed = await showConfirmModal(dependents.length
      ? `${prompt}\n\n${text.removeBackup}\n${dependents.join(', ')}` : prompt);

    if (!confirmed) return;
    if (!await catalog.removePbxInstance(instance.id)) return;
    if (rows.length <= 2) setQuery('');
    toast.success(copy.removeSuccess);
  };

  const handleEditInstance = async ({ id, ...defaultValue }: PbxInstanceSettings) => {
    const submission = await showPbxSettingsModal({
      copy: editModalCopy,
      profileId: id,
      defaultValue,
    });

    if (!submission) return;
    const profile = await catalog.updatePbxInstance(id, submission.profile);
    if (!profile) return;
    revealSavedProfile(profile);
  };

  function probe(profile: PbxInstanceSettings) {
    if (probingId) return;
    setProbingId(profile.id);
    void probePbxConnection(profile)
      .then(check => showPbxCheckToast(connection, check, profile.name || undefined))
      .finally(() => setProbingId(current => current === profile.id ? undefined : current));
  }

  function toggleMonitoring(profile: PbxInstanceSettings, enabled: boolean) {
    if (monitoring.current.has(profile.id)) return;
    monitoring.current.add(profile.id);
    void catalog.updatePbxInstance(profile.id, { ...profile, monitorEnabled: enabled ? true : undefined })
      .finally(() => monitoring.current.delete(profile.id));
  }

  return (
    <div className="@container min-w-0 space-y-3">
      <section className="min-w-0 space-y-3" aria-labelledby="pbx-heading">
        <header className="flex flex-wrap items-center gap-2">
          <div className="mr-auto flex items-center gap-2">
            <Server className="size-4 text-muted-foreground" aria-hidden="true" />
            <h1 id="pbx-heading" className="text-base font-semibold tracking-tight">{copy.sectionTitle}</h1>
            {rows.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">
              {visibleRows.length !== rows.length && `${visibleRows.length} / `}{rows.length}
            </span>}
          </div>
          {rows.length > 1 && (
            <div className="relative w-full @min-[32rem]:w-56 @max-[32rem]:order-last">
              <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden="true" />
              <Input type="search" className="h-8 pl-8 text-sm" aria-label={text.search} placeholder={text.search}
                value={query} onChange={event => setQuery(event.target.value)} />
            </div>
          )}
          <Button type="button" size="sm" disabled={!editable} variant={rows.length ? 'outline' : 'default'} onClick={handleAddInstance}>
            <Plus aria-hidden="true" />{copy.addButton}
          </Button>
        </header>
        <div className="space-y-1 text-xs leading-5 text-muted-foreground">
          {catalog.phase === 'error' ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
              <span>{text.loadingFailed}</span>
              <Button type="button" size="sm" variant="outline" onClick={catalog.reload}>{text.retry}</Button>
            </div>
          ) : catalog.phase === 'loading' || catalog.phase === 'saving' ? (
            <p role="status">{text[catalog.phase]}</p>
          ) : null}
          {catalog.error && <p role="alert" className="text-destructive">{text[catalog.error]}</p>}
        </div>
        {rows.length === 0 ? editable && (
          <div className="flex items-start gap-3 rounded-xl border bg-muted/35 p-4">
            <Network className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-medium">{text.empty}</p>
              <p className="text-[13px] leading-5 text-muted-foreground">{connection.setupIntro}</p>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-1 text-xs leading-5 text-muted-foreground @min-[52rem]:grid-cols-2 @min-[52rem]:gap-5">
              <p id="pbx-options-scope">{connection.scope}</p>
              <p id="pbx-setup-hint">{text.next}</p>
            </div>
            <ul aria-labelledby="pbx-heading" aria-describedby="pbx-options-scope" className="grid min-w-0 gap-3 @min-[44rem]:grid-cols-2">
              {visibleRows.map(({ profile, valid, port, path }) => {
                const name = profile.name || copy.unnamedInstance;
                const expanded = false;
                return (
                  <li
                    key={profile.id}
                    aria-label={name}
                    className="min-w-0 rounded-xl border bg-card p-4"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Button
                            id={`pbx-name-${profile.id}`}
                            type="button"
                            variant="ghost"
                            size="custom"
                            aria-expanded={expanded}
                            className="min-h-7 cursor-default justify-start gap-1 px-0 text-left text-sm font-semibold wrap-anywhere hover:bg-transparent hover:text-[var(--accent-text)] dark:hover:bg-transparent"
                          >
                            {name}
                          </Button>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">{profile.transport}</span>
                        </div>
                        <p className="select-text font-mono text-[13px] wrap-anywhere">
                          <span>{profile.host || '-'}</span>:<span>{port}</span>{path}
                        </p>
                        <p className="text-xs wrap-anywhere text-muted-foreground tabular-nums">
                          {copy.addModal.registerIntervalLabel} <span>{profile.registerInterval || '-'}</span> s
                        </p>
                        {!isSingleRegistration(profile.registrationPolicy) && (
                          <p className="text-xs wrap-anywhere whitespace-normal text-muted-foreground">{text.legacySetup}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button type="button" variant="ghost" size="icon-sm" disabled={!editable} aria-label={`${connection.edit}: ${name}`}
                          title={connection.edit} onClick={() => void handleEditInstance(profile)}>
                          <Pencil aria-hidden="true" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" disabled={!editable}
                          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          aria-label={copy.deleteLabel} aria-describedby={`pbx-name-${profile.id}`} title={copy.deleteTitle}
                          onClick={() => void handleRemoveInstance(profile)}>
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-xs"
                        disabled={!valid || probingId === profile.id}
                        aria-label={`${connection.check}: ${name}`}
                        onClick={() => probe(profile)}
                      >
                        <Activity aria-hidden="true" />
                        {probingId === profile.id ? connection.checking : connection.check}
                      </Button>
                      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
                        <div className="min-w-0 text-right">
                          <Label htmlFor={`pbx-monitor-${profile.id}`} className="text-xs">{text.monitor}</Label>
                          <p id={`pbx-monitor-${profile.id}-help`} className="text-[11px] leading-4 text-muted-foreground">{text.monitorHint}</p>
                        </div>
                        <Switch
                          id={`pbx-monitor-${profile.id}`}
                          checked={profile.monitorEnabled === true}
                          disabled={!editable}
                          aria-describedby={`pbx-monitor-${profile.id}-help`}
                          onCheckedChange={checked => toggleMonitoring(profile, checked)}
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            {visibleRows.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border p-4 text-sm text-muted-foreground">
                {text.noMatch}
                <Button type="button" size="sm" variant="link" onClick={() => setQuery('')}>{text.clear}</Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
