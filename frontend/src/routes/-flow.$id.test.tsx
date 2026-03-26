import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { FlowScenarioPage } from './flow.$id'

vi.mock('@/features/scenario/builder/components/scenario-builder', () => ({
  ScenarioBuilder: () => <div data-testid="scenario-builder">Scenario Builder</div>,
}))

describe('FlowScenarioPage', () => {
  it('renders the scenario builder page component', () => {
    render(<FlowScenarioPage />)

    expect(screen.getByTestId('scenario-builder')).toBeInTheDocument()
  })
})
