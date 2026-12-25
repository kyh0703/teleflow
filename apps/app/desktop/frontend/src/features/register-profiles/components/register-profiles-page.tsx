import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { System } from '@wailsio/runtime';
import { KeyRound, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RegistrationBoard } from '@/features/execution/components/registration-board';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { cn } from '@/lib/utils';
import {
  deleteRegisterProfile,
  formatRegisterProfileError,
  registerProfileErrorKey,
  saveRegisterProfile,
  useRegisterProfile,
  useRegisterProfiles,
} from '../api';
import { setDefaultRegisterProfile, useRegisterOverlay } from '../overlay-store';
import type { RegisterProfile, RegisterProfileInput } from '../types';
import { ProfileForm } from './profile-form';
import { QuickTest, type QuickTestTarget } from './quick-test';

const noProfiles: readonly RegisterProfile[] = [];

function ProfilePane({
  profile,
  first,
  target,
  onTargetChange,
  onNotice,
  onRefresh,
  onSaved,
}: {
  profile: RegisterProfile | undefined;
  first: boolean;
  target: QuickTestTarget;
  onTargetChange: (target: QuickTestTarget) => void;
  onNotice: (notice: string | undefined) => void;
  onRefresh: () => void;
  onSaved: (id: string) => void;
}) {
  const copy = useI18n().messages.registerProfiles;
  const overlay = useRegisterOverlay();
  const detail = useRegisterProfile(profile?.id);
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const isDefault = profile !== undefined && overlay.defaultProfileId === profile.id;
  const editable = !profile || detail.data !== undefined;

  function fail(error: unknown) {
    onNotice(formatRegisterProfileError(error, copy.errors));
    const key = registerProfileErrorKey(error);
    if (key !== 'changed' && key !== 'conflict') return;
    onRefresh();
    if (profile) void detail.refetch();
  }

  async function save(input: RegisterProfileInput) {
    setBusy(true);
    onNotice(undefined);
    try {
      const saved = await saveRegisterProfile(input);
      if (first) setDefaultRegisterProfile(saved.id);
      toast.success(copy.page.saved);
      onSaved(saved.id);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: RegisterProfile) {
    if (!(await showConfirmModal(formatMessage(copy.page.deleteConfirm, { name: item.name })))) return;
    setBusy(true);
    onNotice(undefined);
    try {
      await deleteRegisterProfile(item);
      toast.success(copy.page.deleted);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h2 className="mr-auto min-w-0 text-base font-semibold wrap-anywhere">{profile?.name ?? copy.page.newProfile}</h2>
        {profile && (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDefaultRegisterProfile(isDefault ? null : profile.id)}>
              {isDefault ? copy.page.clearDefault : copy.page.makeDefault}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void remove(profile)}>
              <Trash2 aria-hidden="true" />
              {copy.page.delete}
            </Button>
          </>
        )}
        {editable && (
          <Button type="submit" size="sm" form={formId} disabled={busy}>
            {copy.page.save}
          </Button>
        )}
      </div>
      {editable ? (
        <ProfileForm
          key={detail.data?.revision ?? ''}
          formId={formId}
          detail={detail.data}
          disabled={busy}
          quickTest={detail.data && <QuickTest profile={detail.data} target={target} onTargetChange={onTargetChange} />}
          onSave={(input) => void save(input)}
        />
      ) : detail.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{formatRegisterProfileError(detail.error, copy.errors)}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void detail.refetch()}>
            {copy.page.retry}
          </Button>
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {copy.page.detailLoading}
        </p>
      )}
      {profile && <RegistrationBoard />}
    </>
  );
}

