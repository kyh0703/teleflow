import type { CommandNodeData } from '@/features/scenario/builder/types/scenario';
import { getPbxNatSettings, getPbxPort, getPbxSecuritySettings, getPbxWebSocketPath } from '@/features/settings/pbx-profile';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { Request } from '../../../../bindings/teleflow/internal/app/scenario/templates/models';

export type PbxCallDirection = 'outgoing' | 'incoming';
export type PbxCallKind = 'pbx-outgoing' | 'pbx-incoming';

export type PbxCallTemplateState = {
  profileId: string;
  selectedProfile: PbxInstanceSettings | null;
  extension: string;
  targetNumber: string;
  authId: string;
  password: string;
  duration: string;
  customSeconds: string;
  measureRtp: boolean;
  warnRtp: boolean;
  repeatAudio: boolean;
  recordAudio: boolean;
  audio: Pick<CommandNodeData, 'builtinAudio' | 'filePath'>;
};

export type PbxCallTemplateIssue = 'dnInvalid' | 'destinationInvalid' | 'passwordMissing' | 'durationRange' | 'audioRequired';

export function defaultPbxCallTemplate(profile?: PbxInstanceSettings): PbxCallTemplateState {
  return {
    profileId: profile?.id ?? '',
    selectedProfile: profile ?? null,
    extension: '',
    targetNumber: '',
    authId: '',
    password: '',
    duration: '30',
    customSeconds: '',
    measureRtp: true,
    warnRtp: true,
    repeatAudio: false,
    recordAudio: false,
    audio: { builtinAudio: 'hello-ko' },
  };
}

export function pbxCallSeconds(state: Pick<PbxCallTemplateState, 'duration' | 'customSeconds'>) {
  if (state.duration === 'peer') return 'peer' as const;
  return Number(state.duration === 'custom' ? state.customSeconds : state.duration);
}

function endpointSettings(profile: PbxInstanceSettings) {
  const transport = profile.transport;
  return {
    id: profile.id,
    host: profile.host.trim(),
    port: getPbxPort(profile.port, transport),
    transport,
    wsPath: getPbxWebSocketPath(profile.wsPath, transport) ?? '',
    registerInterval: profile.registerInterval,
    ...getPbxSecuritySettings(transport, profile),
    ...getPbxNatSettings(profile),
  };
}

export function samePbxEndpoint(a: PbxInstanceSettings | null, b: PbxInstanceSettings | null) {
  if (!a || !b) return a === b;
  const left = endpointSettings(a);
  const right = endpointSettings(b);
  return (Object.keys(left) as (keyof typeof left)[]).every(key => left[key] === right[key]);
}

export function validatePbxCallTemplate(direction: PbxCallDirection, state: PbxCallTemplateState): PbxCallTemplateIssue | undefined {
  const extension = state.extension.trim();
  const destination = state.targetNumber.trim();
  if (!extension || !/^\d+$/.test(extension)) return 'dnInvalid';
  if (direction === 'outgoing' && (!destination || !/^[\da-zA-Z*#+._-]+$/.test(destination))) return 'destinationInvalid';
  if (state.authId.trim() && !state.password) return 'passwordMissing';
  const seconds = pbxCallSeconds(state);
  if (seconds !== 'peer' && !(Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400)) return 'durationRange';
  if (state.repeatAudio && !state.audio.builtinAudio && !state.audio.filePath) return 'audioRequired';
  return undefined;
}

export function buildPbxCallTemplateRequest(
  direction: PbxCallDirection,
  name: string,
  state: PbxCallTemplateState,
  profile: PbxInstanceSettings,
): Request & { kind: PbxCallKind } {
  const extension = state.extension.trim();
  const destination = state.targetNumber.trim();
  const seconds = pbxCallSeconds(state);
  const { transport, host } = profile;
  const wsPath = getPbxWebSocketPath(profile.wsPath, transport);
  const kind: PbxCallKind = direction === 'outgoing' ? 'pbx-outgoing' : 'pbx-incoming';
  return {
    kind,
    name,
    extension,
    pbxInstanceId: profile.id,
    pbxHost: host.trim(),
    pbxPort: Number(getPbxPort(profile.port, transport)),
    transport,
    ...(wsPath && { wsPath }),
    registrationPolicy: 'single',
    registerIntervalSeconds: Number(profile.registerInterval),
    ...(seconds === 'peer' ? { waitForPeerHangup: true } : { callDurationSeconds: seconds }),
    measureRtp: state.measureRtp,
    warnRtp: state.measureRtp && state.warnRtp,
    ...(state.recordAudio && { recordAudio: true }),
    ...(state.repeatAudio && (state.audio.builtinAudio ? { builtinAudio: state.audio.builtinAudio } : { audioPath: state.audio.filePath })),
    ...getPbxSecuritySettings(transport, profile),
    ...getPbxNatSettings(profile),
    ...(direction === 'outgoing' && { targetNumber: destination }),
    ...(state.password && { authId: state.authId.trim() || extension, authPassword: state.password }),
  };
}

export function isPbxCallKind(kind: string): kind is PbxCallKind {
  return kind === 'pbx-outgoing' || kind === 'pbx-incoming';
}
