import { render, screen } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { isolateRole, RoleReview } from './pool-roles';
import type { RunSpec } from './session';

function pool(id: string, poolRole: 'uac' | 'uas', registerAuth: boolean): Node {
  return {
    id,
    type: 'phonePool',
    position: { x: 0, y: 0 },
    data: {
      poolRole, registerAuth, label: id, startDn: '4000', endDn: '4009', pbxHost: 'pbx.example', pbxPort: '5060',
      pbxTransport: 'UDP', cps: 1, concurrencyCall: 1, maxCall: 1,
    },
  };
}

it.each([
  [true, 'REGISTER auth'],
  [false, 'No auth'],
])('tells whether the group registers with auth (%s) and asks for no password', (registerAuth, label) => {
  render(
    <I18nProvider>
      <RoleReview node={pool('a', 'uas', registerAuth)} onChange={vi.fn()} />
    </I18nProvider>,
  );
  expect(screen.getByText(label)).toBeVisible();
  expect(document.querySelector('input')).toBeNull();
});

it('isolates one group for a solo run under the same profile selection', () => {
  const spec: RunSpec = {
    name: 'Mixed',
    checks: ['REGISTER=200'],
    registerScenarioId: 'scenario-1',
    registerProfileId: 'poc',
    flow: {
      nodes: [
        pool('a', 'uac', true),
        { id: 'dial', type: 'command', position: { x: 0, y: 0 }, data: { command: 'MakeCall', number: '8000' } },
        pool('b', 'uas', false),
      ],
      edges: [{ id: 'a-dial', source: 'a', target: 'dial' }],
    },
  };
  const solo = isolateRole(spec, 'a');
  expect(solo.flow.nodes.map((node) => node.id)).toEqual(['a', 'dial']);
  expect(solo).toMatchObject({ registerScenarioId: 'scenario-1', registerProfileId: 'poc' });
  expect(solo.name).toContain('4000–4009');
});
