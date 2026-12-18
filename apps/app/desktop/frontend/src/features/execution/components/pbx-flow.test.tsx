import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import type { ActionLog, SIPMessageDetail } from '../types/execution';
import { SipTimeline } from './execution-timeline';
import { useExecutionStore } from '../store/execution-store';

function wire(sequence: number, phone: string, direction: 'sent' | 'received', method: string, callId: string, extra: Partial<SIPMessageDetail> = {}): ActionLog {
  return {
    id: String(sequence), sequence, timestamp: 1000, nodeId: '', instanceId: `phone-${phone}`, instanceLabel: phone,
    source: 'sip', message: '', level: 'info', sipMessage: {
      direction, method, callId, cseq: 1, branch: 'shared', raw: `Call-ID: ${callId}\r\nX-Observed: ${sequence}`,
      messageType: extra.responseCode ? 'response' : 'request', routeKind: 'pbx', pbxId: 'lab',
      from: method === 'REGISTER' ? phone : '100', to: method === 'REGISTER' ? undefined : '200', ...extra,
    },
  };
}

const ok = { responseCode: 200, reasonPhrase: 'OK' };
const register = (order: number, phone: string) => [
  wire(order, phone, 'sent', 'REGISTER', `reg-${phone}`), wire(order + 1, phone, 'received', 'REGISTER', `reg-${phone}`, ok),
];
const a = wire(5, '100', 'sent', 'INVITE', 'leg-a');
const b = wire(6, '200', 'received', 'INVITE', 'leg-a');
const linkedA = wire(5, '100', 'sent', 'INVITE', 'leg-a', { correlationToken: 'link' });
const linkedB = wire(6, '200', 'received', 'INVITE', 'leg-b', { correlationToken: 'link' });
const diagram = () => screen.getByTestId('timeline-detail');
const rawPanel = () => screen.getByRole('region', { name: 'Raw SIP Message' });
const lanes = () => [...diagram().querySelectorAll('span[title]')].map((node) => node.getAttribute('title'));
const arrows = () => [...diagram().querySelectorAll('g[role=button]')];
const routes = () => arrows().map((arrow) => arrow.querySelector('desc')?.textContent);

