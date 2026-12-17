import { ChevronRight, Network, Pencil, Phone, Plus, Search, Server, Trash2 } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { shallow } from 'zustand/shallow';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useI18n } from '@/lib/i18n/provider';
import { getPbxPort, getPbxWebSocketPath } from '../pbx-profile';
import { createPbxSettingsSchema } from '../pbx-settings-schema';
import { isSingleRegistration } from '../pbx-redundancy';
import { PbxConnection, testPbxConnection, type PbxCheck } from './pbx-connection';
import { usePbxInstances, type PbxInstanceSettings } from '../store/app-settings-store';
import { usePbxCatalog } from '../store/pbx-catalog';
import { showPbxSettingsModal } from './pbx-settings-modal';
import { PbxCallSetup } from './pbx-call-setup';

type SessionCheck = { profile: PbxInstanceSettings; check: PbxCheck };

const profileCopy = {
  en: {
    empty: 'Add a PBX address to prepare a call test.',
    shared: 'Changes to PBX profiles apply to everyone in this workspace. Sign-in credentials are not shared.',
    local: 'Profiles and edits stay in this browser until you share the list with everyone in this workspace. Sign-in credentials are not shared.',
    inactiveLocal: 'Your local profiles are still stored in this browser but are not active. Only workspace profiles are shown.',
    publish: 'Share local profiles',
    loading: 'Loading workspace PBX profiles…',
    loadingFailed: 'Could not load the workspace PBX profiles. Changes are disabled until the list is available.',
    retry: 'Retry',
    saving: 'Saving PBX profiles…',
    saveFailed: 'Could not save the PBX profiles. Check the settings and try again.',
    conflict: 'PBX profiles changed in this workspace. Your changes were not saved. Review the current list and try again.',
    search: 'Name, address or transport',
    noMatch: 'No matching PBX profiles.',
    clear: 'Clear search',
    next: 'Set up a call to create a scenario. Run it to test registration (REGISTER) and calling.',
    legacySetup: 'Legacy pairing. New calls use only this address.',
    legacy: {
      convert: 'Saving switches this profile to a single PBX and removes its legacy pairing and failover settings. The other PBX profile is not deleted.',
      unlink: 'Changing this endpoint removes its link from these profiles:',
      confirm: 'Remove these settings when I save',
    },
    removeBackup: 'Deleting this PBX breaks the legacy links from these profiles:',
    automatic: 'Automatic', on: 'On', off: 'Off',
  },
  ko: {
    empty: '통화를 테스트할 PBX 주소를 추가하세요.',
    shared: 'PBX 설정 변경은 이 워크스페이스의 모든 사용자에게 적용됩니다. 로그인 인증 정보는 공유하지 않습니다.',
    local: '프로필과 변경 사항은 이 브라우저에만 저장됩니다. 공유하면 워크스페이스의 모든 사용자가 이 목록을 볼 수 있습니다. 로그인 인증 정보는 공유하지 않습니다.',
    inactiveLocal: '이 브라우저의 로컬 프로필은 보관되어 있지만 사용하지 않습니다. 워크스페이스에 공유된 목록만 표시합니다.',
    publish: '로컬 프로필 공유',
    loading: '워크스페이스의 PBX 설정을 불러오는 중입니다.',
    loadingFailed: '워크스페이스의 PBX 설정을 불러오지 못했습니다. 목록을 불러온 뒤 변경할 수 있습니다.',
    retry: '다시 시도',
    saving: 'PBX 설정을 저장하는 중입니다.',
    saveFailed: 'PBX 설정을 저장하지 못했습니다. 설정을 확인하고 다시 시도해 주세요.',
    conflict: '워크스페이스의 PBX 설정이 변경되어 저장하지 못했습니다. 새 목록을 확인하고 다시 시도해 주세요.',
    search: '이름, 주소 또는 전송 방식',
    noMatch: '일치하는 PBX가 없습니다.',
    clear: '검색 지우기',
    next: '통화 설정에서 시나리오를 만든 뒤 실행하면 단말 등록(REGISTER)과 통화를 확인할 수 있습니다.',
    legacySetup: '이전 버전의 이중화 설정이 있습니다. 새 통화는 이 주소만 사용합니다.',
    legacy: {
      convert: '저장하면 단일 PBX로 전환하고 기존 이중화 및 장애 전환 설정을 삭제합니다. 다른 PBX 프로필은 삭제하지 않습니다.',
      unlink: '접속 정보를 변경하면 다음 프로필에서 이 PBX와의 연결이 해제됩니다.',
      confirm: '저장할 때 해당 설정을 삭제합니다.',
    },
    removeBackup: '이 PBX를 삭제하면 다음 프로필의 기존 연결이 끊어집니다.',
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
  const [checks, setChecks] = useState<Record<string, SessionCheck | undefined>>({});
  const [callProfile, setCallProfile] = useState<PbxInstanceSettings | null>(null);
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string>();
  const setupAction = useRef<HTMLButtonElement>(null);
  const focusAfterSave = useRef<string>();

  useEffect(() => {
    if (!callProfile && focusAfterSave.current === expandedId && setupAction.current) {
      focusAfterSave.current = undefined;
      setupAction.current.focus();
    }
  }, [pbxInstances, callProfile, expandedId]);

  function revealSavedProfile(profile: PbxInstanceSettings, setupCall: boolean) {
    focusAfterSave.current = profile.id;
    setQuery('');
    setExpandedId(profile.id);
    if (setupCall) setCallProfile(profile);
  }

  function currentCheck(profile: PbxInstanceSettings) {
    const saved = checks[profile.id];
    return saved && shallow(saved.profile, profile) ? saved.check : undefined;
  }

  function changeCheck(profile: PbxInstanceSettings, change: (current?: PbxCheck) => PbxCheck | undefined) {
    setChecks((previous) => {
      const current = previous[profile.id]?.check;
      const check = change(current);
      if (check === current) return previous;
      return { ...previous, [profile.id]: check && { profile, check } };
    });
  }

  const addModalCopy = useMemo(
    () => ({
      ...copy.addModal,
      addressPlaceholder: copy.addressPlaceholder,
      addressValidationMessage: copy.addressValidationMessage,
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
    if (submission.check) changeCheck(instance, () => submission.check);
    revealSavedProfile(instance, submission.setupCall);
    if (!submission.setupCall) toast.success(copy.addSuccess);
  };

  const handleRemoveInstance = async (instance: PbxInstanceSettings) => {
    const dependents = pbxInstances.filter(p => p.secondaryId === instance.id).map(p => p.name || copy.unnamedInstance);
    const prompt = copy.removeConfirm.replace('{name}', instance.name || copy.unnamedInstance);
    const confirmed = await showConfirmModal(dependents.length
      ? `${prompt}\n\n${text.removeBackup}\n${dependents.join(', ')}` : prompt);

    if (!confirmed) {
      return;
    }

    if (!await catalog.removePbxInstance(instance.id)) return;
    if (expandedId === instance.id) setExpandedId(undefined);
    if (rows.length <= 2) setQuery('');
    changeCheck(instance, () => undefined);
    toast.success(copy.removeSuccess);
  };

  const handleEditInstance = async ({ id, ...defaultValue }: PbxInstanceSettings, check?: PbxCheck) => {
    const submission = await showPbxSettingsModal({
      copy: editModalCopy,
      profileId: id,
      defaultValue,
      initialCheck: check?.status === 'checking' ? undefined : check,
    });

    if (!submission) return;
    const profile = await catalog.updatePbxInstance(id, submission.profile);
    if (!profile) return;
    changeCheck(profile, () => submission.check);
    revealSavedProfile(profile, submission.setupCall);
  };

  function probe(profile: PbxInstanceSettings) {
    void testPbxConnection(profile, change => changeCheck(profile, change));
  }

  return (
    <div className="@container min-w-0 space-y-3">
      <section className="operator-panel overflow-hidden" aria-labelledby="pbx-heading">
        <header className="flex flex-wrap items-center gap-2 p-4">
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
        <div className="space-y-1 px-4 pb-3 text-xs leading-5 text-muted-foreground">
          {!catalog.local && <p>{text.shared}</p>}
          {catalog.inactiveLocal && <p>{text.inactiveLocal}</p>}
          {catalog.phase === 'error' ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
              <span>{text.loadingFailed}</span>
              <Button type="button" size="sm" variant="outline" onClick={catalog.reload}>{text.retry}</Button>
            </div>
          ) : catalog.phase === 'loading' || catalog.phase === 'saving' ? (
            <p role="status">{text[catalog.phase]}</p>
          ) : catalog.local && (
            <div className="flex flex-wrap items-center gap-2 text-foreground">
              <span>{text.local}</span>
              <Button type="button" size="sm" variant="outline" onClick={catalog.publish}>{text.publish}</Button>
            </div>
          )}
          {catalog.error && <p role="alert" className="text-destructive">{text[catalog.error]}</p>}
        </div>
        {rows.length === 0 ? editable && (
          <div className="flex items-start gap-3 border-t bg-muted/35 p-4">
            <Network className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-medium">{text.empty}</p>
              <p className="text-[13px] leading-5 text-muted-foreground">{connection.setupIntro}</p>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-1 px-4 pb-3 text-xs leading-5 text-muted-foreground @min-[52rem]:grid-cols-2 @min-[52rem]:gap-5">
              <p id="pbx-options-scope">{connection.scope}</p>
              <p id="pbx-setup-hint">{text.next}</p>
            </div>
            <Table aria-labelledby="pbx-heading" aria-describedby="pbx-options-scope" className="table-fixed border-t @max-[52rem]:block">
              <TableHeader className="bg-muted/70 text-xs @max-[52rem]:sr-only">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-8 w-[17%]">{copy.addModal.nameLabel}</TableHead>
                  <TableHead className="h-8">{copy.addModal.addressLabel}</TableHead>
                  <TableHead className="h-8 w-[35%]">{connection.heading}</TableHead>
                  <TableHead className="h-8 w-48"><span className="sr-only">{connection.setup}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="@max-[52rem]:block">
                {visibleRows.map(({ profile, valid, port, path }) => {
                  const check = currentCheck(profile);
                  const name = profile.name || copy.unnamedInstance;
                  const expanded = expandedId === profile.id;
                  return (
                    <Fragment key={profile.id}>
                      <TableRow
                        className="cursor-default aria-expanded:bg-accent/50 @max-[52rem]:grid @max-[52rem]:grid-cols-[minmax(0,1fr)_auto] @max-[52rem]:items-center"
                        aria-expanded={expanded}
                        onDoubleClick={editable ? () => void handleEditInstance(profile, check) : undefined}
                      >
                        <TableCell className="@max-[52rem]:pb-1 @max-[20rem]:col-span-2">
                          <Button
                            id={`pbx-name-${profile.id}`}
                            type="button"
                            variant="ghost"
                            size="custom"
                            aria-expanded={expanded}
                            aria-controls={expanded ? `pbx-details-${profile.id}` : undefined}
                            className="group min-h-8 w-full cursor-pointer justify-start gap-1 rounded text-left wrap-anywhere whitespace-normal hover:bg-transparent hover:text-[var(--accent-text)] aria-expanded:text-[var(--accent-text)] dark:hover:bg-transparent"
                            onClick={() => setExpandedId(expanded ? undefined : profile.id)}
                          >
                            <ChevronRight className="size-4 shrink-0 group-aria-expanded:rotate-90" aria-hidden="true" />
                            {name}
                          </Button>
                        </TableCell>
                        <TableCell className="space-y-1 @max-[52rem]:col-span-2 @max-[52rem]:py-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">{profile.transport}</span>
                            <span className="select-text font-mono text-[13px] wrap-anywhere">
                              <span>{profile.host || '-'}</span>:<span>{port}</span>{path}
                            </span>
                          </div>
                          <p className="text-xs wrap-anywhere text-muted-foreground tabular-nums">
                            {copy.addModal.registerIntervalLabel} <span>{profile.registerInterval || '-'}</span> s
                          </p>
                          {!isSingleRegistration(profile.registrationPolicy) && (
                            <p className="text-xs wrap-anywhere whitespace-normal text-muted-foreground">{text.legacySetup}</p>
                          )}
                        </TableCell>
                        <TableCell className="@max-[52rem]:col-span-2" onDoubleClick={event => event.stopPropagation()}>
                          <PbxConnection copy={connection} name={name}
                            check={valid ? check : { status: 'invalid' }} disabled={!valid} onTest={() => probe(profile)} />
                        </TableCell>
                        <TableCell className="pl-0 @max-[52rem]:col-start-2 @max-[52rem]:row-start-1 @max-[52rem]:pb-1 @max-[20rem]:col-span-2 @max-[20rem]:row-start-auto @max-[20rem]:p-3">
                          <div className="flex items-center justify-end gap-1" onDoubleClick={event => event.stopPropagation()}>
                            <Button ref={expanded ? setupAction : undefined} type="button" size="sm"
                              variant={expanded || visibleRows.length === 1 ? 'default' : 'outline'}
                              disabled={!valid} aria-label={`${connection.setup}: ${name}`} aria-describedby="pbx-setup-hint"
                              onClick={() => setCallProfile(profile)}>
                              <Phone aria-hidden="true" />{connection.setup}
                            </Button>
                            <Button type="button" variant="ghost" size="icon-sm" disabled={!editable} aria-label={`${connection.edit}: ${name}`}
                              title={connection.edit} onClick={() => void handleEditInstance(profile, check)}>
                              <Pencil aria-hidden="true" />
                            </Button>
                            <Button type="button" variant="ghost" size="icon-sm" disabled={!editable}
                              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              aria-label={copy.deleteLabel} aria-describedby={`pbx-name-${profile.id}`} title={copy.deleteTitle}
                              onClick={() => void handleRemoveInstance(profile)}>
                              <Trash2 aria-hidden="true" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                      {expanded && (
                        <TableRow id={`pbx-details-${profile.id}`} className="bg-muted/40 hover:bg-muted/40 @max-[52rem]:block">
                          <TableCell colSpan={4} className="px-4 @max-[52rem]:block">
                            <ProfileDetails profile={profile} />
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
            {visibleRows.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 p-4 text-sm text-muted-foreground">
                {text.noMatch}
                <Button type="button" size="sm" variant="link" onClick={() => setQuery('')}>{text.clear}</Button>
              </div>
            )}
          </>
        )}
      </section>
      {callProfile && <PbxCallSetup profile={callProfile} onClose={() => setCallProfile(null)} />}
    </div>
  );
}

function ProfileDetails({ profile }: { profile: PbxInstanceSettings }) {
  const { messages, locale } = useI18n();
  const { nat, security } = messages.settingsSip;
  const text = profileCopy[locale];
  const fields = [
    [nat.bindIpLabel, profile.natBindIp || text.automatic],
    [nat.sipIpLabel, profile.natSipIp || text.automatic],
    [nat.sipPortLabel, profile.natSipPort || text.automatic],
    [nat.mediaIpLabel, profile.natMediaIp || text.automatic],
    [nat.symmetricRtpLabel, profile.natSymmetricRtp ? text.on : text.off],
    [security.srtpLabel, profile.srtp ? text.on : text.off],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs @min-[32rem]:grid-cols-3 @min-[58rem]:grid-cols-6">
      {fields.map(([label, value]) => (
        <div key={label} className="space-y-1">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="select-text font-medium wrap-anywhere tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
