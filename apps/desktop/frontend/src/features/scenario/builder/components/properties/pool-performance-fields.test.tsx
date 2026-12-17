import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import type { StartPoolNode } from '../../types/scenario';
import { PoolPerformanceFields } from './pool-performance-fields';

function renderPool(initial: Partial<StartPoolNode['data']>, disabled = false) {
  let current = initial;
  function Editor() {
    const [data, setData] = useState(initial);
    return <PoolPerformanceFields data={data} disabled={disabled} onUpdate={(patch) => {
      current = { ...data, ...patch };
      setData(current);
    }} />;
  }
  render(<I18nProvider><Editor /></I18nProvider>);
  return () => current;
}

const fixed = { cps: '4', concurrencyCall: '3', maxCall: '200' };

it('edits the effective first stage without losing subsequent targets, even after removing a stage', () => {
  const current = renderPool({ ...fixed, loadPlan: { stages: [
    { seconds: 10, cps: 6, concurrent: 4 },
    { seconds: 20, cps: 8, concurrent: 6 },
    { seconds: 40, cps: 12, concurrent: 10 },
  ] } });
  expect(screen.getByLabelText('CPS')).toHaveValue(6);
  fireEvent.click(screen.getByRole('button', { name: 'Remove stage 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Increase CPS' }));
  fireEvent.change(screen.getByLabelText('Stage 1 concurrency'), { target: { value: '5' } });
  expect(screen.getByLabelText('Concurrency')).toHaveValue(5);
  expect(current().loadPlan?.stages).toEqual([
    { seconds: 20, cps: 9, concurrent: 5 },
    { seconds: 40, cps: 12, concurrent: 10 },
  ]);
});

it('switches from repeat to fixed without discarding the duration or a zero-loss SLA', () => {
  const current = renderPool({ ...fixed, loadPlan: { maxLossPercent: 0, durationSeconds: 180 } });
  fireEvent.click(screen.getByRole('button', { name: 'Repeat' }));
  fireEvent.change(screen.getByLabelText('Stage 1 seconds'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add stage' }));
  expect(current().loadPlan?.repeat).toBe(true);
  expect(current().loadPlan?.stages?.[0]).toEqual({ seconds: 12, cps: 4, concurrent: 3 });
  fireEvent.click(screen.getByRole('button', { name: 'Fixed' }));
  expect(current().loadPlan).toEqual({ maxLossPercent: 0, durationSeconds: 180 });
  fireEvent.change(screen.getByLabelText('RTP loss above'), { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('Duration limit'), { target: { value: '' } });
  expect(current().loadPlan).toBeUndefined();
});

it('distinguishes a fractional threshold from zero and surfaces out-of-range values before launch', () => {
  const current = renderPool({ ...fixed, loadPlan: { minAsr: 95 } });
  const asr = screen.getByLabelText('ASR below');
  fireEvent.change(asr, { target: { value: '100.5' } });
  expect(asr).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('alert')).toHaveTextContent(/ASR/);
  fireEvent.change(asr, { target: { value: '99.5' } });
  fireEvent.change(screen.getByLabelText('RTP loss above'), { target: { value: '0' } });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(current().loadPlan).toEqual({ minAsr: 99.5, maxLossPercent: 0 });
});

it('locks the entire load profile while inspecting an active run', () => {
  renderPool({ ...fixed, loadPlan: { stages: [{ seconds: 20, cps: 4, concurrent: 3 }], minAsr: 95 } }, true);
  expect(screen.getByRole('button', { name: 'Fixed' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Add stage' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Increase CPS' })).toBeDisabled();
  expect(screen.getByRole('switch', { name: 'Continue after call failure' })).toBeDisabled();
  for (const field of screen.getAllByRole('spinbutton')) expect(field).toBeDisabled();
});
