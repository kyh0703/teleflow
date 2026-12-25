export type RegisterProfile = {
  id: string;
  revision: string;
  name: string;
  interval: number;
  hasDefault: boolean;
  defaultAuthId: string;
  dnCount: number;
};

export type RegisterProfileDetail = RegisterProfile & {
  accounts: { dn: string; authId: string }[];
  ranges: { startDn: string; endDn: string }[];
};

export type RegisterProfileInput = {
  id: string;
  revision: string;
  name: string;
  interval: number;
  default: { authId: string; password: string } | null;
  accounts: { dn: string; authId: string; password: string }[];
  ranges: { startDn: string; endDn: string; password: string }[];
};

export type RegisterApproval = {
  workspaceId: string;
  flowSha256: string;
  profileId: string;
  revision: string;
};

export type RegisterProfileErrorKey =
  | 'required'
  | 'unmatched'
  | 'changed'
  | 'unavailable'
  | 'invalid'
  | 'conflict'
  | 'migrationRequired';
