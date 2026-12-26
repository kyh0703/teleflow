import { render, screen } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { isolateRole, RoleReview } from './pool-roles';
import type { RunSpec } from './session';

function pool(id: string, poolRole: 'uac' | 'uas'): Node {
  return {
    id,
    type: 'phonePool',
    position: { x: 0, y: 0 },
    data: {
      poolRole, registerAuth: true, label: id, startDn: '4000', endDn: '4009', pbxHost: 'pbx.example', pbxPort: '5060',
      pbxTransport: 'UDP', cps: 1, concurrencyCall: 1, maxCall: 1,
    },
  };
}

it('reviews a group by its DNs, name and PBX without an auth label or any input', () => {
  const view = render(
    <I18nProvider>
      <RoleReview node={pool('Agents', 'uas')} onChange={vi.fn()} />
    </I18nProvider>,
  );
  const review = screen.getByText('4000–4009').closest('section');
  expect(review).toHaveTextContent('pbx.example:5060 · UDP');
  expect(review).not.toHaveTextContent(/auth|Agents/i);
  expect(document.querySelector('input')).toBeNull();
  view.rerender(
    <I18nProvider>
      <RoleReview node={pool('Agents', 'uas')} bound onChange={vi.fn()} />
    </I18nProvider>,
  );
  expect(review).toHaveTextContent('Agents');
  expect(review).not.toHaveTextContent(/auth/i);
});

it('isolates one group for a solo run under the same profile selection', () => {
  const spec: RunSpec = {
    name: 'Mixed',
    checks: ['REGISTER=200'],
    registerScenarioId: 'scenario-1',
    registerProfileId: 'poc',
    flow: {
      nodes: [
        pool('a', 'uac'),
        { id: 'dial', type: 'command', position: { x: 0, y: 0 }, data: { command: 'MakeCall', number: '8000' } },
        pool('b', 'uas'),
      ],
      edges: [{ id: 'a-dial', source: 'a', target: 'dial' }],
    },
  };
  const solo = isolateRole(spec, 'a');
  expect(solo.flow.nodes.map((node) => node.id)).toEqual(['a', 'dial']);
  expect(solo).toMatchObject({ registerScenarioId: 'scenario-1', registerProfileId: 'poc' });
  expect(solo.name).toContain('4000–4009');
});
