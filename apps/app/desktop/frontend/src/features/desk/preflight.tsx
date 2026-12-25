import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { KeyRound, RefreshCw, Server } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatRegisterProfileError } from '@/features/register-profiles/api';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { resolveInstanceAssignments } from '@/features/scenario/builder/lib/instance-assignment';
import { isPoolLoadPlan } from '@/features/scenario/builder/lib/pool-load-plan';
import { validateRequiredFields } from '@/features/scenario/builder/lib/validation';
import { isPhoneNodeType, isPhonePoolNodeType, isPoolNodeType, isStartSourceNodeType, isWebSocketServer } from '@/features/scenario/builder/types/scenario';
import { PbxConnection, testPbxConnection, type PbxCheck } from '@/features/settings/components/pbx-connection';
import type { PbxSettingsModalValue } from '@/features/settings/components/pbx-settings-modal';
import { getPbxPort, getPbxWebSocketPath, isSecureSipTransport } from '@/features/settings/pbx-profile';
import { createPbxSettingsSchema } from '@/features/settings/pbx-settings-schema';
import { PreflightDesk } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import type { DeskResources } from '../../../bindings/teleflow/internal/adapters/wails/binding/models';
import { groupSize, type DnRange } from './group-input';
import { coverGroups, useAppliedProfile } from './register-profile';

type Flow = { nodes: Node[]; edges: Edge[] };
const profileSchema = createPbxSettingsSchema();

function registerAuthGroups(nodes: Node[]) {
  const groups: DnRange[] = [];
  for (const { type, data } of nodes) {
    const { startDn, endDn } = data;
    if (isPhonePoolNodeType(type) && data.register !== false && data.registerAuth === true &&
      typeof startDn === 'string' && typeof endDn === 'string') groups.push({ startDn, endDn });
  }
  return groups;
}

function RegisterProfileCheck({ groups, scenarioId, onReady }: {
  groups: DnRange[];
  scenarioId?: string;
  onReady: (ready: boolean) => void;
}) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const copy = messages.registerProfiles.errors;
  const applied = useAppliedProfile(scenarioId);
  const detail = applied.status === 'ready' ? applied.detail : undefined;
  const cover = useMemo(() => detail && coverGroups(detail, groups), [detail, groups]);
  const missing = cover ? cover.total - cover.matched : 0;
  const ready = !!cover && !missing;
  useLayoutEffect(() => {
    onReady(ready);
    return () => onReady(false);
  }, [ready, onReady]);
  const issue = applied.status === 'none' ? copy.required
    : applied.status === 'error' ? formatRegisterProfileError(applied.error, copy)
    : cover && missing ? formatMessage(copy.unmatched, {
      dns: cover.unmatched.join(', ') + (missing > cover.unmatched.length ? ` (+${missing - cover.unmatched.length})` : ''),
    })
    : undefined;
  return <div className="space-y-1 px-3 py-2">
    <div className="flex flex-wrap items-center gap-x-2">
      <KeyRound aria-hidden className="size-3.5 text-muted-foreground" />
      <span className="font-semibold">{ko ? 'REGISTER 프로파일' : 'REGISTER profile'}</span>
      {applied.status === 'ready' && <span className="min-w-0 font-medium wrap-anywhere">{applied.profile.name}</span>}
    </div>
    {issue ? <p role="alert" className="font-medium wrap-anywhere text-destructive">{issue}</p>
      : <p role="status" className="text-muted-foreground tabular-nums">{!cover ? (ko ? '프로파일 확인 중…' : 'Checking the profile…')
        : ko ? `REGISTER 인증을 쓰는 DN ${cover.total.toLocaleString(locale)}개 모두 계정이 있습니다.`
          : `Accounts found for all ${cover.total.toLocaleString(locale)} ${cover.total === 1 ? 'DN' : 'DNs'} that use REGISTER auth.`}</p>}
  </div>;
}

