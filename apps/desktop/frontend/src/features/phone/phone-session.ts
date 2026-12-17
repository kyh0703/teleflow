import { Events } from '@wailsio/runtime';
import { create } from 'zustand';
import { EXECUTION_EVENTS } from '@/features/execution/types/execution';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { redundancySettings, registrationTargets } from '@/features/settings/pbx-redundancy';
import { terminalOptions, type TerminalOptions } from './terminal-options';
import { observeProbe, type ProbeState } from './pbx-monitor';
import { observeRegistrar, type Registrars } from './registrars';
import {
  getPbxNatSettings,
  getPbxPort,
  getPbxSecuritySettings,
  getPbxWebSocketPath,
} from '@/features/settings/pbx-profile';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { Request } from '../../../bindings/teleflow/internal/app/scenario/templates/models';

export const phoneScenario = 'operator-phone';
export type Account = { dn: string; auth: string; password: string; record: boolean };
export function connection(profile: PbxInstanceSettings) {
  const { host, transport, natBindIp } = profile;
  const { tlsServerName, tlsCaFile, tlsCertFile, tlsKeyFile } = getPbxSecuritySettings(transport, profile);
  return {
    host: host.trim(),
    port: Number(getPbxPort(profile.port, transport)),
    transport,
    wsPath: getPbxWebSocketPath(profile.wsPath, transport),
    tlsServerName,
    tlsCaFile,
    tlsCertFile,
    tlsKeyFile,
    natBindIp,
  };
}
export function lineRequest(
  profile: PbxInstanceSettings,
  account: Account,
  profiles: readonly PbxInstanceSettings[],
  options?: TerminalOptions,
  additionalId = '',
): Request {
  const targets = options && registrationTargets(profile, profiles, additionalId);
  if (targets?.issue) throw new Error(targets.issue);
  const { host, port, transport, wsPath } = connection(profile);
  const extension = account.dn.trim();
  return {
    kind: 'pbx-incoming',
    name: 'Softphone',
    extension,
    pbxInstanceId: profile.id,
    pbxHost: host,
    pbxPort: port,
    transport,
    wsPath,
    registerIntervalSeconds: Number(profile.registerInterval),
    recordAudio: account.record,
    ...(targets?.settings ?? redundancySettings(profile, profiles)),
    ...(options && terminalOptions.parse(options)),
    ...getPbxSecuritySettings(transport, profile),
    ...getPbxNatSettings(profile),
    ...(account.password && { authId: account.auth.trim() || extension, authPassword: account.password }),
  };
}
const phases = ['ready', 'dialing', 'incoming', 'connected', 'held', 'ended', 'error'] as const;
export type Phase = (typeof phases)[number];
export type Line = { instanceId: string; phase: Phase; peer: string; sipCallId: string; error: string };
export function readState(value: unknown): Line | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !('instanceId' in value) ||
    typeof value.instanceId !== 'string' ||
    !('phase' in value)
  )
    return;
  const phase = phases.find((item) => item === value.phase);
  if (!phase) return;
  return {
    instanceId: value.instanceId,
    phase,
    peer: 'peer' in value && typeof value.peer === 'string' ? value.peer : '',
    sipCallId: 'sipCallId' in value && typeof value.sipCallId === 'string' ? value.sipCallId : '',
    error: 'error' in value && typeof value.error === 'string' ? value.error : '',
  };
}
export const usePhone = create<{
  lines: Record<string, Line>;
  profile?: PbxInstanceSettings;
  registrars: Registrars;
  probes: ProbeState;
  options?: TerminalOptions;
  selected: string;
}>(() => ({ lines: {}, registrars: {}, probes: {}, selected: '' }));
export function listenPhone() {
  const clear = () => usePhone.setState({ lines: {}, profile: undefined, registrars: {}, probes: {}, options: undefined, selected: '' });
  const off = [
    Events.On('scenario:pbx-monitor', ({ data }) => {
      const { activeScenarioId, logRunId, status } = useExecutionStore.getState();
      if (status !== 'running') return;
      const current = usePhone.getState().probes;
      const probes = observeProbe(current, data, activeScenarioId, logRunId);
      if (probes !== current) usePhone.setState({ probes });
    }),
    Events.On('scenario:registrar', (event) => {
      const state = usePhone.getState();
      const registrars = observeRegistrar(state.registrars, event.data, useExecutionStore.getState().rtpTraffic);
      if (registrars !== state.registrars) usePhone.setState({ registrars });
    }),
    Events.On(EXECUTION_EVENTS.STARTED, (event) => {
      const first = Object.values(usePhone.getState().registrars)[0]?.history[0];
      if (first && (first.logRunId !== event.data?.logRunId || first.scenarioId !== event.data?.scenarioId)) clear();
    }),
    Events.On('scenario:phone-state', (event) => {
      const line = readState(event.data);
      if (line) usePhone.setState((state) => ({ lines: { ...state.lines, [line.instanceId]: line } }));
    }),
    ...[EXECUTION_EVENTS.COMPLETED, EXECUTION_EVENTS.FAILED, EXECUTION_EVENTS.STOPPED].map((name) =>
      Events.On(name, clear),
    ),
  ];
  return () => off.forEach((stop) => stop());
}
