import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { CallCheck } from '../../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import { CallCheckResults, ScenarioTestRuleHint } from './scenario-test-rules';

it('shows received audio quality by call and opens the silent call in the SIP ladder', () => {
  const check = CallCheck.createFrom({
    rule: 'CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO',
    passed: false, calls: 2, passedCalls: 1, failures: [],
    audio: [
      { callId: 'clear-call', instance: 'Caller A', audio: { status: 'audible', windows: 1, audioPackets: 7, nonSilentPackets: 5 } },
      { callId: 'silent-call', instance: 'Caller B', audio: { status: 'silent', windows: 1, audioPackets: 8, nonSilentPackets: 0 } },
    ],
  });
  const opened: string[] = [];
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} ladder={{
    callIds: new Set(['silent-call']), onShowCall: (id) => opened.push(id),
  }} /></I18nProvider>);
  const list = within(screen.getByRole('list', { name: 'Receive audio samples' }));
  expect(list.getByText(/Audible.*5 non-silent \/ 7 audio packets/).closest('li')).toHaveTextContent('clear-call');
  const silent = list.getByText(/Silent.*0 non-silent \/ 8 audio packets/).closest('li')!;
  expect(silent).toHaveTextContent('Caller B');
  fireEvent.click(within(silent).getByRole('button', { name: 'silent-call' }));
  expect(opened).toEqual(['silent-call']);
});

it('opens the rendered inbound leg in the ladder while retaining the unrecorded outbound ID', () => {
  const check = CallCheck.createFrom({
    rule: 'LINK "Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms',
    passed: true, calls: 1, passedCalls: 1, failures: [],
    links: [{
      outboundCallId: 'outbound-id', outboundInstance: 'Caller A',
      inboundCallId: 'inbound-id', inboundInstance: 'Receiver B',
      target: '4002', elapsedMs: 30, passed: true,
    }],
  });
  const opened: string[] = [];
  render(
    <I18nProvider>
      <CallCheckResults checks={[check]} stopped={false} ladder={{
        callIds: new Set(['inbound-id']), onShowCall: (id) => opened.push(id),
      }} />
    </I18nProvider>,
  );

  const inbound = screen.getByRole('button', { name: 'inbound-id' });
  expect(inbound).toBeVisible();
  fireEvent.click(inbound);
  expect(opened).toEqual(['inbound-id']);
  expect(screen.getByText('outbound-id')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'outbound-id' })).not.toBeInTheDocument();
  expect(screen.queryByText(/^Audio to (outbound|inbound) leg/)).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Routing and header checks' })).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Transfer samples' })).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Ring group samples' })).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'PRACK samples' })).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Session timer samples' })).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'NAT samples' })).not.toBeInTheDocument();
});

