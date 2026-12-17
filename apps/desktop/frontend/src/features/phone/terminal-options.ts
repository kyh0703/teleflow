import { z } from 'zod';

export const refreshMethods = ['NONE', 'UPDATE', 'OPTIONS', 'INVITE'] as const;
export const terminalDefaults = {
  monitorEnabled: false,
  monitorIntervalSeconds: 60,
  monitorFailureLimit: 3,
  sessionRefreshMethod: 'NONE',
  sessionRefreshIntervalSeconds: 1800,
} as const;

export const terminalOptions = z.object({
  monitorEnabled: z.boolean().optional(),
  monitorIntervalSeconds: z.number().int().min(1).max(86400).optional(),
  monitorFailureLimit: z.number().int().min(1).max(100).optional(),
  sessionRefreshMethod: z.enum(refreshMethods).optional(),
  sessionRefreshIntervalSeconds: z.number().int().min(90).max(86400).optional(),
});
export type TerminalOptions = z.infer<typeof terminalOptions>;
