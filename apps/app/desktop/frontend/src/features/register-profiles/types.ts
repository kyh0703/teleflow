export type RegisterProfile = {
  id: string;
  revision: string;
  name: string;
  hasDefault: boolean;
  defaultAuthId: string;
  dnCount: number;
};

export type RegisterProfileDetail = RegisterProfile & {
  defaultHasPassword: boolean;
  accounts: { dn: string; authId: string; hasPassword: boolean }[];
  ranges: { startDn: string; endDn: string; hasPassword: boolean }[];
};

export type RegisterProfileInput = {
  id: string;
  revision: string;
  name: string;
  default: { authId: string; password: string; keepPassword?: boolean } | null;
  accounts: { dn: string; authId: string; password: string; keepPassword?: boolean }[];
  ranges: { startDn: string; endDn: string; password: string; keepPassword?: boolean }[];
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
  | 'migrationRequired'
  | 'timeout';
