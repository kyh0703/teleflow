import { useMemo } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Gauge, PhoneIncoming, PhoneOutgoing } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { useExecutionInstanceStates, useExecutionNodeStates, useExecutionStore } from '@/features/execution/store/execution-store';
import { getPbxProfileLabel } from '@/features/settings/pbx-profile';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { getPbxStartEndpoint, resolvePbxProfile } from '../../lib/pbx-snapshot';
import { useFlowEditorLoadedScenarioId } from '../../store/flow-editor-context';
import { getPoolRole, isRoleTemplate, isTrunkPoolNodeType, START_POOL_TITLE, TRUNK_POOL_TITLE, type StartPoolNode as StartPoolNodeType } from '../../types/scenario';
import { NodeShell } from './node-shell';
import { nodeMessages } from './node-messages';

const poolCall = /^(?:Phone|Trunk|Start) Pool call /;

export function StartPoolNode({ data, id, selected, type }: NodeProps<StartPoolNodeType>) {
  const { locale, messages } = useI18n();
  const copy = nodeMessages[locale].sip;
  const role = getPoolRole(type, data);
  const template = isRoleTemplate(type, data);
  const inbound = role === 'uas';
  const Icon = inbound ? PhoneIncoming : role === 'uac' ? PhoneOutgoing : Gauge;
  const scenarioId = useFlowEditorLoadedScenarioId();
  const nodeState = useExecutionNodeStates(scenarioId)[id];
  const instanceState = useExecutionInstanceStates(scenarioId)[id];
  const logs = useExecutionStore(state => !template && !inbound && scenarioId && scenarioId === (state.activeScenarioId ?? state.lastRunResult?.scenarioId)
    ? state.actionLogs : undefined);
  const attempts = useMemo(() => {
    if (!logs) return 0;
    let count = 0;
    for (const log of logs) {
      if (log.instanceId === id && poolCall.test(log.message)) count++;
    }
    return count;
  }, [id, logs]);
  const profiles = usePbxInstances();
  const status = nodeState?.status ?? instanceState?.status;
  if (template && role) {
    const label = typeof data.label === 'string' ? data.label.trim() : '';
    return (
      <NodeShell
        nodeId={id} data={data} title={messages.poolRole[role]} icon={<Icon className="size-4" />}
        tone="sipInstance" selected={selected} status={status} showTargetHandle={false}
        summary={label && label !== role.toUpperCase() ? label : messages.poolRole.template}
        detail={messages.poolRole.setupAtRun}
        description={inbound ? messages.poolRole.uasSetup : messages.poolRole.uacSetup}
      />
    );
  }
  const profile = resolvePbxProfile(data, profiles);
  const remote = profile ? getPbxProfileLabel(profile) : getPbxStartEndpoint(data, profiles) ?? copy.noSettings;
  const trunk = isTrunkPoolNodeType(type);
  const range = data.startDn && data.endDn ? `${data.startDn}–${data.endDn}` : copy.notSet;
  const local = data.useCustomLocalEndpoint && data.localPort ? `:${data.localPort}` : messages.sipInstanceProperties.autoLocalEndpointLabel;
  const first = data.loadPlan?.stages?.[0];
  const concurrent = first?.concurrent ?? data.concurrencyCall ?? 1;
  const progress = `${attempts}/${data.maxCall ?? 1}`;
  const mode = data.startPaused ? messages.poolRole.manual : messages.poolRole.automatic;
  const detail = inbound ? (data.startPaused ? mode : messages.poolRole.inbound) : `${first?.cps ?? data.cps ?? 1} CPS · ${progress} ${copy.calls}`;
  const description = `${trunk ? copy.trunkPeer : copy.registrar}: ${remote}\n${copy.local}: ${local}` +
    (inbound ? '' : ` · ${copy.concurrency}: ${concurrent}\n${copy.calls}: ${progress}`) +
    (role ? `\n${mode}` : '');

  return (
    <NodeShell
      nodeId={id} data={data} title={role ? messages.poolRole[role] : trunk ? TRUNK_POOL_TITLE : START_POOL_TITLE} icon={<Icon className="size-4" />}
      tone="sipInstance" selected={selected} status={status} showTargetHandle={false}
      summary={trunk ? `ANI ${data.ani || copy.notSet}` : `DN ${range}`}
      detail={detail}
      description={description}
    />
  );
}
