export function gateUnit(metric: string): string {
  switch (metric) {
    case 'asr':
    case 'loss':
      return '%';
    case 'p95':
    case 'jitter':
      return ' ms';
    default:
      return '';
  }
}
