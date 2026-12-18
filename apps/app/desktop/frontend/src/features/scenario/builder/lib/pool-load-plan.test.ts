import { describe, expect, it } from 'vitest';
import { validateRequiredFields, validateScenario } from './validation';

const position = { x: 0, y: 0 };
const stage = { seconds: 30, cps: 5, concurrent: 2 };
const pool = (loadPlan: unknown) => ({
  id: 'pool', type: 'trunkPool', position,
  data: { register: false, cps: '2', maxCall: '200', concurrencyCall: '1', loadPlan },
});

describe('pool performance validation', () => {
  it('keeps legacy fixed rates and accepts a zero-loss limit and fractional ASR', () => {
    const fixed = pool(undefined);
    fixed.data.cps = '1200';
    const staged = pool({
      stages: [{ seconds: 86400, cps: 1000, concurrent: 1000 }, stage], repeat: true,
      durationSeconds: 86400, minAsr: 99.95, maxLossPercent: 0, maxPddMs: 60000,
      maxFailures: 3, minSamples: 20,
    });
    expect(validateRequiredFields([fixed, staged])).toEqual([]);
  });

  it.each([
    null, [], { repeat: 'false' }, { repeat: true, stages: [] }, { stages: {} },
    { stages: [null] }, { stages: Array(65).fill(stage) }, { stages: [stage, { ...stage, cps: 1001 }] },
    { stages: [{ ...stage, concurrent: 1001 }] }, { stages: [{ ...stage, seconds: 0 }] },
    { stages: [{ ...stage, seconds: 86401 }] }, { stages: [{ ...stage, cps: '1' }] },
    { stages: [{ ...stage, duration: 1 }] }, { stages: [{ seconds: 1, cps: 5 }] },
    { durationSeconds: 1.5 }, { durationSeconds: 86401 }, { minAsr: 0 }, { minAsr: 101 },
    { maxPddMs: 60001 }, { maxPddMs: -1 }, { maxLossPercent: -0.1 }, { maxLossPercent: 101 },
    { maxFailures: 0 }, { maxFailures: 100001 }, { minSamples: 0.5 }, { minSamples: 100001 },
    { minASR: 95 }, { maxLossPercent: Number.NaN },
  ].map(loadPlan => ({ loadPlan })))('rejects malformed limits or stages: $loadPlan', ({ loadPlan }) => {
    expect(validateRequiredFields([pool(loadPlan)])).toContainEqual(expect.objectContaining({
      type: 'required-field', nodeId: 'pool',
    }));
  });

  it('does not silently ignore a load plan on a single phone', () => {
    const phone = { id: 'phone', type: 'phone', position, data: { dn: '201', loadPlan: { maxFailures: 3 } } };
    expect(validateRequiredFields([phone])).toContainEqual(expect.objectContaining({ nodeId: 'phone' }));
  });

  it('rejects a later parallel stage only for a per-row incoming filter', () => {
    const single = { ...stage, concurrent: 1 };
    const source = pool({ stages: [single, stage] });
    const csvPool = { ...source, data: { ...source.data, valuesCsv: 'caller\n100\n101\n' } };
    const incoming = { id: 'wait', type: 'event', position, data: { event: 'Incoming', timeout: 3000, calledNumber: '{{caller}}' } };
    const edges = [{ id: 'edge', source: 'pool', target: 'wait' }];
    expect(validateScenario([csvPool, incoming], edges)).toContainEqual(expect.objectContaining({
      nodeId: 'pool', message: expect.stringMatching(/concurren/i),
    }));
    incoming.data.calledNumber = '200';
    expect(validateScenario([csvPool, incoming], edges)).toEqual([]);
  });
});
