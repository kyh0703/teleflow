let prefix: string | undefined;

export function isWorkspaceId(id: unknown): id is string {
  return typeof id === 'string' && /^(?:default|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(id);
}

export function initializeWorkspaceStorage(id: string) {
  if (!isWorkspaceId(id)) throw new Error('Invalid active workspace');
  const next = id === 'default' ? '' : `teleflow:workspace:${id}:`;
  if (prefix !== undefined && prefix !== next) throw new Error('Workspace storage belongs to a different workspace');
  prefix = next;
}

export function workspaceStorageKey(key: string) {
  if (prefix === undefined) throw new Error('Workspace storage is not initialized');
  return prefix + key;
}
