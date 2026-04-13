const EVENT_NAME_ALIASES: Record<string, string> = {
  INCOMING: 'Incoming',
  DISCONNECTED: 'Disconnected',
  RINGING: 'Alerted',
  CONNECTED: 'Connected',
  TIMEOUT: 'Timeout',
  HELD: 'Held',
  RETRIEVED: 'Retrieved',
  TRANSFERRED: 'Transferred',
  DTMFReceived: 'DtmfReceived',
};

export function normalizeEventName(eventName: string): string {
  return EVENT_NAME_ALIASES[eventName] ?? eventName;
}

export function formatEventLabel(eventName: string): string {
  return normalizeEventName(eventName);
}
