import { useExecutionStore } from '@/features/execution/store/execution-store';
import { dnBlocks } from '@/features/register-profiles/coverage';
import { DESK_SCENARIO_ID } from '@/features/register-profiles/overlay-store';
import type { RegisterProfileDetail } from '@/features/register-profiles/types';
import { isSingleRegistration } from '@/features/settings/pbx-redundancy';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { AppLocale } from '@/lib/i18n/types';
import { StopMonitoredTest } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { maxLines, type Group } from './group-input';
import { composeRegistration } from './plan';
import { launch, useDeskSession } from './session';

export const REGISTER_FAILURE_LIMIT = 3;

function pools(profile: RegisterProfileDetail) {
  const groups: Group[] = [];
  for (const { startDn, endDn, count } of dnBlocks(profile)) {
    const first = BigInt(startDn);
    const dn = (offset: number) => (first + BigInt(offset)).toString().padStart(startDn.length, '0');
    for (let offset = 0; offset < count; offset += maxLines) {
      groups.push({ startDn: dn(offset), endDn: count - offset > maxLines ? dn(offset + maxLines - 1) : endDn });
    }
  }
  return groups;
}

export async function runRegisterCheck({ profile, pbx, locale }: {
  profile: RegisterProfileDetail;
  pbx: PbxInstanceSettings;
  locale: AppLocale;
}): Promise<void> {
  const ko = locale === 'ko';
  const groups = pools(profile);
  if (!groups.length)
    throw new Error(ko ? '이 프로파일에는 등록할 숫자 DN이 없습니다.' : 'This profile has no numeric DN to register.');
  if (!pbx.host.trim() || !isSingleRegistration(pbx.registrationPolicy))
    throw new Error(ko ? '단일 등록 PBX를 선택하세요.' : 'Select a single registrar.');
  const previous = useDeskSession.getState().run;
  const ended = launch(
    {
      name: `${ko ? '등록 테스트' : 'Registration test'} · ${profile.name} · ${pbx.name || pbx.host}`,
      flow: composeRegistration(
        groups,
        { registerCps: '20', codec: 'both', hold: '1', registerAuth: true, failureLimit: REGISTER_FAILURE_LIMIT },
        pbx,
      ),
      checks: ['REGISTER=200'],
      registerScenarioId: DESK_SCENARIO_ID,
      registerProfileId: profile.id,
    },
    locale,
  );
  const run = useDeskSession.getState().run;
  if (!run || run === previous) return ended;
  let stopping = false;
  const release = useExecutionStore.subscribe((state) => {
    if (stopping) return;
    const registered =
      state.registrationScenarioId === run.scenarioId && run.groups.every(({ id }) => state.registrations[id]?.done);
    if (!registered && state.status !== 'failed') return;
    stopping = true;
    void StopMonitoredTest(run.runId).catch(() => undefined);
  });
  await ended.finally(release);
  const startError = useDeskSession.getState().run?.startError;
  useDeskSession.setState({ run: undefined });
  if (startError) throw new Error(startError);
}
