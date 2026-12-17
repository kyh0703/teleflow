import { parseValuesCsv } from '@/features/scenario/builder/lib/values-csv';

export type Group = {
  startDn: string;
  endDn: string;
  authPassword: string;
  dnAccounts?: { dn: string; authId: string; password: string }[];
};

export type Match = {
  mode: 'sequential' | 'random' | 'roundRobin' | 'pilot' | 'queue' | 'csv' | 'external' | 'listen';
  target: string;
  pairs?: { from: string; to: string }[];
};

const maxLines = 10_000;
const isDn = (dn: string) => /^\d+$/.test(dn) && Number.isSafeInteger(Number(dn));
const formatDn = (group: Group, dn: number) => String(dn).padStart(group.startDn.length, '0');
const validPassword = (password: string) => password.trim().length > 0 && !/\p{Cc}/u.test(password);
export const validTarget = (target: string) => /^\+?[0-9*#]+$/.test(target);

export function groupSize(group: Group) {
  const { startDn, endDn } = group;
  if (!isDn(startDn) || !isDn(endDn) || formatDn(group, Number(endDn)) !== endDn) return 0;
  const count = Number(endDn) - Number(startDn) + 1;
  return count > 0 && count <= maxLines ? count : 0;
}

function includesDn(group: Group, dn: string) {
  const number = Number(dn);
  return number >= Number(group.startDn) && number <= Number(group.endDn) && formatDn(group, number) === dn;
}

export function inputError(group: Group, ko: boolean): string | undefined {
  const { startDn, endDn, authPassword, dnAccounts } = group;
  if (!isDn(startDn) || !isDn(endDn)) return ko ? '유효한 내선 번호를 숫자로 입력하세요.' : 'Use digits only for each DN.';
  if (Number(endDn) < Number(startDn))
    return ko ? '끝 DN은 시작 DN보다 작을 수 없습니다.' : 'End DN cannot precede start DN.';
  if (formatDn(group, Number(endDn)) !== endDn) {
    return ko ? '시작 DN과 끝 DN의 앞자리 0을 맞추세요.' : 'Use consistent leading zeros for the DN range.';
  }
  const size = Number(endDn) - Number(startDn) + 1;
  if (size > maxLines) return ko ? '그룹당 최대 10,000대까지 설정할 수 있습니다.' : 'Use up to 10,000 lines per group.';
  if (!dnAccounts) {
    if (authPassword && !validPassword(authPassword)) {
      return ko
        ? '공백만 있거나 제어 문자가 있는 비밀번호는 사용할 수 없습니다.'
        : 'Remove control characters or a whitespace-only password.';
    }
    return;
  }
  if (authPassword)
    return ko ? '공통 비밀번호와 CSV 중 하나만 사용하세요.' : 'Use either a shared password or a CSV, not both.';
  const coverage = ko ? '연속된 DN을 빠짐없이 한 번씩만 입력하세요.' : 'Include each DN in a continuous range exactly once.';
  if (dnAccounts.length !== size) return coverage;
  const seen = new Set<string>();
  for (const { dn, authId, password } of dnAccounts) {
    if (!includesDn(group, dn) || seen.has(dn)) return coverage;
    if (!authId.trim() || /["\\\p{Cc}]/u.test(authId) || !validPassword(password)) {
      return ko ? '각 DN의 인증 ID와 비밀번호를 확인하세요.' : 'Check the auth ID and password for each DN.';
    }
    seen.add(dn);
  }
}

function pairError(pairs: Match['pairs'], caller: Group, receiver: Group, ko: boolean) {
  if (!pairs?.length || pairs.length > 100_000) {
    return ko ? '발신·착신 번호를 1~100,000쌍 입력하세요.' : 'Enter 1 to 100,000 caller and receiver pairs.';
  }
  const index = pairs.findIndex(({ from, to }) => !includesDn(caller, from) || !includesDn(receiver, to));
  if (index !== -1)
    return ko ? `${index + 1}번째 번호 쌍이 단말 그룹에 없습니다.` : `Pair ${index + 1} is outside the configured groups.`;
}

export function groupError(
  caller: Group,
  receiver: Group,
  match: Match,
  registrationOnly: boolean,
  ko: boolean,
): string | undefined {
  if (!registrationOnly && match.mode === 'listen') return inputError(receiver, ko);
  const callerIssue = inputError(caller, ko);
  if (registrationOnly) return callerIssue;
  if (callerIssue) return `${ko ? '발신 그룹' : 'Caller group'}: ${callerIssue}`;
  const queue = match.mode === 'pilot' || match.mode === 'queue';
  if (queue && !match.target) return ko ? '큐 대표번호를 입력하세요.' : 'Enter the queue number.';
  if ((match.mode === 'external' || queue) && !validTarget(match.target)) {
    return ko
      ? '목적지 번호는 숫자, *, #과 맨 앞의 +만 사용할 수 있습니다.'
      : 'Enter a destination using digits, *, # and an optional leading +.';
  }
  if (match.mode === 'external') return;
  const receiverIssue = inputError(receiver, ko);
  if (receiverIssue) return `${ko ? '착신 그룹' : 'Receiver group'}: ${receiverIssue}`;
  const last = Math.min(Number(caller.endDn), Number(receiver.endDn));
  if (
    last >= Math.max(Number(caller.startDn), Number(receiver.startDn)) &&
    formatDn(caller, last) === formatDn(receiver, last)
  ) {
    return ko ? '발신 그룹과 착신 그룹의 DN이 겹칩니다.' : 'Caller and receiver DNs overlap.';
  }
  if (match.mode === 'sequential' && groupSize(caller) !== groupSize(receiver)) {
    return ko
      ? '순차 매칭은 발신·착신 단말 수가 같아야 합니다.'
      : 'Sequential matching needs equal numbers of callers and receivers.';
  }
  if (match.mode === 'csv') return pairError(match.pairs, caller, receiver, ko);
}

function rowsFor(text: string, header: string) {
  try {
    const { columns, rows } = parseValuesCsv(text);
    if (columns.join(',') === header) return rows;
  } catch {
    return;
  }
}

export function parseAccounts(text: string, ko: boolean): Group | string {
  const rows = rowsFor(text, 'dn,authid,password');
  if (!rows)
    return ko
      ? 'CSV 첫 줄에 dn,authId,password를 쓰고 각 행에 세 값을 입력하세요.'
      : 'Use a dn,authId,password header and three values per row.';
  if (rows.length > maxLines) return ko ? 'CSV는 최대 10,000행까지 지원합니다.' : 'Use up to 10,000 account rows.';
  const dnAccounts: NonNullable<Group['dnAccounts']> = [];
  let startDn = rows[0][0].trim();
  let endDn = startDn;
  for (const [rawDn, authId, password] of rows) {
    const dn = rawDn.trim();
    if (!isDn(dn) || /\p{Cc}/u.test(authId))
      return ko ? 'CSV의 DN과 인증 ID를 확인하세요.' : 'Check the DN and auth ID in each CSV row.';
    if (Number(dn) < Number(startDn)) startDn = dn;
    if (Number(dn) > Number(endDn)) endDn = dn;
    dnAccounts.push({ dn, authId: authId.trim(), password });
  }
  const group = { startDn, endDn, authPassword: '', dnAccounts };
  return inputError(group, ko) ?? group;
}

export function parsePairs(text: string, caller: Group, receiver: Group, ko: boolean): NonNullable<Match['pairs']> | string {
  const csv = /^\s*"?\d/.test(text) ? `from,to\n${text.trimStart()}` : text;
  const rows = rowsFor(csv, 'from,to');
  if (!rows) return ko ? '한 줄에 발신 DN,착신 DN을 한 쌍씩 입력하세요.' : 'Enter one caller DN,receiver DN pair per line.';
  const pairs = rows.map(([from, to]) => ({ from: from.trim(), to: to.trim() }));
  return pairError(pairs, caller, receiver, ko) ?? pairs;
}
