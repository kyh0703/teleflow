import { z } from 'zod';
import type { AppLocale } from '@/lib/i18n/types';
import type { PoolLoadPlan, PoolLoadStage, StartPoolNode } from '../types/scenario';
import { poolPerformance } from './pool-performance-messages';

export const MAX_POOL_STAGES = 64;
export const poolTargets = ['cps', 'maxCall', 'concurrencyCall'] as const;
export const stageFields = ['seconds', 'cps', 'concurrent'] as const;
export const stopFields = ['minAsr', 'maxPddMs', 'maxLossPercent', 'maxFailures', 'minSamples'] as const;
const planNumbers = ['durationSeconds', ...stopFields] as const;

export const poolLimits = {
  cps: undefined,
  maxCall: 100_000,
  concurrencyCall: 1_000,
  durationSeconds: 86_400,
  minAsr: 100,
  maxPddMs: 60_000,
  maxLossPercent: 100,
  maxFailures: 100_000,
  minSamples: 100_000,
};

export const stageLimits = {
  seconds: poolLimits.durationSeconds,
  cps: 1_000,
  concurrent: poolLimits.concurrencyCall,
};

const planShape = z.strictObject({
  stages: z.array(z.strictObject({ seconds: z.number(), cps: z.number(), concurrent: z.number() })).optional(),
  repeat: z.boolean().optional(),
  durationSeconds: z.number().optional(),
  minAsr: z.number().optional(),
  maxPddMs: z.number().optional(),
  maxLossPercent: z.number().optional(),
  maxFailures: z.number().optional(),
  minSamples: z.number().optional(),
}) satisfies z.ZodType<PoolLoadPlan>;

function tooManyStages(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'stages' in value &&
    Array.isArray(value.stages) && value.stages.length > MAX_POOL_STAGES;
}

export function isPoolLoadPlan(value: unknown): value is PoolLoadPlan {
  return !tooManyStages(value) && planShape.safeParse(value).success;
}

export function validPoolNumber(field: keyof typeof poolLimits, raw: unknown): boolean {
  const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  const max = poolLimits[field];
  if (max !== undefined && value > max) return false;
  if (field === 'maxLossPercent') return value >= 0;
  return value > 0 && (field === 'minAsr' || Number.isInteger(value));
}

export function validStageNumber(field: keyof PoolLoadStage, value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= stageLimits[field];
}

export function poolLoadPlanIssue(value: unknown, locale: AppLocale = 'en'): string | undefined {
  if (value === undefined) return;
  const copy = poolPerformance[locale];
  if (!isPoolLoadPlan(value)) return tooManyStages(value) ? copy.stageLimit(MAX_POOL_STAGES) : copy.malformed;
  if (value.repeat && !value.stages?.length) return copy.needsStage;
  if (value.stages) {
    for (const [index, stage] of value.stages.entries()) {
      for (const key of stageFields) {
        if (!validStageNumber(key, stage[key])) {
          return copy.wholeNumber(copy.stageLabel(index + 1, copy.stageField[key]), stageLimits[key]);
        }
      }
    }
  }
  for (const key of planNumbers) {
    if (value[key] === undefined || validPoolNumber(key, value[key])) continue;
    if (key === 'minAsr') return copy.invalidAsr;
    if (key === 'maxLossPercent') return copy.invalidLoss;
    return copy.wholeNumber(copy[key], poolLimits[key]);
  }
}

export function poolPerformanceIssue(data: Partial<StartPoolNode['data']>, locale: AppLocale = 'en'): string | undefined {
  const issue = poolLoadPlanIssue(data.loadPlan, locale);
  if (issue) return issue;
  const copy = poolPerformance[locale];
  for (const key of poolTargets) {
    if (!validPoolNumber(key, data[key])) return copy.wholeNumber(copy[key], poolLimits[key]);
  }
}
