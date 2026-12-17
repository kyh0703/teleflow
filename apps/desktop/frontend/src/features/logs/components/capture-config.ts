import { z } from 'zod';
import type { Config } from '../capture-api';

export const captureDefaults = {
  host: '', port: '22', user: '', interface: '', address: '',
  sipPort: '5060', rtpStart: '10000', rtpEnd: '20000', duration: '60',
} satisfies Record<keyof Config, string>;

const ip = z.union([z.ipv4(), z.ipv6()]);
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const alias = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i;

function validHost(host: string) {
  if (ip.safeParse(host).success) return true;
  const name = host.replace(/\.$/, '');
  if (name.length > 253 || /^[\d.]+$/.test(name)) return false;
  return name.includes('.') ? name.split('.').every((label) => dnsLabel.test(label)) : alias.test(name);
}

type Problem = 'invalidHost' | 'invalidUser' | 'invalidInterface' | 'invalidAddress' | 'invalidPort' | 'invalidRange' | 'overlap' | 'invalidDuration';

export function parseCaptureConfig(draft: typeof captureDefaults) {
  const config: Config = {
    host: draft.host.trim(), port: Number(draft.port), user: draft.user.trim(),
    interface: draft.interface.trim(), address: draft.address.trim(), sipPort: Number(draft.sipPort),
    rtpStart: Number(draft.rtpStart), rtpEnd: Number(draft.rtpEnd), duration: Number(draft.duration),
  };
  const problems: Partial<Record<keyof Config, Problem>> = {};
  if (config.host && !validHost(config.host)) problems.host = 'invalidHost';
  if (config.user && !/^[a-z0-9_][a-z0-9_.-]{0,63}$/i.test(config.user)) problems.user = 'invalidUser';
  if (config.interface && (!/^[a-z0-9_][a-z0-9_.-]{0,14}$/i.test(config.interface) || /^\d+$/.test(config.interface))) problems.interface = 'invalidInterface';
  if (config.address && !ip.safeParse(config.address).success) problems.address = 'invalidAddress';
  for (const field of ['port', 'sipPort', 'rtpStart', 'rtpEnd'] as const) {
    if (!/^\d+$/.test(draft[field]) || config[field] < 1 || config[field] > 65535) problems[field] = 'invalidPort';
  }
  if (!/^\d+$/.test(draft.duration) || config.duration < 10 || config.duration > 600) problems.duration = 'invalidDuration';
  if (!problems.rtpStart && !problems.rtpEnd) {
    if (config.rtpStart > config.rtpEnd) problems.rtpEnd = 'invalidRange';
    if (config.sipPort >= config.rtpStart && config.sipPort <= config.rtpEnd) problems.sipPort = 'overlap';
  }
  const problem = Object.values(problems)[0];
  const valid = !problem && config.host && config.user && config.interface && config.address;
  return { config: valid ? config : null, problem, problems };
}
