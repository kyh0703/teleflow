import type { PbxInstanceSettings } from './store/app-settings-store';

export const SIP_TRANSPORTS = ['UDP', 'TCP', 'TLS'] as const;
export const PBX_PEM_PATH_FIELDS = ['tlsCertFile', 'tlsKeyFile', 'tlsCaFile'] as const;

export interface PbxSecuritySettings {
  tlsServerName?: string;
  tlsCaFile?: string;
  tlsCertFile?: string;
  tlsKeyFile?: string;
  srtp?: boolean;
}

export interface PbxNatSettings {
  natBindIp?: string;
  natSipIp?: string;
  natSipPort?: string;
  natMediaIp?: string;
  natSymmetricRtp?: boolean;
}

export function parsePbxNatIp(value: string): string | undefined {
  if (value.includes(':')) {
    if (!/^[a-f\d:.]+$/i.test(value)) return undefined;
    let ip: string;
    try {
      ip = new URL(`http://[${value}]/`).hostname.slice(1, -1);
    } catch (error) {
      if (error instanceof TypeError) return undefined;
      throw error;
    }
    if (ip === '::' || /^(?:ff[\da-f]{2}|fe[89ab][\da-f]):/.test(ip)) return undefined;

    const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(ip);
    if (!mapped) return ip;
    const high = Number.parseInt(mapped[1], 16);
    const low = Number.parseInt(mapped[2], 16);
    value = `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }

  const octets = value.split('.');
  if (octets.length !== 4 || octets.some((octet) => !/^(?:0|[1-9]\d{0,2})$/.test(octet) || Number(octet) > 255)) {
    return undefined;
  }
  const first = Number(octets[0]);
  if (value === '0.0.0.0' || value === '255.255.255.255' || value.startsWith('169.254.') ||
    (first >= 224 && first <= 239)) {
    return undefined;
  }
  return value;
}

export function parsePbxNatPort(value: string): number | undefined {
  if (!/^\+?\d+$/.test(value)) return undefined;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : undefined;
}

function normalizePbxNatIp(value: unknown): string | undefined {
  const ip = typeof value === 'string' ? value.trim() : '';
  return ip ? parsePbxNatIp(ip) ?? ip : undefined;
}

export function getPbxNatSettings(settings: Partial<Record<keyof PbxNatSettings, unknown>>): PbxNatSettings {
  const sipPort = typeof settings.natSipPort === 'number'
    ? String(settings.natSipPort)
    : typeof settings.natSipPort === 'string' ? settings.natSipPort.trim() : '';

  return {
    natBindIp: normalizePbxNatIp(settings.natBindIp),
    natSipIp: normalizePbxNatIp(settings.natSipIp),
    natSipPort: sipPort ? parsePbxNatPort(sipPort)?.toString() ?? sipPort : undefined,
    natMediaIp: normalizePbxNatIp(settings.natMediaIp),
    natSymmetricRtp: settings.natSymmetricRtp === true ? true : undefined,
  };
}

export function getPbxPort(port: string | undefined, transport: string | undefined): string {
  return port?.trim() || (transport?.trim().toUpperCase() === 'TLS' ? '5061' : '5060');
}

export function isPbxPemPath(path: string): boolean {
  return !/[\r\n]/.test(path) && !path.includes('\0') && !path.includes('-----BEGIN ');
}

export function normalizePbxPemPath(value: unknown): string | undefined {
  if (value == null) return undefined;
  const path = typeof value === 'string' ? value.trim() : null;
  if (path === null || !isPbxPemPath(path)) {
    throw new Error('SIP TLS settings require PEM file paths, not PEM contents.');
  }
  return path || undefined;
}

export function getPbxSecuritySettings(
  transport: PbxInstanceSettings['transport'], settings: PbxSecuritySettings
): PbxSecuritySettings {
  const isTls = transport === 'TLS';
  return {
    tlsServerName: isTls ? settings.tlsServerName?.trim() || undefined : undefined,
    tlsCaFile: isTls ? normalizePbxPemPath(settings.tlsCaFile) : undefined,
    tlsCertFile: isTls ? normalizePbxPemPath(settings.tlsCertFile) : undefined,
    tlsKeyFile: isTls ? normalizePbxPemPath(settings.tlsKeyFile) : undefined,
    srtp: isTls && settings.srtp === true,
  };
}

export function getPbxProfileLabel({ name, host, port, transport }: PbxInstanceSettings): string {
  if (name.trim()) return name;
  if (host.trim()) return `${host}:${getPbxPort(port, transport)}`;
  return 'Unnamed SIP';
}