describe('PBX scenario ladder', () => {
  it('separates registration histories without splitting the phone lane across PBXs', () => {
    const registration = (address: string, seq: number) =>
      register(seq, '4000').map((log, i) => ({ ...log, sipMessage: { ...log.sipMessage!, callId: address, ...(i ? { sourceAddr: address } : { destinationAddr: address }) } }));
    render(<SipTimeline callMessages={[]} registerMessages={[...registration('192.0.2.10:5060',1),...registration('192.0.2.20:5060',3)]} />, {wrapper: I18nProvider});
    fireEvent.click(screen.getByRole('button', { name: /192\.0\.2\.10:5060/ }));
    expect(lanes()).toEqual(['4000', 'PBX']);
    expect(routes()).toEqual(['4000 → PBX', 'PBX → 4000']);
    expect(diagram()).not.toHaveTextContent('192.0.2.20:5060');
  });
  it('switches from registration to the call and identifies the unobserved destination without synthesizing traffic', () => {
    const { rerender } = render(<SipTimeline callMessages={[]} registerMessages={register(1, '100')} />, { wrapper: I18nProvider });
    rerender(<SipTimeline callMessages={[a]} registerMessages={register(1, '100')} />);
    expect(lanes()).toEqual(['100', 'PBX', '200']);
    expect(routes()).toEqual(['100 → PBX']);
    expect(within(diagram()).getByText('Not captured')).toBeVisible();
    expect(within(diagram()).queryByText('REGISTER')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /100 Register/ }));
    expect(lanes()).toEqual(['100', 'PBX']);
    expect(routes()).toEqual(['100 → PBX', 'PBX → 100']);
    expect(within(diagram()).getByText('200 OK (REGISTER)')).toBeVisible();
    fireEvent.click(screen.getByLabelText('REGISTER raw SIP message'));
    expect(rawPanel()).toHaveTextContent('X-Observed: 1');
  });

  it('keeps the originating number to the left for a PBX call captured only at the receiver', () => {
    render(<SipTimeline callMessages={[b, wire(7, '200', 'sent', 'INVITE', 'leg-a', ok)]} />, { wrapper: I18nProvider });
    expect(lanes()).toEqual(['100', 'PBX', '200']);
    expect(routes()).toEqual(['PBX → 200', '200 → PBX']);
    expect(within(diagram()).getByText('Not captured')).toBeVisible();
  });

  it('shows each 4000 → PBX → 5000 hop and the reverse 180 on its own chronological line', () => {
    const request = { from: '4000', to: '5000', correlationToken: 'shared-token' };
    const ringing = { ...request, responseCode: 180, reasonPhrase: 'Ringing' };
    const calls = [
      wire(1, '4000', 'sent', 'INVITE', 'caller', request),
      wire(2, '5000', 'received', 'INVITE', 'callee', request),
      wire(3, '5000', 'sent', 'INVITE', 'callee', ringing),
      wire(4, '4000', 'received', 'INVITE', 'caller', ringing),
    ].map((log, i) => ({ ...log, timestamp: log.timestamp + i * 15 }));
    render(<SipTimeline callMessages={calls} />, { wrapper: I18nProvider });
    expect(lanes()).toEqual(['4000', 'PBX', '5000']);
    expect(routes()).toEqual(['4000 → PBX', 'PBX → 5000', '5000 → PBX', 'PBX → 4000']);
    expect(within(diagram()).queryByText('Not captured')).toBeNull();
    const y = arrows().map(arrow => Number(arrow.querySelector('line')!.getAttribute('y1')));
    expect(y.every((value, i) => i === 0 || value > y[i - 1])).toBe(true);
    expect(within(diagram()).getAllByText('Δ 15 ms')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Show elapsed time' }));
    expect(arrows().map(arrow => arrow.querySelector('text')?.textContent)).toEqual(['+0 ms', '+15 ms', '+30 ms', '+45 ms']);
    fireEvent.click(arrows()[3]);
    expect(rawPanel()).toHaveTextContent('X-Observed: 4');
    expect(rawPanel()).not.toHaveTextContent('X-Observed: 3');
  });

  it('preserves microseconds in the ladder, relative clock and selected raw packet', () => {
    const t = new Date(2026, 4, 2, 14, 10, 50, 622).getTime();
    const first = { ...a, timestamp: t, sipMessage: { ...a.sipMessage!, timestampMicros: t * 1000 + 111 } };
    const next = { ...b, timestamp: t, sipMessage: { ...b.sipMessage!, timestampMicros: t * 1000 + 803 } };
    render(<SipTimeline callMessages={[next, first]} />, { wrapper: I18nProvider });
    expect(arrows().map(arrow => arrow.querySelector('text')?.textContent)).toEqual(['14:10:50.622111', '14:10:50.622803']);
    expect(within(diagram()).getByText('Δ 692 µs')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Show elapsed time' }));
    expect(within(diagram()).getByText('+692 µs')).toBeVisible();
    fireEvent.click(arrows()[1]);
    expect(screen.getByText('14:10:50.622803')).toBeVisible();
    expect(rawPanel()).toHaveTextContent('X-Observed: 6');
  });

  it('keeps tied legacy timestamps in capture order without implying zero network delay', () => {
    render(<SipTimeline callMessages={[b, a]} />, { wrapper: I18nProvider });
    expect(routes()).toEqual(['100 → PBX', 'PBX → 200']);
    const [first, second] = arrows();
    expect(Number(second.querySelector('line')!.getAttribute('y1'))).toBeGreaterThan(Number(first.querySelector('line')!.getAttribute('y1')));
    expect(within(diagram()).getByText('Δ <1 ms')).toBeVisible();
    expect(first.querySelector('text')!.textContent).toMatch(/\.\d{3}$/);
  });

  it('measures the forwarded request, not the intervening 100 Trying', () => {
    const trying = wire(6, '100', 'received', 'INVITE', 'leg-a', { responseCode: 100, reasonPhrase: 'Trying' });
    render(<SipTimeline callMessages={[a, { ...trying, timestamp: 1003 }, { ...b, timestamp: 1007 }]} />, { wrapper: I18nProvider });
    expect(routes()).toEqual(['100 → PBX', 'PBX → 100', 'PBX → 200']);
    expect(within(diagram()).getByText('Δ 7 ms')).toBeVisible();
    expect(within(diagram()).queryByText('Δ 4 ms')).toBeNull();
  });

  it('places the caller first even if another phone registered first and preserves identical sent and received packets at the PBX', () => {
    const regs = [...register(1, '200'), ...register(3, '100')];
    const calls = [a, b, wire(7, '200', 'sent', 'INVITE', 'leg-a', ok), wire(8, '100', 'received', 'INVITE', 'leg-a', ok)];
    render(<SipTimeline callMessages={calls} registerMessages={regs} />, { wrapper: I18nProvider });
    expect(lanes()).toEqual(['100', 'PBX', '200']);
    expect(routes()).toEqual(['100 → PBX', 'PBX → 200', '200 → PBX', 'PBX → 100']);
    fireEvent.click(arrows()[1]);
    expect(rawPanel()).toHaveTextContent('X-Observed: 6');
    expect(rawPanel()).not.toHaveTextContent('X-Observed: 5');
  });

  it('keeps six participants distinct from the PBX and preserves their portraits when filtering a call', () => {
    const calls = [a, b, ...['300', '400', '500', '600'].map((phone, i) =>
      wire(7 + i, phone, 'received', 'INVITE', `call-${phone}`, { to: phone }))];
    const view = (query: string) => <SipTimeline callMessages={calls} query={query} />;
    const { rerender } = render(view(''), { wrapper: I18nProvider });
    const portrait = (dn: string) => within(diagram()).getByText(dn).parentElement?.querySelector('img')?.src;
    const portraits = ['100', '200', '300', '400', '500', '600'].map(portrait);
    expect(portraits.every(Boolean)).toBe(true);
    expect(new Set(portraits).size).toBe(6);
    expect(portrait('PBX')).toBeUndefined();
    rerender(view('call-500'));
    expect(portrait('500')).toBe(portraits[4]);
    expect(portrait('100')).toBe(portraits[0]);
  });

  it('keeps the full three-phone run together but filters by evidence, never by the same DN pair or time alone', () => {
    const third = wire(8, '300', 'received', 'INVITE', 'leg-c', { to: '300', correlationToken: 'link' });
    const other = wire(10, '100', 'sent', 'INVITE', 'unrelated');
    const trace = [linkedA, linkedB, third, other];
    const view = (query: string) => <SipTimeline sipMessages={trace} callMessages={[]} query={query} />;
    const { rerender } = render(view(''), { wrapper: I18nProvider });
    expect(lanes()).toEqual(['100', 'PBX', '200', '300']);
    expect(routes()).toEqual(['100 → PBX', 'PBX → 200', 'PBX → 300', '100 → PBX']);
    rerender(view('leg-b'));
    expect(routes()).toEqual(['100 → PBX', 'PBX → 200', 'PBX → 300']);
    fireEvent.click(arrows()[2]);
    expect(rawPanel()).toHaveTextContent('Call-ID: leg-c');
    rerender(view('unrelated'));
    expect(routes()).toEqual(['100 → PBX']);
  });

  it('separates different PBX profiles and ignores ambiguous or re-INVITE-only markers', () => {
    const calls = [linkedA, linkedB, wire(7, '100', 'sent', 'INVITE', 'another', { correlationToken: 'link' }),
      wire(8, '100', 'sent', 'INVITE', 'leg-a', { pbxId: 'other' })];
    const { rerender } = render(<SipTimeline callMessages={calls} query="leg-b" />, { wrapper: I18nProvider });
    expect(routes()).toEqual(['PBX → 200']);
    rerender(<SipTimeline callMessages={[linkedA, wire(6, '200', 'received', 'INVITE', 'leg-b', { inDialog: true, correlationToken: 'link' })]} query="leg-b" />);
    expect(routes()).toEqual(['PBX → 200']);
    rerender(<SipTimeline callMessages={[linkedA, wire(6, '200', 'received', 'INVITE', 'leg-b', { pbxId: 'other', correlationToken: 'link' })]} query="leg-a" />);
    expect(routes()).toEqual(['100 → PBX']);
  });

  it('identifies re-INVITE answers by dialog and transaction without reclassifying the initial INVITE', () => {
    render(<SipTimeline callMessages={[a, wire(6, '100', 'received', 'INVITE', 'leg-a', ok),
      wire(7, '100', 'received', 'INVITE', 'leg-a', { inDialog: true, cseq: 2, branch: 'hold', audioDirection: 'sendonly' }),
      wire(8, '100', 'sent', 'INVITE', 'leg-a', { ...ok, cseq: 2, branch: 'hold' }),
      wire(9, '100', 'received', 'ACK', 'leg-a', { inDialog: true, cseq: 2 }),
    ]} />, { wrapper: I18nProvider });
    expect(screen.getByLabelText('INVITE raw SIP message')).toHaveAccessibleDescription('100 → PBX');
    expect(screen.getByLabelText('re-INVITE raw SIP message')).toHaveAccessibleDescription('PBX → 100');
    expect(screen.getByLabelText('re-INVITE raw SIP message')).toHaveTextContent('sendonly');
    expect(screen.getByLabelText('200 OK (re-INVITE) raw SIP message')).toHaveAccessibleDescription('100 → PBX');
    expect(screen.getByLabelText('200 OK (INVITE) raw SIP message')).toHaveAccessibleDescription('PBX → 100');
  });

  it('uses the selected wire ID for RTP even when the PBX rewrote the Call-ID', () => {
    const sample = { instanceId: 'phone-200', startedAt: 1000, at: 1050, received: 24, lost: 1, lossPercent: 4, jitterMs: 12.31, mos: 3.92, final: true };
    useExecutionStore.setState({ rtpByCall: { ':leg-b': [sample] } });
    try {
      render(<SipTimeline callMessages={[linkedA, linkedB]} />, { wrapper: I18nProvider });
      fireEvent.click(arrows()[1]);
      fireEvent.click(screen.getByRole('button', { name: 'RTP quality' }));
      expect(screen.getByText('12.31')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'SIP signals' }));
      expect(rawPanel()).toHaveTextContent('Call-ID: leg-b');
    } finally {
      useExecutionStore.getState().actions.reset();
    }
  });

  it('shows the observed socket pair per hop even for identical Call-ID, branch and CSeq', () => {
    const x = '192.0.2.4:5062', pbx = '192.0.2.8:5060', y = '[2001:db8::5]:5090';
    const packet = (seq: number, dn: string, direction: 'sent' | 'received', sourceAddr: string, destinationAddr: string, code?: number) =>
      wire(seq, dn, direction, 'INVITE', 'shared', {
        from: '4000', to: '5000', timestampMicros: 1000000 + seq, sourceAddr, destinationAddr,
        transport: 'UDP', responseCode: code, reasonPhrase: code ? 'Ringing' : undefined,
      });
    const calls = [packet(2, '5000', 'received', pbx, y), packet(1, '4000', 'sent', x, pbx),
      packet(4, '4000', 'received', pbx, x, 180), packet(3, '5000', 'sent', y, pbx, 180)];
    render(<SipTimeline callMessages={calls} />, { wrapper: I18nProvider });
    expect(lanes()).toEqual(['4000', 'PBX', '5000']);
    expect(routes()).toEqual(['4000 → PBX', 'PBX → 5000', '5000 → PBX', 'PBX → 4000']);
    expect(arrows().map(row => row.querySelector('[data-wire-path]')?.textContent)).toEqual([
      `${x} → ${pbx}`, `${pbx} → ${y}`, `${y} → ${pbx}`, `${pbx} → ${x}`,
    ]);
    fireEvent.click(arrows()[1]);
    expect(rawPanel()).toHaveTextContent(`UDP ${pbx} → ${y}`);
    expect(rawPanel()).toHaveTextContent('X-Observed: 2');
    expect(rawPanel()).not.toHaveTextContent('X-Observed: 1');
  });

  it('keeps a single direct observation visible without creating an intermediate PBX hop', () => {
    const direct = [a, b, wire(7, '200', 'sent', 'INVITE', 'leg-a', ok)].map((log) =>
      ({ ...log, sipMessage: { ...log.sipMessage!, routeKind: 'direct' as const, pbxId: undefined } }));
    render(<SipTimeline callMessages={direct} />, { wrapper: I18nProvider });
    expect(routes()).toEqual(['100 → 200', '100 → 200', '200 → 100']);
    fireEvent.click(arrows()[2]);
    expect(rawPanel()).toHaveTextContent('X-Observed: 7');
  });

  it('keeps registration separate when returning to all call dialogs', async () => {
    const unrelated = wire(9, '100', 'sent', 'INVITE', 'separate');
    render(<SipTimeline registerMessages={register(1, '200')} callMessages={[linkedA, linkedB, unrelated]} initialSelection="leg-b" />, { wrapper: I18nProvider });
    expect(routes()).toEqual(['100 → PBX', 'PBX → 200']);
    const picker = screen.getByRole('combobox', { name: 'Filter scenario by call' });
    await chooseOption(picker, 'All calls');
    expect(routes()).toEqual(['100 → PBX', 'PBX → 200', '100 → PBX']);
    await chooseOption(picker, /^#2 ·/);
    expect(routes()).toEqual(['100 → PBX']);
    fireEvent.click(arrows()[0]);
    expect(rawPanel()).toHaveTextContent('Call-ID: separate');
  });

  it('opens only the selected call from a log link, with registration still reachable', () => {
    render(<SipTimeline registerMessages={register(1, '100')} callMessages={[a, b]} initialSelection="leg-a" />, { wrapper: I18nProvider });
    expect(routes()).toEqual(['100 → PBX', 'PBX → 200']);
    expect(screen.getByRole('button', { name: /100 Register/ })).toBeVisible();
  });

  it('keeps both direct packets independently selectable without a fictitious PBX', () => {
    const direct = [a,b].map((log) => ({ ...log, sipMessage: { ...log.sipMessage!, routeKind: 'direct' as const, pbxId: undefined } }));
    render(<SipTimeline callMessages={direct} />, { wrapper: I18nProvider });
    expect(routes()).toEqual(['100 → 200', '100 → 200']);
    expect(arrows()[0]).toHaveTextContent('TX');
    expect(arrows()[1]).toHaveTextContent('RX');
    fireEvent.click(arrows()[0]);
    expect(rawPanel()).toHaveTextContent('X-Observed: 5');
    expect(rawPanel()).not.toHaveTextContent('X-Observed: 6');
    fireEvent.click(arrows()[1]);
    expect(rawPanel()).toHaveTextContent('X-Observed: 6');
    expect(rawPanel()).not.toHaveTextContent('X-Observed: 5');
  });
});
