import { flushSync } from 'react-dom';
import { create } from 'zustand';
import type { Node, Edge } from '@xyflow/react';
import { executeTestRun } from '@/features/execution/hooks/use-test-schedule';
import { notifyCompletion } from '@/features/execution/components/test-completion';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { getPoolRole, isPhonePoolNodeType } from '@/features/scenario/builder/types/scenario';
import type { DeskGroup } from './live-desk-model';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { formatRegisterProfileError, registerProfileErrorKey } from '@/features/register-profiles/api';
import { registerApprovalFor, sha256Hex } from '@/features/register-profiles/approval';
import { getTranslations } from '@/lib/i18n/messages';
import type { AppLocale } from '@/lib/i18n/types';
import { RunDeskTest } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import type { Outcome } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';

export type RunSpec = {
  name: string;
  flow: { nodes: Node[]; edges: Edge[] };
  checks: string[];
  registerProfileId?: string;
  registerScenarioId?: string;
};
type Session = {
  runId: string;
  name: string;
  scenarioId: string;
  groups: DeskGroup[];
  registrationOnly: boolean;
  outcome?: Outcome;
  startError?: string;
};
export const useDeskSession = create<{ run?: Session; error?: string }>(() => ({}));

export async function launch(spec: RunSpec, locale: AppLocale) {
  const previous = useDeskSession.getState().run;
  if ((previous && !previous.outcome && !previous.startError) || useExecutionStore.getState().status === 'running')
    throw new Error(locale === 'ko' ? '다른 시험이 실행 중입니다.' : 'Another run is active.');
  const runId = crypto.randomUUID();
  const nodes = new Map(spec.flow.nodes.map(node => [node.id, node]));
  const outgoing = new Map<string, string[]>();
  for (const { source, target } of spec.flow.edges) {
    const list = outgoing.get(source);
    if (list) list.push(target);
    else outgoing.set(source, [target]);
  }
  const groups: DeskGroup[] = [];
  for (const { id, type, data } of spec.flow.nodes) {
    if (!isPhonePoolNodeType(type) || typeof data.startDn !== 'string' || typeof data.endDn !== 'string') continue;
    const managedReceiver = data.managedReceiver === true;
    const role = getPoolRole(type, data) ?? (managedReceiver ? 'uas' : data.dispatch ? 'uac' : undefined);
    const label = typeof data.label === 'string' && data.label !== role?.toUpperCase() && data.label !== `${data.startDn}–${data.endDn}`
      ? redactSip(data.label) : undefined;
    const steps = [];
    const ids = new Set(outgoing.get(id));
    let destination: string | undefined;
    for (const step of ids) {
      const current = nodes.get(step);
      if (!current) continue;
      if (current.data.command === 'MakeCall' && typeof current.data.number === 'string') destination = redactSip(current.data.number);
      if (current.data.disabled !== true) steps.push({ id: step, label: String(current.data.command ?? current.data.event ?? current.type) });
      for (const next of outgoing.get(step) ?? []) ids.add(next);
    }
    if (data.dispatch && typeof data.dispatch === 'object') {
      destination = 'target' in data.dispatch && typeof data.dispatch.target === 'string' ? redactSip(data.dispatch.target) : undefined;
    }
    groups.push({ id, startDn: data.startDn, endDn: data.endDn, role, label, steps, destination, managedReceiver,
      manual: data.startPaused === true, ...(role === 'uac' && {
        cps: Number(data.cps), concurrencyCall: Number(data.concurrencyCall), maxCall: Number(data.maxCall),
      }) });
  }
  const registrationOnly =
    groups.length > 0 && spec.flow.nodes.every((n) => n.type !== 'command' && n.data.event !== 'Incoming');
  const run = { name: spec.name, runId, scenarioId: `desk-${runId}`, groups, registrationOnly };
  useExecutionStore.getState().actions.reset({ clearInspection: false });
  flushSync(() => useDeskSession.setState({ run, error: undefined }));
  const flowJson = JSON.stringify(spec.flow);
  async function start() {
    const approval = await registerApprovalFor({
      scenarioId: spec.registerScenarioId,
      flowSha256: await sha256Hex(flowJson),
      profileId: spec.registerProfileId,
    });
    return RunDeskTest(spec.name, flowJson, spec.checks, runId, approval);
  }
  try {
    const outcome = await executeTestRun('manual', run.scenarioId, () =>
      start().catch((error: unknown) => {
        if (registerProfileErrorKey(error) !== 'changed') throw error;
        return start();
      }),
    );
    useDeskSession.setState({ run: { ...run, outcome } });
    notifyCompletion(outcome, run.name, locale);
  } catch (error) {
    const message = formatRegisterProfileError(error, getTranslations(locale).registerProfiles.errors);
    useDeskSession.setState({ run: { ...run, startError: redactSip(message) } });
  }
}

