import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { System } from '@wailsio/runtime';
import { KeyRound, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { deleteRegisterProfile, formatRegisterProfileError, registerProfileErrorKey, useRegisterProfiles } from '../api';
import { setDefaultRegisterProfile, useRegisterOverlay } from '../overlay-store';
import type { RegisterProfile } from '../types';
import { showRegisterProfileModal, showRegisterTestModal } from './profile-modal';

const ADD_BUTTON = 'add';

function ProfileCard({
  profile,
  isDefault,
  deleting,
  onOpen,
  onTest,
  onMakeDefault,
  onDelete,
}: {
  profile: RegisterProfile;
  isDefault: boolean;
  deleting: boolean;
  onOpen: () => void;
  onTest: () => void;
  onMakeDefault?: () => void;
  onDelete: () => void;
}) {
  const copy = useI18n().messages.registerProfiles.page;
  const cardId = `register-profile-${profile.id}`;
  const count = profile.dnCount === 1 ? copy.dnCountOne : formatMessage(copy.dnCount, { count: profile.dnCount });
  const coverage = !profile.hasDefault
    ? count
    : profile.dnCount === 0
      ? copy.everyDn
      : formatMessage(copy.everyOtherDn, { count });

  return (
    <li
      id={cardId}
      aria-label={profile.name}
      aria-haspopup="dialog"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        onOpen();
      }}
      className="flex min-w-0 cursor-pointer flex-col gap-3 rounded-xl border bg-card p-3.5 text-left shadow-xs transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
          <KeyRound className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="min-h-6 text-sm font-semibold wrap-anywhere">{profile.name}</span>
            {isDefault && <Badge variant="outline">{copy.isDefault}</Badge>}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{coverage}</p>
        </div>
        <Button
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={copy.delete}
          aria-describedby={cardId}
          title={copy.delete}
          disabled={deleting}
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-describedby={cardId}
          onClick={(event) => {
            event.stopPropagation();
            onTest();
          }}
        >
          {copy.test}
        </Button>
        {onMakeDefault && (
          <Button
            className="text-muted-foreground"
            type="button"
            variant="ghost"
            size="xs"
            aria-describedby={cardId}
            onClick={(event) => {
              event.stopPropagation();
              onMakeDefault();
            }}
          >
            {copy.makeDefault}
          </Button>
        )}
      </div>
    </li>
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
  const [failure, setFailure] = useState<string>();
  const [deletingId, setDeletingId] = useState<string>();
  const [focusId, setFocusId] = useState<string>();
  const testPbxId = useRef('');
  const unavailable = profiles.isError ? profiles : overlay.isError ? overlay : undefined;
  const list = profiles.isSuccess && overlay.isSuccess ? profiles.data : undefined;
  const defaultProfileId = overlay.data?.defaultProfileId;
  const severalProfiles = list !== undefined && list.length > 1;

  useEffect(() => {
    if (focusId === undefined) return;
    const opener = document.getElementById(`register-profile-${focusId}`);
    if (!opener) return;
    setFocusId(undefined);
    opener.focus();
  }, [focusId, list]);

  async function edit(profileId?: string) {
    setFailure(undefined);
    const savedId = await showRegisterProfileModal({
      profileId,
      first: list?.length === 0,
      onStale: () => void profiles.refetch(),
    });
    setFocusId(savedId ?? profileId ?? ADD_BUTTON);
  }

  async function test(profile: RegisterProfile) {
    testPbxId.current = await showRegisterTestModal({ profile, pbxId: testPbxId.current });
    setFocusId(profile.id);
  }

  async function makeDefault(profile: RegisterProfile) {
    try {
      await setDefaultRegisterProfile(profile.id);
    } catch (error) {
      toast.error(formatRegisterProfileError(error, copy.errors));
    }
  }

  async function remove(profile: RegisterProfile) {
    setFailure(undefined);
    if (!(await showConfirmModal(formatMessage(copy.page.deleteConfirm, { name: profile.name })))) {
      setFocusId(profile.id);
      return;
    }
    setDeletingId(profile.id);
    try {
      await deleteRegisterProfile(profile);
      toast.success(copy.page.deleted);
      setFocusId(ADD_BUTTON);
    } catch (error) {
      setFailure(formatRegisterProfileError(error, copy.errors));
      setFocusId(profile.id);
      if (registerProfileErrorKey(error) === 'changed') void profiles.refetch();
    } finally {
      setDeletingId(undefined);
    }
  }

  return (
    <section className="@container min-w-0 space-y-3" aria-labelledby="register-profiles-heading">
      <header className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex items-center gap-2">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
          <h1 id="register-profiles-heading" className="text-base font-semibold tracking-tight">
            {copy.page.title}
          </h1>
          {list && list.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">{list.length}</span>}
        </div>
        <Button
          id={`register-profile-${ADD_BUTTON}`}
          type="button"
          size="sm"
          variant={list?.length ? 'outline' : 'default'}
          disabled={!list}
          onClick={() => void edit()}
        >
          <Plus aria-hidden="true" />
          {copy.page.add}
        </Button>
      </header>
      {onServer && (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{copy.page.serverNotice}</p>
      )}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
      {unavailable ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{formatRegisterProfileError(unavailable.error, copy.errors)}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void unavailable.refetch()}>
            {copy.page.retry}
          </Button>
        </div>
      ) : !list ? (
        <p role="status" className="text-sm text-muted-foreground">
          {copy.page.loading}
        </p>
      ) : list.length === 0 ? (
        <div className="flex items-start gap-3 rounded-xl border bg-muted/35 p-4">
          <KeyRound className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-medium">{copy.page.empty}</p>
            <p className="text-[13px] leading-5 text-muted-foreground">{copy.page.description}</p>
          </div>
        </div>
      ) : (
        <ul
          aria-label={copy.page.title}
          className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] items-start gap-3"
        >
          {list.map((profile) => {
            const isDefault = profile.id === defaultProfileId;
            return (
              <ProfileCard
                key={profile.id}
                profile={profile}
                isDefault={severalProfiles && isDefault}
                deleting={deletingId === profile.id}
                onOpen={() => void edit(profile.id)}
                onDelete={() => void remove(profile)}
                onMakeDefault={severalProfiles && !isDefault ? () => void makeDefault(profile) : undefined}
                onTest={() => void test(profile)}
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}