it('labels the observed RX values separately from the TX comparison values for SAME', () => {
  const check = CallCheck.createFrom({
    rule: 'LINK caller -> receiver BY TOKEN WHERE RX FROM SAME',
    passed: false, calls: 1, passedCalls: 0, failures: [],
    links: [{
      outboundCallId: 'sent-id', outboundInstance: 'caller',
      inboundCallId: 'received-id', inboundInstance: 'receiver', target: '4002', passed: false,
      routingChecks: [{
        direction: 'received', field: 'FROM', operator: 'SAME',
        observed: ['receiver-user'], compared: ['<caller>'], status: 'mismatch', passed: false,
      }],
    }],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const sample = within(screen.getByRole('list', { name: 'Routing and header checks' })).getByRole('listitem');
  expect(within(sample).getByText('RX FROM SAME')).toBeVisible();
  expect(within(sample).getByText('Value mismatch')).toBeVisible();
  expect(within(sample).getByText('Observed RX:').parentElement).toHaveTextContent('receiver-user');
  expect(within(sample).getByText('Compared TX:').parentElement).toHaveTextContent('<caller>');
});

it('distinguishes verified absence from uncaptured and malformed fields', () => {
  const check = CallCheck.createFrom({
    rule: 'LINK caller -> receiver BY TOKEN WHERE TX PRIVACY ABSENT; RX DIVERSION ABSENT; TX HISTORY-INFO ABSENT',
    passed: false, calls: 1, passedCalls: 0, failures: [],
    links: [{
      outboundCallId: 'sent-id', outboundInstance: 'caller',
      inboundCallId: 'received-id', inboundInstance: 'receiver', target: '4002', passed: false,
      routingChecks: [
        { direction: 'sent', field: 'PRIVACY', operator: 'ABSENT', status: 'matched', passed: true },
        { direction: 'received', field: 'DIVERSION', operator: 'ABSENT', status: 'unavailable', passed: false },
        { direction: 'sent', field: 'HISTORY-INFO', operator: 'ABSENT', status: 'malformed', passed: false },
      ],
    }],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const [absent, unavailable, malformed] = within(screen.getByRole('list', {
    name: 'Routing and header checks',
  })).getAllByRole('listitem');
  expect(absent).toHaveTextContent(/TX PRIVACY ABSENT.*Matched.*Field absent/);
  expect(unavailable).toHaveTextContent(/RX DIVERSION ABSENT.*Not captured/);
  expect(unavailable).not.toHaveTextContent('Field absent');
  expect(malformed).toHaveTextContent(/TX HISTORY-INFO ABSENT.*Malformed field/);
  expect(malformed).not.toHaveTextContent('Field absent');
});

it('shows the measured status and packet counts at the receiving endpoint of each direction', () => {
  const check = CallCheck.createFrom({
    rule: 'LINK "Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms AUDIO',
    passed: false, calls: 1, passedCalls: 0, failures: [],
    links: [{
      outboundCallId: 'outbound-id', outboundInstance: 'Caller A',
      inboundCallId: 'inbound-id', inboundInstance: 'Receiver B',
      target: '4002', elapsedMs: 30, passed: false,
      outboundAudio: { status: 'audible', windows: 2, audioPackets: 11, nonSilentPackets: 8 },
      inboundAudio: { status: 'silent', windows: 1, audioPackets: 9, nonSilentPackets: 0 },
    }],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const receivedByCaller = screen.getByText('Audio to outbound leg (Receiver B → Caller A):');
  expect(receivedByCaller).toBeVisible();
  expect(receivedByCaller.parentElement).toHaveTextContent(/Audible.*Windows: 2.*8 non-silent \/ 11 audio packets/);

  const receivedByReceiver = screen.getByText('Audio to inbound leg (Caller A → Receiver B):');
  expect(receivedByReceiver).toBeVisible();
  expect(receivedByReceiver.parentElement).toHaveTextContent(/Silent.*Windows: 1.*0 non-silent \/ 9 audio packets/);
});

it('shows post-resume audio evidence at each receiving endpoint', () => {
  const check = CallCheck.createFrom({
    rule: 'LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO <= 1500ms',
    passed: false, calls: 1, passedCalls: 0, failures: [],
    links: [{
      outboundCallId: 'caller-dialog', outboundInstance: 'caller',
      inboundCallId: 'receiver-dialog', inboundInstance: 'receiver',
      target: '200', elapsedMs: 30, passed: false,
      outboundAudio: { status: 'audible', windows: 1, audioPackets: 4, nonSilentPackets: 3 },
      inboundAudio: { status: 'audible', windows: 1, audioPackets: 12, nonSilentPackets: 9 },
      outboundResume: {
        status: 'recovered', holdOffer: 'sendonly', holdAnswer: 'recvonly',
        resumeOffer: 'sendrecv', resumeAnswer: 'sendrecv', elapsedMs: 0, limitMs: 1500,
      },
      inboundResume: {
        status: 'late', holdOffer: 'inactive', holdAnswer: 'inactive',
        resumeOffer: 'sendrecv', resumeAnswer: 'sendrecv', elapsedMs: 1620, limitMs: 1500,
      },
    }],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const caller = screen.getByText('Resume audio to outbound leg (receiver → caller):').parentElement;
  expect(caller).toHaveTextContent('Recovered');
  expect(caller).toHaveTextContent('Hold SDP (offer / answer): sendonly / recvonly');
  expect(caller).toHaveTextContent('Resume SDP (offer / answer): sendrecv / sendrecv');
  expect(caller).toHaveTextContent('Local resume ACK to third non-silent packet: 0 ms');
  expect(caller).toHaveTextContent('Recovery limit: 1,500 ms');
  expect(screen.getByText('Post-resume audio to outbound leg (receiver → caller):').parentElement)
    .toHaveTextContent('3 non-silent / 4 audio packets');

  const receiver = screen.getByText('Resume audio to inbound leg (caller → receiver):').parentElement;
  expect(receiver).toHaveTextContent('Recovered late');
  expect(receiver).toHaveTextContent('Hold SDP (offer / answer): inactive / inactive');
  expect(receiver).toHaveTextContent('Local resume ACK to third non-silent packet: 1,620 ms');
  expect(screen.getByText('Post-resume audio to inbound leg (caller → receiver):').parentElement)
    .toHaveTextContent('9 non-silent / 12 audio packets');
  expect(screen.getByText('30 ms')).toBeVisible();
});

it('keeps unknown resume statuses visible without inventing timing or SDP evidence', () => {
  const check = CallCheck.createFrom({
    rule: 'LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO',
    passed: false, calls: 1, passedCalls: 0, failures: [],
    links: [{
      outboundCallId: 'caller-dialog', outboundInstance: 'caller',
      inboundCallId: 'receiver-dialog', inboundInstance: 'receiver',
      target: '200', passed: false, inboundResume: { status: 'constructor' },
    }],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const receiver = screen.getByText('Resume audio to inbound leg (caller → receiver):').parentElement;
  expect(receiver).toHaveTextContent('constructor');
  expect(receiver).not.toHaveTextContent(/SDP|ACK|limit/i);
  expect(screen.queryByText(/^Resume audio to outbound leg/)).not.toBeInTheDocument();
  expect(screen.queryByText(/^Post-resume audio/)).not.toBeInTheDocument();
});

it('keeps an accepted REFER distinct from a connected transfer', () => {
  const check = CallCheck.createFrom({
    rule: 'TRANSFER "Transferor" VIA "Peer" TO "Target" NUMBER 300',
    passed: false, calls: 1, passedCalls: 0, failures: [],
    transfers: [{
      transferor: 'Transferor', peer: 'Peer', target: 'Target', number: '300',
      originalCallId: 'original-id', referCode: 202, notifyCode: 0,
      connected: false, originalClosed: false, passed: false,
    }],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const evidence = within(screen.getByRole('list', { name: 'Transfer samples' }));
  expect(evidence.getByText('REFER acceptance:').parentElement).toHaveTextContent('202');
  expect(evidence.getByText('Final NOTIFY sipfrag:').parentElement).toHaveTextContent('Not observed');
  expect(evidence.getByText('Peer–target connection:').parentElement).toHaveTextContent('Not confirmed');
  expect(evidence.getByText('RTP received by peer (Target → Peer):').parentElement).toHaveTextContent('Not measured');
  expect(evidence.getByText('RTP received by target (Peer → Target):').parentElement).toHaveTextContent('Not measured');
  expect(evidence.getByText('Original dialog BYE cleanup:').parentElement).toHaveTextContent('Not confirmed closed');
  expect(evidence.queryByText('Consultation dialog BYE cleanup:')).not.toBeInTheDocument();
});

it('shows which transferred audio direction failed and retains a recorded dialog for troubleshooting', () => {
  const reason = 'Target received only silent RTP';
  const check = CallCheck.createFrom({
    rule: 'TRANSFER "Transferor" VIA "Peer" TO "Target" NUMBER 300',
    passed: false, calls: 1, passedCalls: 0,
    failures: [{ callId: 'target-id', instance: 'Target', step: 'Transferred audio', reason }],
    transfers: [{
      transferor: 'Transferor', peer: 'Peer', target: 'Target', number: '300',
      originalCallId: 'original-id', consultCallId: 'consult-id',
      referCode: 202, notifyCode: 200, peerCallId: 'peer-id', targetCallId: 'target-id',
      connected: true, originalClosed: true, consultClosed: false, passed: false,
      peerAudio: { status: 'audible', windows: 2, audioPackets: 11, nonSilentPackets: 8 },
      targetAudio: { status: 'silent', windows: 1, audioPackets: 9, nonSilentPackets: 0 },
    }],
  });
  const opened: string[] = [];
  render(
    <I18nProvider>
      <CallCheckResults checks={[check]} stopped={false} ladder={{
        callIds: new Set(['target-id']), onShowCall: (id) => opened.push(id),
      }} />
    </I18nProvider>,
  );

  const evidence = within(screen.getByRole('list', { name: 'Transfer samples' }));
  expect(evidence.getByText('Final NOTIFY sipfrag:').parentElement).toHaveTextContent('200');
  expect(evidence.getByText('Peer–target connection:').parentElement).toHaveTextContent('Confirmed on both sides');
  expect(evidence.getByText('RTP received by peer (Target → Peer):').parentElement)
    .toHaveTextContent(/Audible.*8 non-silent \/ 11 audio packets/);
  expect(evidence.getByText('RTP received by target (Peer → Target):').parentElement)
    .toHaveTextContent(/Silent.*0 non-silent \/ 9 audio packets/);
  expect(evidence.getByText('Consultation dialog BYE cleanup:').parentElement).toHaveTextContent('Not confirmed closed');
  expect(screen.getByText(reason)).toBeVisible();
  fireEvent.click(evidence.getByRole('button', { name: 'target-id' }));
  expect(opened).toEqual(['target-id']);
});

it('distinguishes cancelled branches from closed late answers and opens recorded dialogs', () => {
  const check = CallCheck.createFrom({
    rule: 'RINGGROUP caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 WITH desk-c TO 202 <= 500ms',
    passed: true, calls: 1, passedCalls: 1, failures: [],
    ringGroups: [{
      caller: 'caller', outboundCallId: 'caller-dialog', callerConfirmed: true, passed: true, ringSkewMs: 0, limitMs: 500,
      branches: [
        { instance: 'desk-a', number: '200', callId: 'winner-dialog', winner: true, ringing: true, finalCode: 200, inviteAck: true, status: 'winner' },
        { instance: 'desk-b', number: '201', callId: 'cancelled-dialog', winner: false, ringing: true, finalCode: 487, inviteAck: true, cancelCode: 200, status: 'cancelled' },
        { instance: 'desk-c', number: '202', callId: 'late-dialog', winner: false, ringing: true, finalCode: 200, inviteAck: true, byeCode: 200, status: 'late-closed' },
      ],
    }],
  });
  const opened: string[] = [];
  render(
    <I18nProvider>
      <CallCheckResults checks={[check]} stopped={false} ladder={{
        callIds: new Set(['caller-dialog', 'late-dialog']), onShowCall: (id) => opened.push(id),
      }} />
    </I18nProvider>,
  );

  const evidence = within(screen.getByRole('list', { name: 'Ring group samples' }));
  expect(evidence.getByText('Caller confirmation (2xx / ACK):').parentElement).toHaveTextContent('Confirmed');
  expect(evidence.getByText('Ring skew:').parentElement).toHaveTextContent('0 ms');
  expect(evidence.getByText('Skew limit:').parentElement).toHaveTextContent('500 ms');

  const winner = within(evidence.getByText('Winner confirmed').closest('li')!);
  expect(winner.getByText('Expected winner')).toBeVisible();
  expect(winner.getByText('180 Ringing:').parentElement).toHaveTextContent('Observed');
  expect(winner.getByText('INVITE ACK:').parentElement).toHaveTextContent('Observed');

  const cancelled = within(evidence.getByText('Cancelled').closest('li')!);
  expect(cancelled.getByText('INVITE final:').parentElement).toHaveTextContent('487');
  expect(cancelled.getByText('CANCEL response:').parentElement).toHaveTextContent('200');
  expect(cancelled.queryByText('BYE response:')).not.toBeInTheDocument();
  expect(cancelled.getByText('cancelled-dialog')).toBeVisible();
  expect(cancelled.queryByRole('button', { name: 'cancelled-dialog' })).not.toBeInTheDocument();

  const late = within(evidence.getByText('Late answer closed').closest('li')!);
  expect(late.getByText('INVITE final:').parentElement).toHaveTextContent('200');
  expect(late.getByText('BYE response:').parentElement).toHaveTextContent('200');
  expect(late.queryByText('CANCEL response:')).not.toBeInTheDocument();
  fireEvent.click(evidence.getByRole('button', { name: 'caller-dialog' }));
  fireEvent.click(late.getByRole('button', { name: 'late-dialog' }));
  expect(opened).toEqual(['caller-dialog', 'late-dialog']);
});

it('keeps missing and unexpected branches distinct from a wrong Request-URI', () => {
  const check = CallCheck.createFrom({
    rule: 'RINGGROUP caller BY CALL-ID WINNER desk-a TO 200 WITH desk-b TO 201 <= 500ms',
    passed: false, calls: 1, passedCalls: 0, failures: [],
    ringGroups: [{
      caller: 'caller', outboundCallId: 'caller-dialog', callerConfirmed: false, passed: false, limitMs: 500,
      branches: [
        { instance: 'desk-a', number: '200', winner: true, ringing: false, inviteAck: false, status: 'missing' },
        { instance: 'desk-b', number: '201', observedNumber: '901', callId: 'wrong-dialog', winner: false, ringing: false, inviteAck: false, status: 'wrong-target' },
        { instance: 'desk-c', number: '902', callId: 'unexpected-dialog', winner: false, ringing: false, inviteAck: false, status: 'unexpected' },
      ],
    }],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const evidence = within(screen.getByRole('list', { name: 'Ring group samples' }));
  expect(evidence.getByText('Caller confirmation (2xx / ACK):').parentElement).toHaveTextContent('Not confirmed');
  expect(evidence.getByText('Ring skew:').parentElement).toHaveTextContent('Not measured');

  const missing = within(evidence.getByText('Missing branch').closest('li')!);
  expect(missing.getByText('Expected winner')).toBeVisible();
  expect(missing.getByText('INVITE ACK:').parentElement).toHaveTextContent('Not observed');

  const wrongTarget = within(evidence.getByText('Wrong Request-URI user').closest('li')!);
  expect(wrongTarget.getByText('Expected number:').parentElement).toHaveTextContent('201');
  expect(wrongTarget.getByText('Observed number:').parentElement).toHaveTextContent('901');

  const unexpected = within(evidence.getByText('Unexpected branch').closest('li')!);
  expect(unexpected.getByText('Request-URI user:').parentElement).toHaveTextContent('902');
  expect(unexpected.queryByText('Expected number:')).not.toBeInTheDocument();
});

it('shows the received provisional response and its PRACK acknowledgment in the recorded dialog', () => {
  const check = CallCheck.createFrom({
    rule: 'PRACK RX INVITE=183 ON "Caller" <= 1000ms',
    passed: true, calls: 1, passedCalls: 1, failures: [],
    pracks: [{
      instance: 'Caller', callId: 'received-dialog', toTag: 'early-caller', direction: 'received',
      provisionalCode: 183, rseq: 711, inviteCSeq: 42, rackRSeq: 711, rackCSeq: 42, rackMethod: 'INVITE',
      prackCode: 200, retransmissions: 2, elapsedMs: 0, limitMs: 1000, status: 'acknowledged',
    }],
  });
  const opened: string[] = [];
  render(
    <I18nProvider>
      <CallCheckResults checks={[check]} stopped={false} ladder={{
        callIds: new Set(['received-dialog']), onShowCall: (id) => opened.push(id),
      }} />
    </I18nProvider>,
  );

  const evidence = within(screen.getByRole('list', { name: 'PRACK samples' }));
  expect(evidence.getByText('PRACK acknowledged')).toBeVisible();
  expect(evidence.getByText('Received INVITE 183')).toBeVisible();
  expect(evidence.getByText('early-caller')).toBeVisible();
  expect(evidence.getByText('711 42 INVITE')).toBeVisible();
  expect(evidence.getByText('PRACK response:').parentElement).toHaveTextContent('200');
  expect(evidence.getByText('Provisional retransmissions:').parentElement).toHaveTextContent('2');
  expect(evidence.getByText('Elapsed:').parentElement).toHaveTextContent('0 ms');
  expect(evidence.getByText('Limit:').parentElement).toHaveTextContent(/\b1,?000 ms/);
  fireEvent.click(evidence.getByRole('button', { name: 'received-dialog' }));
  expect(opened).toEqual(['received-dialog']);
});

it('distinguishes a mismatched RAck from an unobserved provisional response without inventing timing', () => {
  const check = CallCheck.createFrom({
    rule: 'PRACK TX INVITE=180 ON "Receiver"',
    passed: false, calls: 2, passedCalls: 0, failures: [],
    pracks: [
      {
        instance: 'Receiver', callId: 'mismatch-dialog', toTag: 'early-receiver', direction: 'sent',
        provisionalCode: 180, rseq: 322, inviteCSeq: 24, rackRSeq: 321, rackCSeq: 0, rackMethod: 'INVITE',
        prackCode: 481, retransmissions: 0, status: 'invalid-rack',
      },
      {
        instance: 'Receiver', callId: 'missing-dialog', direction: 'sent',
        provisionalCode: 180, inviteCSeq: 25, retransmissions: 0, status: 'missing-provisional',
      },
    ],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const mismatch = within(screen.getByText('RAck does not match').closest('li')!);
  expect(mismatch.getByText('Sent INVITE 180')).toBeVisible();
  expect(mismatch.getByText('RSeq:').parentElement).toHaveTextContent('322');
  expect(mismatch.getByText('INVITE CSeq:').parentElement).toHaveTextContent('24');
  expect(mismatch.getByText('321 0 INVITE')).toBeVisible();
  expect(mismatch.getByText('PRACK response:').parentElement).toHaveTextContent('481');

  const missing = within(screen.getByText('Provisional response not observed').closest('li')!);
  expect(missing.getByText('Expected provisional response:').parentElement).toHaveTextContent('Sent INVITE 180');
  expect(missing.queryByText('PRACK response:')).not.toBeInTheDocument();
  expect(missing.queryByText('Elapsed:')).not.toBeInTheDocument();
});

it('explains when to require a 422 retry and how long to keep a session timer test open', () => {
  render(<I18nProvider><ScenarioTestRuleHint id="rules" /></I18nProvider>);

  expect(screen.getByText('SESSION TX INVITE ON caller')).toBeVisible();
  expect(screen.getByText('SESSION TX INVITE ON caller REFRESH UPDATE CYCLES 1 RETRY422')).toBeVisible();
  expect(screen.getByText(/RETRY422 only when.*returns 422/)).toBeVisible();
  expect(screen.getByText(/Timeout or Disconnected.*--timeout.*90 seconds.*45 seconds/)).toBeVisible();
});

it('separates the negotiated session interval from measured refresh timing and identifies the next refresher', () => {
  const check = CallCheck.createFrom({
    rule: 'SESSION TX INVITE ON caller REFRESH UPDATE CYCLES 1 RETRY422',
    passed: true, calls: 1, passedCalls: 1, failures: [],
    sessions: [{
      instance: 'caller', callId: 'timer-dialog', toTag: 'confirmed-dialog', direction: 'sent',
      sessionExpires: 90, initialRefresher: 'uas', rejects422: 1, minSE: 90, cycles: 1, expired: false, status: 'refreshed',
      refreshes: [{
        method: 'UPDATE', direction: 'received', cseq: 43, responseCode: 200, elapsedMs: 0, deadlineMs: 90_000,
        sessionExpires: 120, refresher: 'uas', status: 'refreshed',
      }],
    }],
  });
  const opened: string[] = [];
  render(
    <I18nProvider>
      <CallCheckResults checks={[check]} stopped={false} ladder={{
        callIds: new Set(['timer-dialog']), onShowCall: (id) => opened.push(id),
      }} />
    </I18nProvider>,
  );

  const session = within(screen.getByRole('list', { name: 'Session timer samples' }));
  expect(session.getByText('Sent INVITE')).toBeVisible();
  expect(session.getByText('confirmed-dialog')).toBeVisible();
  expect(session.getByText('Initial Session-Expires:').parentElement).toHaveTextContent('90 s');
  expect(session.getByText('Initial refresher:').parentElement).toHaveTextContent('Peer (uas)');
  expect(session.getByText('422 responses:').parentElement).toHaveTextContent('1');
  expect(session.getByText('Min-SE:').parentElement).toHaveTextContent('90 s');
  expect(session.getByText('Completed refresh cycles:').parentElement).toHaveTextContent('1');
  fireEvent.click(session.getByRole('button', { name: 'timer-dialog' }));
  expect(opened).toEqual(['timer-dialog']);

  const refresh = within(session.getByRole('list', { name: 'Refresh samples' }));
  expect(refresh.getByText('Session refreshed')).toBeVisible();
  expect(refresh.getByText('Received UPDATE')).toBeVisible();
  expect(refresh.getByText('CSeq:').parentElement).toHaveTextContent('43');
  expect(refresh.getByText('Final response:').parentElement).toHaveTextContent('200');
  expect(refresh.getByText('Refresh elapsed:').parentElement).toHaveTextContent('0 ms');
  expect(refresh.getByText('Refresh deadline:').parentElement).toHaveTextContent('90,000 ms');
  expect(refresh.getByText('Refresh Session-Expires:').parentElement).toHaveTextContent('120 s');
  expect(refresh.getByText('Refresher:').parentElement).toHaveTextContent('Local (uas)');
});

it('shows an expiry BYE and leaves unknown session timer statuses and missing measurements intact', () => {
  const check = CallCheck.createFrom({
    rule: 'SESSION RX INVITE ON receiver EXPIRES',
    passed: false, calls: 2, passedCalls: 1, failures: [],
    sessions: [
      {
        instance: 'receiver', callId: 'expired-dialog', direction: 'received', sessionExpires: 90, initialRefresher: 'uac',
        rejects422: 0, cycles: 0, byeCode: 200, byeElapsedMs: 90_320, expired: true, status: 'expired',
      },
      {
        instance: 'receiver', callId: 'unknown-dialog', direction: 'received', rejects422: 0, cycles: 0,
        expired: false, status: 'future-session-status',
        refreshes: [{ method: 'INVITE', direction: 'sent', cseq: 7, status: 'future-refresh-status' }],
      },
    ],
  });
  render(<I18nProvider><CallCheckResults checks={[check]} stopped={false} /></I18nProvider>);

  const expired = within(screen.getByText('Session expired').closest('li')!);
  expect(expired.getByText('Received INVITE')).toBeVisible();
  expect(expired.getByText('Session expiry:').parentElement).toHaveTextContent(/:\s*Observed$/);
  expect(expired.getByText('BYE response:').parentElement).toHaveTextContent('200');
  expect(expired.getByText('Expiry BYE elapsed:').parentElement).toHaveTextContent('90,320 ms');
  expect(expired.queryByRole('list', { name: 'Refresh samples' })).not.toBeInTheDocument();

  const unknown = within(screen.getByText('future-session-status').closest('li')!);
  expect(unknown.getByText('Session expiry:').parentElement).toHaveTextContent('Not observed');
  expect(unknown.queryByText('Initial Session-Expires:')).not.toBeInTheDocument();
  expect(unknown.queryByText('BYE response:')).not.toBeInTheDocument();
  expect(unknown.queryByText('Expiry BYE elapsed:')).not.toBeInTheDocument();
  expect(unknown.getByText('future-refresh-status')).toBeVisible();
  expect(unknown.queryByText('Final response:')).not.toBeInTheDocument();
  expect(unknown.queryByText('Refresh elapsed:')).not.toBeInTheDocument();
});

it('diagnoses a NAT RTP source mismatch on one leg without hiding a measured zero on the other', () => {
  const check = CallCheck.createFrom({
    rule: 'LINK caller -> receiver BY TOKEN TO 4200 NAT',
    passed: false, calls: 1, passedCalls: 0, failures: [],
    nats: [{
      outboundCallId: 'nat-out', outboundInstance: 'caller',
      inboundCallId: 'nat-in', inboundInstance: 'receiver', status: 'audio-failed', passed: false,
      registration: {
        callId: 'reg', contact: 'sip:receiver@10.0.0.7:5060;transport=udp',
        sentBy: '10.0.0.7:5060', localSocket: '0.0.0.0:43117', mapped: '198.51.100.8:62000', status: 'translated',
      },
      outboundMedia: {
        audio: { status: 'audible', windows: 1, audioPackets: 8, nonSilentPackets: 7 },
        expectedSource: '192.0.2.20:40000', unexpectedPackets: 0,
      },
      inboundMedia: {
        audio: { status: 'no-rtp', windows: 1, audioPackets: 0, nonSilentPackets: 0 },
        expectedSource: '[2001:db8::20]:40002', unexpectedSource: '[2001:db8::21]:49002', unexpectedPackets: 4,
      },
    }],
  });
  const opened: string[] = [];
  render(
    <I18nProvider>
      <CallCheckResults checks={[check]} stopped={false} ladder={{
        callIds: new Set(['nat-in']), onShowCall: (id) => opened.push(id),
      }} />
    </I18nProvider>,
  );

  const evidence = within(screen.getByRole('list', { name: 'NAT samples' }));
  expect(evidence.getByText('Two-way audio not verified')).toBeVisible();
  expect(evidence.getByText('Receiver REGISTER:').parentElement).toHaveTextContent('Address translated');
  expect(evidence.getByText('REGISTER Call-ID:').parentElement).toHaveTextContent('reg');
  expect(evidence.getByText('Contact:').parentElement).toHaveTextContent('sip:receiver@10.0.0.7:5060;transport=udp');
  expect(evidence.getByText('Via sent-by:').parentElement).toHaveTextContent('10.0.0.7:5060');
  expect(evidence.getByText('Local UDP socket:').parentElement).toHaveTextContent('0.0.0.0:43117');
  expect(evidence.getByText('Mapped address:').parentElement).toHaveTextContent('198.51.100.8:62000');
  const outbound = evidence.getByText('Audio to outbound leg (receiver → caller):').parentElement;
  expect(outbound).toHaveTextContent('7 non-silent / 8 audio packets');
  expect(outbound).toHaveTextContent('Expected RTP source: 192.0.2.20:40000');
  expect(outbound).toHaveTextContent('Unexpected RTP packets: 0');
  const inbound = evidence.getByText('Audio to inbound leg (caller → receiver):').parentElement;
  expect(inbound).toHaveTextContent('No RTP');
  expect(inbound).toHaveTextContent('Expected RTP source: [2001:db8::20]:40002');
  expect(inbound).toHaveTextContent('Unexpected RTP source: [2001:db8::21]:49002');
  expect(inbound).toHaveTextContent('Unexpected RTP packets: 4');
  fireEvent.click(evidence.getByRole('button', { name: 'nat-in' }));
  expect(opened).toEqual(['nat-in']);
});

it('shows how to require registered NAT inbound calling and audio', () => {
  render(<I18nProvider><ScenarioTestRuleHint id="rules" /></I18nProvider>);

  expect(screen.getByText('LINK caller -> receiver BY TOKEN TO 4200 NAT')).toBeVisible();
  expect(screen.getByText(/NAT instead of AUDIO.*UDP REGISTER.*G\.711/)).toBeVisible();
});
