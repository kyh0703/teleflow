import { z } from 'zod';
import type { PbxSettingsModalCopy } from '@/lib/i18n/messages';
import type { PbxConnectionCopy } from './pbx-connection-messages';
import {
  getPbxPemPathIssue,
  isSecureSipTransport,
  isValidPbxAddress,
  isValidWebSocketPath,
  isWebSocketTransport,
  parsePbxNatIp,
  parsePbxNatPort,
  PBX_PEM_PATH_FIELDS,
  REGISTRATION_POLICIES,
  SIP_TRANSPORTS,
} from './pbx-profile';

export type PbxProfileCopy = PbxSettingsModalCopy & { connection: PbxConnectionCopy };

export function isValidRegisterInterval(value: string) {
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 4_294_967_295;
}

export function createPbxSettingsSchema(copy?: PbxProfileCopy) {
  const natIp = z.string().trim().refine((value) => !value || parsePbxNatIp(value) !== undefined, copy?.nat.ipInvalid).optional();
  const port = z.string().trim().refine((value) => !value || (/^\d+$/.test(value) && parsePbxNatPort(value) !== undefined), copy?.nat.portInvalid);

  return z.object({
    name: z.string(),
    host: z.string().trim().refine(isValidPbxAddress, copy?.addressValidationMessage),
    port,
    transport: z.enum(SIP_TRANSPORTS),
    wsPath: z.string({ error: copy?.connection.wsPathInvalid }).optional(),
    registerInterval: z.string().trim().refine(isValidRegisterInterval, copy?.connection.intervalInvalid),
    registrationPolicy: z.enum(REGISTRATION_POLICIES).optional(),
    monitorEnabled: z.boolean().optional(),
    secondaryId: z.string().optional(),
    manualFailback: z.boolean().optional(),
    tlsServerName: z.string().trim().optional(),
    tlsCaFile: z.string().trim().optional(),
    tlsCertFile: z.string().trim().optional(),
    tlsKeyFile: z.string().trim().optional(),
    srtp: z.boolean().optional(),
    natBindIp: natIp,
    natSipIp: natIp,
    natSipPort: z.string().trim().refine((value) => !value || parsePbxNatPort(value) !== undefined, copy?.nat.portInvalid).optional(),
    natMediaIp: natIp,
    natSymmetricRtp: z.boolean().optional(),
  }).superRefine((draft, ctx) => {
    if (draft.natSipPort && !draft.natSipIp && parsePbxNatPort(draft.natSipPort) !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['natSipPort'], message: copy?.nat.portRequiresSipIp });
    }

    if (isWebSocketTransport(draft.transport) && !isValidWebSocketPath(draft.wsPath ?? '')) {
      ctx.addIssue({ code: 'custom', path: ['wsPath'], message: copy?.connection.wsPathInvalid });
    }

    if (!isSecureSipTransport(draft.transport)) return;

    if (draft.tlsServerName && !isValidPbxAddress(draft.tlsServerName)) {
      ctx.addIssue({ code: 'custom', path: ['tlsServerName'], message: copy?.addressValidationMessage });
    }

    for (const field of PBX_PEM_PATH_FIELDS) {
      const issue = getPbxPemPathIssue(field, draft[field]);
      if (issue) ctx.addIssue({ code: 'custom', path: [field], message: copy?.security[issue] });
    }
  });
}