function profileFor(data: Node['data']) {
  const { data: profile } = profileSchema.safeParse({
    name: '', host: data.pbxHost, port: data.pbxPort ?? '', transport: data.pbxTransport ?? 'UDP',
    registerInterval: String(data.registerIntervalSeconds ?? 300), wsPath: data.wsPath,
    tlsServerName: data.tlsServerName, tlsCaFile: data.tlsCaFile, tlsCertFile: data.tlsCertFile, tlsKeyFile: data.tlsKeyFile,
    natBindIp: data.natBindIp, natSipIp: data.natSipIp, natSipPort: data.natSipPort, natMediaIp: data.natMediaIp,
  });
  if (!profile) return;
  const { transport, host, tlsServerName, tlsCertFile, tlsCaFile, tlsKeyFile, natBindIp } = profile;
  if (!isSecureSipTransport(transport) && (tlsServerName || tlsCertFile || tlsCaFile || tlsKeyFile || data.srtp)) return;
  const wsPath = getPbxWebSocketPath(profile.wsPath, transport);
  if (profile.wsPath && !wsPath) return;
  const port = getPbxPort(profile.port, transport);
  const name = `${host}:${port}${wsPath ?? ''} · ${transport}`;
  const key = JSON.stringify([host.toLowerCase(), Number(port), transport, wsPath, tlsServerName, tlsCertFile, tlsCaFile, tlsKeyFile, natBindIp]);
  return { key, profile: { ...profile, name } };
}

function summarize({ nodes, edges }: Flow) {
  const roots = nodes.filter(n => isStartSourceNodeType(n.type));
  const profiles = new Map<string, PbxSettingsModalValue>();
  const { assignedInstanceIds } = resolveInstanceAssignments(nodes, edges);
  const calls = new Set<string>();
  for (const node of nodes) {
    if (node.data.disabled || (node.data.command !== 'MakeCall' && node.data.event !== 'Incoming')) continue;
    const id = assignedInstanceIds.get(node.id);
    if (id) calls.add(id);
  }
  let registrations = 0;
  let signaling = roots.length;
  let legs = 0;
  for (const { type, id, data } of roots) {
    const pool = isPhonePoolNodeType(type);
    const { startDn, endDn, registerCps } = data;
    const size = !pool ? 1 : typeof startDn === 'string' && typeof endDn === 'string'
      ? groupSize({ startDn, endDn }) : 0;
    if (!size || data.template) return;
    if (registerCps !== undefined && (!pool || data.register === false || typeof registerCps !== 'number' ||
      !Number.isInteger(registerCps) || registerCps < 1 || registerCps > 1000)) return;
    const register = !isWebSocketServer(data) && (pool || isPhoneNodeType(type)) && data.register !== false;
    if (register) registrations += size;
    if (register || data.pbxHost) {
      const target = profileFor(data);
      if (!target) return;
      profiles.set(target.key, target.profile);
      if (target.profile.transport !== 'UDP') signaling++;
    }
    if (!calls.has(id) || data.managedReceiver) continue;
    if (data.poolRole === 'uas' || !isPoolNodeType(type)) {
      legs += size;
      continue;
    }
    const stages = data.loadPlan !== undefined && isPoolLoadPlan(data.loadPlan) && data.loadPlan.stages;
    const peak = stages && stages.length ? Math.max(...stages.map(stage => stage.concurrent)) : Number(data.concurrencyCall);
    const paired = data.dispatch && typeof data.dispatch === 'object' && 'peerId' in data.dispatch;
    legs += Math.min(peak, Number(data.maxCall)) * (paired ? 2 : 1);
  }
  if (!roots.length || validateRequiredFields(roots).length || !Number.isSafeInteger(legs)) return;
  return { profiles, registrations, legs, estimated: signaling + 2 * legs };
}

