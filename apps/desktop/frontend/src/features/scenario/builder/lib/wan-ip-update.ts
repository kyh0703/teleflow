import type { Node } from '@xyflow/react';
import type { AppLocale } from '@/lib/i18n/types';
import { parsePbxNatIp } from '@/features/settings/pbx-profile';
import { isPhoneNodeType } from '../types/scenario';
import { getEffectivePbxNatSipIp, type PbxNatProfile } from './pbx-snapshot';

interface WanIpUpdateIssue {
  field: 'address' | 'setup';
  message: string;
}

export function getWanIpUpdateIssue(
  wanIp: unknown,
  instance: Node | null | undefined,
  profiles?: readonly PbxNatProfile[],
  locale: AppLocale = 'en',
): WanIpUpdateIssue | undefined {
  const ko = locale === 'ko';
  let oldIp: string | undefined;
  if (instance) {
    const { data } = instance;
    if (!isPhoneNodeType(instance.type) || (instance.type !== 'phone' && data.register === false) || data.loopbackPeerId ||
      typeof data.dn !== 'string' || !data.dn.trim()) {
      return { field: 'setup', message: ko ? 'DN이 등록된 전화기 한 대에 연결하세요. 트렁크, 풀과 루프백은 지원하지 않습니다.' : 'Connect to one registered Phone with a DN. Trunks, pools and loopback connections are not supported.' };
    }

    oldIp = parsePbxNatIp(getEffectivePbxNatSipIp(data, profiles));
    if (!oldIp) {
      return { field: 'setup', message: ko ? '먼저 전화기의 PBX 프로필에서 SIP 광고 IP를 설정하세요.' : "Set an Advertised SIP IP in the Phone's PBX profile first." };
    }
  }

  const value = typeof wanIp === 'string' ? wanIp.trim() : '';
  if (!value) {
    return { field: 'address', message: ko ? '새 WAN IP를 입력하세요.' : 'Enter the new WAN IP.' };
  }
  const newIp = parsePbxNatIp(value);
  if (!newIp || newIp === '::1' || newIp.startsWith('127.')) {
    return { field: 'address', message: ko ? '영역 ID와 루프백을 제외한 유니캐스트 IPv4 또는 IPv6 주소를 입력하세요.' : 'Enter a unicast IPv4 or IPv6 address without a zone. Loopback addresses are not allowed.' };
  }
  if (oldIp && oldIp.includes(':') !== newIp.includes(':')) {
    return { field: 'address', message: ko ? '전화기의 SIP 광고 IP와 같은 IP 버전을 사용하세요.' : "Use the same IP family as the Phone's Advertised SIP IP." };
  }
}