export function RegisterProfilesPage() {
  const copy = useI18n().messages.registerProfiles;
  const profiles = useRegisterProfiles();
  const overlay = useRegisterOverlay();
  const onServer = useQuery(
    {
      queryKey: ['register-profile-server-mode'],
      queryFn: async () => (await System.Environment()).PlatformInfo.mode === 'server',
      staleTime: Infinity,
    },
    queryClient,
  ).data;
  const [selectedId, setSelectedId] = useState<string>();
  const [drafting, setDrafting] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [target, setTarget] = useState<QuickTestTarget>({ pbxId: '', scenarioId: '' });
  const list = profiles.data ?? noProfiles;
  const selected = drafting
    ? undefined
    : (list.find(({ id }) => id === selectedId) ?? list.find(({ id }) => id === overlay.defaultProfileId) ?? list.at(0));
  if (selected && selected.id !== selectedId) setSelectedId(selected.id);

  return (
    <div className="@container min-w-0 space-y-4">
      <header className="space-y-1.5">
        <div className="flex items-center gap-2">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-base font-semibold tracking-tight">{copy.page.title}</h1>
        </div>
        <p className="max-w-3xl text-[13px] leading-5 text-muted-foreground">{copy.page.description}</p>
        {onServer && (
          <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{copy.page.serverNotice}</p>
        )}
      </header>
      <div className="grid min-w-0 items-start gap-4 @min-[52rem]:grid-cols-[minmax(14rem,18rem)_minmax(0,1fr)]">
        <section className="operator-panel grid min-w-0 gap-2 p-3">
          <Button
            className="justify-self-start"
            type="button"
            variant={list.length > 0 ? 'outline' : 'default'}
            size="sm"
            disabled={!profiles.isSuccess}
            onClick={() => {
              setDrafting(true);
              setNotice(undefined);
            }}
          >
            <Plus aria-hidden="true" />
            {copy.page.add}
          </Button>
          {profiles.isPending && (
            <p role="status" className="px-1 text-sm text-muted-foreground">
              {copy.page.loading}
            </p>
          )}
          {profiles.isError && (
            <div role="alert" className="flex flex-wrap items-center gap-2 px-1 text-sm text-destructive">
              <span>{formatRegisterProfileError(profiles.error, copy.errors)}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => void profiles.refetch()}>
                {copy.page.retry}
              </Button>
            </div>
          )}
          {profiles.isSuccess && list.length === 0 && (
            <p className="px-1 text-sm leading-5 text-muted-foreground">{copy.page.empty}</p>
          )}
          {list.length > 0 && (
            <ul className="grid min-w-0 gap-1" aria-label={copy.page.title}>
              {list.map((profile) => {
                const current = profile.id === selected?.id;
                const count =
                  profile.dnCount === 1 ? copy.page.dnCountOne : formatMessage(copy.page.dnCount, { count: profile.dnCount });
                return (
                  <li key={profile.id} className={cn('min-w-0 rounded-lg', current ? 'operator-selection' : 'hover:bg-muted')}>
                    <Button
                      className="grid h-auto w-full justify-stretch gap-1 px-3 py-2.5 text-left whitespace-normal hover:bg-transparent hover:text-current dark:hover:bg-transparent"
                      type="button"
                      variant="ghost"
                      size="custom"
                      aria-pressed={current}
                      onClick={() => {
                        setDrafting(false);
                        setSelectedId(profile.id);
                        setNotice(undefined);
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate text-[13px] font-semibold">{profile.name}</span>
                        {profile.id === overlay.defaultProfileId && (
                          <>
                            {' '}
                            <Badge className="ml-auto border-current/30 text-current" variant="outline">
                              {copy.page.isDefault}
                            </Badge>
                          </>
                        )}
                      </span>{' '}
                      <span className="text-[11px] opacity-80">
                        {!profile.hasDefault ? count : profile.dnCount === 0 ? '*' : `${count} + *`}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {(drafting || selected || notice) && (
          <section className="operator-panel @container/profile grid min-w-0 gap-4 p-4">
            {notice && (
              <p role="alert" className="text-sm text-destructive">
                {notice}
              </p>
            )}
            {(drafting || selected) && (
              <ProfilePane
                key={selected?.id ?? ''}
                profile={selected}
                first={list.length === 0}
                target={target}
                onTargetChange={setTarget}
                onNotice={setNotice}
                onRefresh={() => void profiles.refetch()}
                onSaved={(id) => {
                  setDrafting(false);
                  setSelectedId(id);
                }}
              />
            )}
          </section>
        )}
      </div>
    </div>
  );
}
