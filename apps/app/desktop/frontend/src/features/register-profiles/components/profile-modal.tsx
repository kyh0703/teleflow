import { useId, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { overlay } from 'overlay-kit';
import { toast } from 'sonner';
import { Modal } from '@/components/modal/modal';
import { Button } from '@/components/ui/button';
import { REGISTER_FAILURE_LIMIT } from '@/features/desk/register-check';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { formatRegisterProfileError, registerProfileErrorKey, saveRegisterProfile, useRegisterProfile } from '../api';
import { setDefaultRegisterProfile } from '../overlay-store';
import type { RegisterProfile, RegisterProfileDetail, RegisterProfileInput } from '../types';
import { ProfileForm } from './profile-form';
import { RegistrationTest } from './registration-test';

type EditOptions = { profileId?: string; first: boolean; onStale: () => void };
type TestOptions = { profile: Pick<RegisterProfile, 'id' | 'name'>; pbxId: string };

const modalClassName =
  'max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] min-w-0 max-w-3xl justify-start gap-4 overflow-y-auto rounded-xl p-4 wrap-anywhere sm:rounded-xl sm:px-5 [&>div:first-child]:pr-6 [&>div:first-child>p]:text-[13px] [&>div:first-child>p]:text-muted-foreground';

function DetailNotice({ detail }: { detail: UseQueryResult<RegisterProfileDetail, Error> }) {
  const copy = useI18n().messages.registerProfiles;
  if (!detail.isError) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {copy.page.detailLoading}
      </p>
    );
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      <span>{formatRegisterProfileError(detail.error, copy.errors)}</span>
      <Button type="button" variant="outline" size="sm" onClick={() => void detail.refetch()}>
        {copy.page.retry}
      </Button>
    </div>
  );
}

function ProfileModal({
  isOpen,
  profileId,
  first,
  onStale,
  onClose,
}: EditOptions & { isOpen: boolean; onClose: (savedId: string | null) => void }) {
  const copy = useI18n().messages.registerProfiles;
  const detail = useRegisterProfile(profileId);
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const ready = profileId === undefined || detail.data !== undefined;

  async function save(input: RegisterProfileInput) {
    setBusy(true);
    setFailure(undefined);
    try {
      const saved = await saveRegisterProfile(input);
      toast.success(copy.page.saved);
      if (first) {
        await setDefaultRegisterProfile(saved.id).catch((error: unknown) => {
          toast.error(formatRegisterProfileError(error, copy.errors));
        });
      }
      onClose(saved.id);
    } catch (error) {
      setFailure(formatRegisterProfileError(error, copy.errors));
      setBusy(false);
      const key = registerProfileErrorKey(error);
      if (key !== 'changed' && key !== 'conflict') return;
      onStale();
      if (profileId !== undefined) void detail.refetch();
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      title={profileId === undefined ? copy.page.newProfile : copy.page.editProfile}
      description={copy.page.dnHint}
      onExit={() => {
        if (!busy) onClose(null);
      }}
      className={cn(modalClassName, 'scroll-pb-24 pb-0')}
    >
      {ready ? (
        <ProfileForm
          key={detail.data?.revision ?? ''}
          formId={formId}
          detail={detail.data}
          disabled={busy}
          onSave={(input) => void save(input)}
        />
      ) : (
        <DetailNotice detail={detail} />
      )}
      <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center justify-end gap-2 border-t bg-card py-3">
        {failure && (
          <p role="alert" className="basis-full text-sm text-destructive">
            {failure}
          </p>
        )}
        <Button type="button" variant="ghost" className="mr-auto" disabled={busy} onClick={() => onClose(null)}>
          {copy.page.cancel}
        </Button>
        {ready && (
          <Button type="submit" form={formId} disabled={busy}>
            {copy.page.save}
          </Button>
        )}
      </div>
    </Modal>
  );
}

function TestModal({
  isOpen,
  profile,
  pbxId: initialPbxId,
  onClose,
}: TestOptions & { isOpen: boolean; onClose: (pbxId: string) => void }) {
  const copy = useI18n().messages.registerProfiles.page;
  const detail = useRegisterProfile(profile.id);
  const [pbxId, setPbxId] = useState(initialPbxId);

  return (
    <Modal
      isOpen={isOpen}
      title={`${copy.test} · ${profile.name}`}
      description={formatMessage(copy.testHint, { limit: REGISTER_FAILURE_LIMIT })}
      onExit={() => onClose(pbxId)}
      className={modalClassName}
    >
      {detail.data ? (
        <RegistrationTest profile={detail.data} pbxId={pbxId} onPbxChange={setPbxId} />
      ) : (
        <DetailNotice detail={detail} />
      )}
    </Modal>
  );
}

export function showRegisterProfileModal(options: EditOptions) {
  return overlay.openAsync<string | null>(({ isOpen, close, unmount }) => (
    <ProfileModal
      {...options}
      isOpen={isOpen}
      onClose={(savedId) => {
        close(savedId);
        unmount();
      }}
    />
  ));
}

export function showRegisterTestModal(options: TestOptions) {
  return overlay.openAsync<string>(({ isOpen, close, unmount }) => (
    <TestModal
      {...options}
      isOpen={isOpen}
      onClose={(pbxId) => {
        close(pbxId);
        unmount();
      }}
    />
  ));
}
