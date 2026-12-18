import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppStatusFooter } from './app-status-footer';
import { getTranslations } from '@/lib/i18n/messages';

const scenario = vi.hoisted(() => vi.fn());
vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({ useCurrentFlowScenario: scenario }));
vi.mock('@/features/scenario/store/scenario-store', () => ({ useScenarioSaveStatus: () => 'modified' }));
vi.mock('@/features/workspaces/workspace-bar', () => ({ WorkspaceBar: () => null }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ messages: getTranslations('en') }) }));

describe('AppStatusFooter', () => {
  it('keeps the scenario name and save status in the editor', () => {
    scenario.mockReturnValue({ scenarioId: 'current', scenarioName: 'Transfer rehearsal' });
    render(<AppStatusFooter />);

    const statusFooter = screen.getByLabelText('Application status');

    expect(statusFooter).toHaveTextContent('Transfer rehearsal');
    expect(screen.getByRole('status')).toHaveTextContent(getTranslations('en').scenarioTree.saveStatuses.modified);
  });

  it('has no content to display outside the editor in a single test workspace', () => {
    scenario.mockReturnValue({ scenarioId: null, scenarioName: null });
    render(<AppStatusFooter />);
    expect(screen.getByLabelText('Application status')).toBeEmptyDOMElement();
  });
});
