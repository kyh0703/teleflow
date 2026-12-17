import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SipSourceView } from './sip-source-view';

function tokens(kind: string) {
  return Array.from(document.querySelectorAll(`[data-sip-token="${kind}"]`), (token) => token.textContent);
}

function comparisonRows() {
  return within(screen.getByRole('table')).getAllByRole('row').slice(1).map((row) =>
    within(row).getAllByRole('cell').map((cell) => cell.textContent));
}

describe('SipSourceView', () => {
  it('keeps wire whitespace and markup literal while distinguishing SIP and SDP endpoints from payload IDs', () => {
    const source = [
      'INVITE sip:200@[2001:db8::1]:5061 SIP/2.0',
      'Via: SIP/2.0/UDP 192.0.2.2:5060;rport=5062',
      'X-Note:   <img src=x onerror=alert(1)>',
      '\tfolded  ', '', 'v=0', 'c=IN IP6 ::1', 'm=audio 4000 RTP/AVP 8',
      'a=rtpmap:8 PCMA/8000', 'a=rtcp:4001', 'a=sendrecv', '',
    ].join('\r\n');
    const { container } = render(<SipSourceView source={source} locale="en" />);
    expect(container.querySelector('pre')?.textContent).toBe(source);
    expect(container.querySelector('img')).toBeNull();
    expect(tokens('method')).toEqual(['INVITE']);
    expect(tokens('header')).toEqual(['Via', 'X-Note']);
    expect(tokens('ip')).toEqual(['2001:db8::1', '192.0.2.2', '::1']);
    expect(tokens('port')).toEqual(['5061', '5060', '5062', '4000', '4001']);
    expect(tokens('media')).toEqual(['m=audio']);
    expect(tokens('attribute')).toEqual(['a=rtpmap', 'a=rtcp', 'a=sendrecv']);
  });

  it('recognizes a bare IPv6 address at the start of a plain log rather than inventing a SIP header', () => {
    const source = 'fe80::a:1 connected to [fd12:34::5]:5060\nX-Addr: ::ffff:192.0.2.1';
    render(<SipSourceView source={source} locale="en" />);
    expect(tokens('header')).toEqual(['X-Addr']);
    expect(tokens('ip')).toEqual(['fe80::a:1', 'fd12:34::5', '::ffff:192.0.2.1']);
    expect(tokens('port')).toEqual(['5060']);
  });

  it('distinguishes a response code and CSeq method from other numbers and header values', () => {
    const source = 'SIP/2.0 407 Proxy Authentication Required\nCSeq: 403 REGISTER\nContent-Length:0\n\n';
    render(<SipSourceView source={source} locale="en" />);
    expect(tokens('status')).toEqual(['407']);
    expect(tokens('method')).toEqual(['REGISTER']);
    expect(tokens('port')).toEqual([]);
  });

  it('finds literal text across tokens and wraps keyboard and button navigation inside one viewer', () => {
    const source = 'Via: [::1]:5060\nvia: [::1]:5061\nVia: x:5062';
    const { container } = render(<>
      <SipSourceView source="Via: [::1]:5063" locale="en" />
      <SipSourceView source={source} locale="ko" />
    </>);
    const search = screen.getByRole('searchbox', { name: '원문 검색' });
    const [other, current] = container.querySelectorAll('pre');
    const match = () => current.querySelector('mark[aria-current="true"]')?.textContent;
    fireEvent.change(search, { target: { value: 'vIa: [::1]:50' } });
    expect(other.querySelector('mark')).toBeNull();
    expect(current.textContent).toBe(source);
    expect(match()).toBe('Via: [::1]:50');
    expect(screen.getByText('1/2')).toBeVisible();
    fireEvent.keyDown(search, { key: 'Enter', shiftKey: true });
    expect(match()).toBe('via: [::1]:50');
    expect(screen.getByText('2/2')).toBeVisible();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(match()).toBe('Via: [::1]:50');
    fireEvent.click(screen.getByRole('button', { name: '다음 검색 결과' }));
    expect(match()).toBe('via: [::1]:50');
    fireEvent.change(search, { target: { value: '.*' } });
    expect(current.querySelector('mark')).toBeNull();
    expect(screen.getByRole('button', { name: '이전 검색 결과' })).toBeDisabled();
  });

  it('reveals the sole match again after the reader scrolls away', () => {
    const { container } = render(<SipSourceView source={'Via: proxy\nCall-ID: target'} locale="en" />);
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'target' } });
    const match = container.querySelector<HTMLElement>('mark[aria-current="true"]')!;
    expect(match).toHaveTextContent('target');
    let revealed: Element | undefined;
    match.scrollIntoView = function () { revealed = this; };
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(revealed).toBe(match);
  });

  it('aligns inserted Via and codec lines without displacing later occurrences or hiding real changes', () => {
    const source = ['Via: original', 'Via: relay', 'Record-Route: old', 'Call-ID: a', '', 'v=0',
      'm=audio 4000 RTP/AVP 0 8', 'a=rtpmap:0 PCMU/8000', 'a=rtpmap:8 PCMA/8000', 'a=sendrecv'].join('\r\n');
    const comparison = ['Via: pbx', 'Via: original', 'Via: relay', 'Call-ID: b', '', 'v=0',
      'm=audio 5000 RTP/AVP 0 8', 'a=rtpmap:0 PCMU/8000', 'a=rtpmap:101 telephone-event/8000',
      'a=rtpmap:8 PCMA/8000', 'a=recvonly'].join('\n');
    render(<SipSourceView source={source} comparison={comparison} locale="en" labels={['Caller → PBX', 'PBX → Callee']} />);
    expect(screen.getByRole('columnheader', { name: 'Caller → PBX' })).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'PBX → Callee' })).toBeVisible();
    expect(comparisonRows().slice(0, 4)).toEqual([
      ['', 'Via: pbx'], ['Via: original', 'Via: original'], ['Via: relay', 'Via: relay'], ['Record-Route: old', ''],
    ]);
    expect(screen.getByText('Changed 3')).toBeVisible();
    expect(screen.getByText('Added 2')).toBeVisible();
    expect(screen.getByText('Removed 1')).toBeVisible();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search raw SIP' }), { target: { value: 'via:' } });
    expect(screen.getByText('1/5')).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Changes only' }));
    expect(screen.getByText('1/1')).toBeVisible();
    expect(comparisonRows()).toEqual([
      ['', 'Via: pbx'], ['Record-Route: old', ''], ['Call-ID: a', 'Call-ID: b'],
      ['m=audio 4000 RTP/AVP 0 8', 'm=audio 5000 RTP/AVP 0 8'],
      ['', 'a=rtpmap:101 telephone-event/8000'], ['a=sendrecv', 'a=recvonly'],
    ]);
  });

  it('keeps an empty second capture distinct from single mode and handles identical plain text', () => {
    const { rerender } = render(<SipSourceView source="retry (1)" comparison="" locale="ko" />);
    expect(comparisonRows()).toEqual([['retry (1)', '']]);
    fireEvent.click(screen.getByRole('checkbox', { name: '변경만 보기' }));
    rerender(<SipSourceView source="retry (1)" comparison="retry (1)" locale="ko" />);
    expect(screen.getByText('변경 사항 없음')).toBeVisible();
  });
});
