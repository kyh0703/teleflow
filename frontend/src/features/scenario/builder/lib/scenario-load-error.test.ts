import { describe, expect, it } from 'vitest';
import { buildScenarioLoadErrorDetails } from './scenario-load-error';

const timestamp = new Date('2026-05-03T12:00:00.000Z');

describe('buildScenarioLoadErrorDetails', () => {
  it('keeps generic Error objects actionable', () => {
    const details = buildScenarioLoadErrorDetails(new Error(), {
      scenarioId: 'scenario-1',
      scenarioName: 'Smoke test',
      timestamp,
    });

    expect(details.cause).toBe('unknown');
    expect(details.title).toBe('Scenario could not be loaded');
    expect(details.description).not.toContain('Failed to load scenario: Error');
    expect(details.diagnostics).toContain('scenario_id: scenario-1');
    expect(details.diagnostics).toContain('scenario_name: Smoke test');
    expect(details.diagnostics).toContain('error_name: Error');
  });

  it('classifies null scenario responses as missing scenarios', () => {
    const details = buildScenarioLoadErrorDetails(
      new Error('Scenario load returned no scenario.'),
      { timestamp }
    );

    expect(details.cause).toBe('missing-scenario');
    expect(details.title).toBe('Scenario not found');
    expect(details.description).toContain('deleted');
  });

  it('classifies sql no-row load failures as missing scenarios', () => {
    const details = buildScenarioLoadErrorDetails(
      new Error('sql: no rows in result set'),
      { timestamp }
    );

    expect(details.cause).toBe('missing-scenario');
    expect(details.title).toBe('Scenario not found');
  });

  it('classifies JSON parse failures as invalid flow data', () => {
    const details = buildScenarioLoadErrorDetails(new SyntaxError('Unexpected token n in JSON'), {
      timestamp,
    });

    expect(details.cause).toBe('invalid-flow-data');
    expect(details.title).toBe('Scenario data could not be read');
    expect(details.diagnostics).toContain('error_name: SyntaxError');
  });

  it('classifies Wails runtime failures separately', () => {
    const details = buildScenarioLoadErrorDetails(
      new Error('Wails runtime binding is not initialized'),
      { timestamp }
    );

    expect(details.cause).toBe('runtime-unavailable');
    expect(details.title).toBe('App runtime is not available');
  });

  it('classifies binding not-found failures as runtime failures', () => {
    const details = buildScenarioLoadErrorDetails(
      new Error('call.byid binding not found'),
      { timestamp }
    );

    expect(details.cause).toBe('runtime-unavailable');
    expect(details.title).toBe('App runtime is not available');
  });

  it('classifies database and permission failures as storage failures', () => {
    const details = buildScenarioLoadErrorDetails(new Error('sqlite database is locked'), {
      timestamp,
    });

    expect(details.cause).toBe('storage-failure');
    expect(details.title).toBe('Scenario storage could not be read');
  });
});