export function DeskPreflight({ flow, scenarioId, onReady }: {
  flow: Flow;
  scenarioId?: string;
  onReady: (ready: boolean) => void;
}) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const summary = useMemo(() => summarize(flow), [flow]);
  const authGroups = useMemo(() => registerAuthGroups(flow.nodes), [flow]);
  const [profiled, setProfiled] = useState(false);
  const [resources, setResources] = useState<DeskResources | null>();
  const [attempt, setAttempt] = useState(0);
  const [checks, setChecks] = useState<Map<string, PbxCheck | undefined>>(() => new Map());
  useEffect(() => {
    let active = true;
    PreflightDesk().then(
      snapshot => { if (active) setResources(snapshot); },
      () => { if (active) setResources(null); },
    );
    return () => { active = false; };
  }, [attempt]);
  const available = resources?.availableFD;
  const problem = !summary ? (ko ? 'PBX 주소, 단말 범위와 부하 설정을 확인하세요.' : 'Check the PBX address, DN ranges and load settings.')
    : resources === null ? (ko ? '실행 권한을 확인하지 못했습니다. 다시 확인하세요.' : 'Could not check run permissions. Retry the local check.')
    : resources?.access === 'production' ? (ko ? '시험 전용 작업공간으로 전환하세요.' : 'Switch to a non-production workspace.')
    : resources && resources.access !== 'allowed' && resources.access !== 'unverified' ? messages.pbxConnection.licenseHint
    : available != null && summary.estimated > available ? (ko ? '사용 가능한 파일 디스크립터가 부족합니다. 동시 통화 수나 수신 단말 수를 줄이세요.' : 'Not enough free file descriptors. Reduce concurrency or the number of listening lines.')
    : undefined;
  const targets = summary ? Array.from(summary.profiles) : [];
  const probing = targets.some(([key]) => checks.get(key)?.status === 'checking');
  const denied = targets.some(([key]) => checks.get(key)?.status === 'license');
  const canProbe = !!resources && !problem && !probing && !denied;
  const ready = canProbe && (!authGroups.length || profiled) &&
    !targets.some(([key]) => checks.get(key)?.status === 'invalid');
  useLayoutEffect(() => { onReady(ready); }, [ready, onReady]);

  function recheck() {
    if (denied) setChecks(previous => {
      const next = new Map(previous);
      for (const [key, check] of next) if (check?.status === 'license') next.delete(key);
      return next;
    });
    setResources(undefined);
    setAttempt(n => n + 1);
  }

  function probe(key: string, profile: PbxSettingsModalValue) {
    void testPbxConnection(profile, update => setChecks(previous => new Map(previous).set(key, update(previous.get(key)))));
  }

  return <section aria-label={ko ? '실행 전 점검' : 'Preflight'} className="min-w-0 divide-y rounded-lg border text-xs leading-5">
    <div className="space-y-1 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2">
        <Server aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="font-semibold">{ko ? '로컬 자원' : 'Local resources'}</span>
        {summary && <span className="tabular-nums text-muted-foreground">{ko
          ? `등록 ${summary.registrations.toLocaleString(locale)}대 · 최대 RTP ${summary.legs.toLocaleString(locale)}회선`
          : `${summary.registrations.toLocaleString(locale)} registrations · ${summary.legs.toLocaleString(locale)} peak RTP legs`}</span>}
        <Button type="button" size="icon-sm" variant="ghost" className="ml-auto size-6" disabled={resources === undefined || probing}
          aria-label={ko ? '로컬 자원 다시 확인' : 'Recheck local resources'}
          onClick={recheck}><RefreshCw aria-hidden /></Button>
      </div>
      <div role="status" className="text-muted-foreground tabular-nums">
        {resources === undefined ? (ko ? '실행 권한과 자원 확인 중…' : 'Checking permissions and resources…')
          : summary && resources && resources.access !== 'production' && <>
            {ko ? `예상 FD ${summary.estimated.toLocaleString(locale)}개` : `Estimated FD use: ${summary.estimated.toLocaleString(locale)}`}
            {' · '}{available == null ? (ko ? '여유 FD 확인 불가' : 'Free descriptors unknown')
              : ko ? `사용 가능 ${available.toLocaleString(locale)} / 한도 ${resources.limitFD.toLocaleString(locale)}`
                : `${available.toLocaleString(locale)} free / ${resources.limitFD.toLocaleString(locale)} limit`}
          </>}
      </div>
      {resources?.access === 'unverified' && <p className="text-muted-foreground">{ko ? '체험판 권한은 요청을 보낼 때 확인합니다.' : 'Trial access will be verified when sending a request.'}</p>}
      {problem && <p role="alert" className="font-medium text-destructive">{problem}</p>}
    </div>
    {authGroups.length > 0 && <RegisterProfileCheck groups={authGroups} scenarioId={scenarioId} onReady={setProfiled} />}
    {targets.length > 0 && <div className="space-y-2 px-3 py-2">
      <p className="text-muted-foreground">{ko ? 'OPTIONS 전송은 선택 사항입니다. 단말 인증은 다음 단계에서 REGISTER로 확인합니다.' : 'OPTIONS is optional. The next step checks authentication with REGISTER.'}</p>
      {targets.map(([key, profile]) => <div key={key} className="min-w-0">
        <p className="font-mono font-medium wrap-anywhere">{profile.name}</p>
        <PbxConnection copy={messages.pbxConnection} name={profile.name} check={checks.get(key)} disabled={!canProbe} onTest={() => probe(key, profile)} />
      </div>)}
    </div>}
  </section>;
}
