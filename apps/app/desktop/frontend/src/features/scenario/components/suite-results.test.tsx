import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { RegisterProfileErrorKey } from '@/features/register-profiles/types';
import { formatMessage, getTranslations } from '@/lib/i18n/messages';
import { I18nProvider } from '@/lib/i18n/provider';
import { Step } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models';
import { SuiteResults } from './suite-results';

const selection = [{ id: 'alpha', name: 'Alpha' }];

it.each<[string, Step, (copy: Record<RegisterProfileErrorKey, string>) => string]>([
  [
    'could not start without a profile',
    Step.createFrom({ scenarioId: 'alpha', state: 'error', error: 'register_profile_required' }),
    copy => copy.required,
  ],
  [
    'has DNs without an account',
    Step.createFrom({ scenarioId: 'alpha', state: 'error', error: 'start scenario: register_profile_unmatched: 0201, 0202 (+3)' }),
    copy => formatMessage(copy.unmatched, { dns: '0201, 0202 (+3)' }),
  ],
  [
    'ran against a changed profile',
    Step.createFrom({
      scenarioId: 'alpha', state: 'failed',
      outcome: { result: { execution: 'failed', passed: false, error: 'register_profile_changed' } },
    }),
    copy => copy.changed,
  ],
])('explains in the user language a step that %s', (_case, step, explanation) => {
  render(<I18nProvider><SuiteResults selection={selection} steps={[step]} /></I18nProvider>);

  const row = screen.getByRole('row', { name: /Alpha/ });
  expect(row).toHaveTextContent(explanation(getTranslations('en').registerProfiles.errors));
  expect(row).not.toHaveTextContent('register_profile_');
});

it('shows any other step error as the engine reported it', () => {
  const step = Step.createFrom({ scenarioId: 'alpha', state: 'error', error: 'transport udp 192.0.2.10:5060: connection refused' });

  render(<I18nProvider><SuiteResults selection={selection} steps={[step]} /></I18nProvider>);

  expect(screen.getByRole('row', { name: /Alpha/ })).toHaveTextContent('transport udp 192.0.2.10:5060: connection refused');
});
