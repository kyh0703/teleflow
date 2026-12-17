import { createContext, useContext, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { CallCheck, ConnectedAudioEvidence, NATEvidence, ResumeAudioEvidence, RoutingHeaderEvidence, SessionTimerEvidence } from '../../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import { RunLogCallLink } from '@/features/logs/components/run-log-call-link';

const RunLogIdContext = createContext<string | undefined>(undefined);

export function ScenarioTestRuleHint({ id, className }: { id: string; className?: string }) {
  const { messages: { scenarioTest: copy } } = useI18n();
  return (
    <div id={id} className={cn('min-w-0 space-y-1 text-xs text-muted-foreground', className)}>
      <p>{copy.syntax}</p>
      <p>{copy.callSyntax}</p>
      <code className="block break-words text-foreground">{'CALL TX INVITE -> RX INVITE=180 -> RX INVITE=200 <= 1500ms -> TX ACK'}</code>
      <code className="block break-words text-foreground">{'CALL TX INVITE -> RX INVITE=183 SDP=PCMU -> RX EARLY-RTP=PCMU <= 500ms'}</code>
      <p>{copy.earlyMediaSyntax}</p>
      <code className="block break-words text-foreground">{'CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO'}</code>
      <p>{copy.callAudioSyntax}</p>
      <p>{copy.prackSyntax}</p>
      <code className="block break-words text-foreground">{'PRACK RX INVITE=183 ON "Caller" <= 1000ms'}</code>
      <code className="block break-words text-foreground">{'PRACK TX INVITE=180 ON "Receiver"'}</code>
      <p>{copy.prackSetup}</p>
      <p>{copy.sessionSyntax}</p>
      <code className="block break-words text-foreground">{'SESSION TX INVITE ON caller'}</code>
      <code className="block break-words text-foreground">{'SESSION RX INVITE ON receiver EXPIRES'}</code>
      <p>{copy.sessionRetrySetup}</p>
      <code className="block break-words text-foreground">{'SESSION TX INVITE ON caller REFRESH UPDATE CYCLES 1 RETRY422'}</code>
      <p>{copy.sessionSetup}</p>
      <p>{copy.linkSyntax}</p>
      <code className="block break-words text-foreground">{'LINK "Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms AUDIO'}</code>
      <p>{copy.linkCorrelation}</p>
      <p>{copy.linkAudioSyntax}</p>
      <p>{copy.linkAudioSetup}</p>
      <code className="block break-words text-foreground">{'LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO <= 1500ms'}</code>
      <p>{copy.linkResumeSyntax}</p>
      <p>{copy.linkResumeSetup}</p>
      <code className="block break-words text-foreground">{'LINK caller -> receiver BY TOKEN TO 4200 NAT'}</code>
      <p>{copy.linkNatSyntax}</p>
      <p>{copy.linkRoutingSyntax}</p>
      <code className="block break-words text-foreground">{'LINK caller -> receiver BY TOKEN TO 4002 WHERE RX HISTORY-INFO FIRST 4001; RX P-ASSERTED-IDENTITY = +8220000; RX PRIVACY HAS id'}</code>
      <p>{copy.linkRoutingFields}</p>
      <p>{copy.linkRoutingOperators}</p>
      <p>{copy.transferSyntax}</p>
      <code className="block break-words text-foreground">{'TRANSFER "Transferor" VIA "Peer" TO "Target" NUMBER 300'}</code>
      <p>{copy.transferSetup}</p>
      <p>{copy.ringGroupSyntax}</p>
      <code className="block break-words text-foreground">{'RINGGROUP caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 WITH desk-c TO 202 <= 500ms'}</code>
      <p>{copy.ringGroupTiming}</p>
      <p>{copy.ringGroupSetup}</p>
      <p>{copy.ringGroupLateSetup}</p>
    </div>
  );
}

interface CallCheckResultsProps {
  checks: readonly CallCheck[] | undefined;
  stopped: boolean;
  className?: string;
  ladder?: { callIds: ReadonlySet<string>; onShowCall: (callId: string) => void };
  logRunId?: string;
}

export function CallCheckResults({ checks, stopped, className, ladder, logRunId }: CallCheckResultsProps) {
  const { locale, messages: { scenarioTest: copy } } = useI18n();
  if (!checks?.length) return null;

  const number = new Intl.NumberFormat(locale);
  const unmetColor = stopped ? 'text-muted-foreground' : 'text-destructive';
  const unmetLabel = stopped ? copy.notMet : copy.failed;
  const audioSummary = (audio: ConnectedAudioEvidence | null | undefined) => audio
    ? formatMessage(copy.linkAudioCounts, {
      status: copy.linkAudioStatus[audio.status as keyof typeof copy.linkAudioStatus] ?? audio.status,
      windows: number.format(audio.windows),
      nonSilent: number.format(audio.nonSilentPackets),
      audio: number.format(audio.audioPackets),
    })
    : copy.linkAudioStatus['not-measured'];
  const resumeSummary = (resume: ResumeAudioEvidence) => {
    let summary = Object.hasOwn(copy.linkResumeStatus, resume.status)
      ? copy.linkResumeStatus[resume.status as keyof typeof copy.linkResumeStatus]
      : resume.status;
    if (resume.holdOffer || resume.holdAnswer) {
      summary += ` · ${copy.linkResumeHoldSDP}: ${resume.holdOffer || '—'} / ${resume.holdAnswer || '—'}`;
    }
    if (resume.resumeOffer || resume.resumeAnswer) {
      summary += ` · ${copy.linkResumeSDP}: ${resume.resumeOffer || '—'} / ${resume.resumeAnswer || '—'}`;
    }
    if (resume.elapsedMs != null) {
      summary += ` · ${copy.linkResumeElapsed}: ${number.format(resume.elapsedMs)} ms`;
    }
    if (resume.limitMs != null) {
      summary += ` · ${copy.linkResumeLimit}: ${number.format(resume.limitMs)} ms`;
    }
    return summary;
  };
  return (
    <RunLogIdContext.Provider value={logRunId}>
    <div className={cn('min-w-0 space-y-1 text-xs', className)}>
      <p className="font-semibold text-muted-foreground">{copy.callChecks}</p>
      <ul role="list" aria-label={copy.callChecks} className="space-y-2">
        {checks.map((check, index) => (
          <li key={`${check.rule}:${index}`} className={cn('min-w-0 space-y-1 border-l-2 pl-2',
            !check.passed && !stopped ? 'border-destructive/35' : 'border-border')}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className={cn('font-semibold', check.passed ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>
                {check.passed ? copy.passed : unmetLabel}
              </span>
              <code className="min-w-0 break-words">{check.rule}</code>
              <span className="text-muted-foreground tabular-nums">{formatMessage(copy.callPassCount, {
                passed: number.format(check.passedCalls), total: number.format(check.calls),
              })}</span>
            </div>
            {check.reason && <p className="break-words text-muted-foreground">{check.reason}</p>}
            {check.failures?.length ? (
              <ul role="list" className="divide-y divide-border">
                {check.failures.map((failure, failureIndex) => (
                  <li key={`${failure.instance}:${failure.callId}:${failureIndex}`} className="space-y-0.5 py-1.5">
                    <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                      <EvidenceField label={copy.callInstance}>{failure.instance}</EvidenceField>
                      <EvidenceField label="Call-ID">
                        <EvidenceCallId callId={failure.callId} ladder={ladder} traceLabel={copy.sipTrace} />
                      </EvidenceField>
                      {failure.step && <EvidenceField label={copy.callExpected}><code>{failure.step}</code></EvidenceField>}
                      {failure.observed && <EvidenceField label={copy.callObserved}><code>{failure.observed}</code></EvidenceField>}
                      {failure.elapsedMs != null && <EvidenceField label={copy.callElapsed}>{number.format(failure.elapsedMs)} ms</EvidenceField>}
                      {failure.limitMs != null && <EvidenceField label={copy.callLimit}>{number.format(failure.limitMs)} ms</EvidenceField>}
                    </dl>
                    <p className="break-words text-muted-foreground">{failure.reason}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            {check.audio?.length ? (
              <div>
                <p className="font-medium text-muted-foreground">{copy.callAudioSamples}</p>
                <ul role="list" aria-label={copy.callAudioSamples} className="divide-y divide-border">
                  {check.audio.map((sample, index) => (
                    <li key={`${sample.instance}:${sample.callId}:${index}`} className="min-w-0 space-y-0.5 py-1.5">
                      <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <EvidenceField label={copy.callInstance}>{sample.instance}</EvidenceField>
                        <EvidenceField label="Call-ID">
                          <EvidenceCallId callId={sample.callId} ladder={ladder} traceLabel={copy.sipTrace} />
                        </EvidenceField>
                      </dl>
                      <p className={sample.audio.status === 'audible' ? 'text-emerald-700 dark:text-emerald-300' : unmetColor}>
                        {audioSummary(sample.audio)}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {check.pracks?.length ? (
              <div>
                <p className="font-medium text-muted-foreground">{copy.prackSamples}</p>
                <ul role="list" aria-label={copy.prackSamples} className="divide-y divide-border">
                  {check.pracks.map((sample, sampleIndex) => (
                    <li key={`${sample.instance}:${sample.callId}:${sample.toTag}:${sampleIndex}`} className="min-w-0 space-y-0.5 py-1.5">
                      <span className={cn('font-medium', sample.status === 'acknowledged' ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>
                        {Object.hasOwn(copy.prackStatus, sample.status)
                          ? copy.prackStatus[sample.status as keyof typeof copy.prackStatus]
                          : sample.status}
                      </span>
                      <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <EvidenceField label={copy.callInstance}>{sample.instance}</EvidenceField>
                        {sample.callId && (
                          <EvidenceField label="Call-ID">
                            <EvidenceCallId callId={sample.callId} ladder={ladder} traceLabel={copy.sipTrace} />
                          </EvidenceField>
                        )}
                        {sample.toTag && <EvidenceField label="To-tag"><code className="break-all">{sample.toTag}</code></EvidenceField>}
                        <EvidenceField label={sample.status === 'missing-provisional' ? copy.prackExpectedProvisional : copy.prackProvisional}>
                          <code>{sample.direction === 'received' ? copy.received : copy.sent} INVITE {sample.provisionalCode}</code>
                        </EvidenceField>
                        <EvidenceField label="INVITE CSeq"><code>{sample.inviteCSeq}</code></EvidenceField>
                        {sample.rseq != null && <EvidenceField label="RSeq"><code>{sample.rseq}</code></EvidenceField>}
                        {(sample.rackRSeq != null || sample.rackCSeq != null || sample.rackMethod) && (
                          <EvidenceField label="RAck">
                            <code>{sample.rackRSeq ?? '—'} {sample.rackCSeq ?? '—'} {sample.rackMethod || '—'}</code>
                          </EvidenceField>
                        )}
                        {sample.prackCode != null && <EvidenceField label={copy.prackResponse}>{sample.prackCode}</EvidenceField>}
                        <EvidenceField label={copy.prackRetransmissions}>{number.format(sample.retransmissions)}</EvidenceField>
                        {sample.elapsedMs != null && <EvidenceField label={copy.callElapsed}>{number.format(sample.elapsedMs)} ms</EvidenceField>}
                        {sample.limitMs != null && <EvidenceField label={copy.callLimit}>{number.format(sample.limitMs)} ms</EvidenceField>}
                      </dl>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {check.sessions?.length ? (
              <SessionTimerSamples sessions={check.sessions} ladder={ladder} number={number} unmetColor={unmetColor} />
            ) : null}
            {check.links?.length ? (
              <div>
                <p className="font-medium text-muted-foreground">{copy.linkSamples}</p>
                <ul role="list" aria-label={copy.linkSamples} className="divide-y divide-border">
                  {check.links.map((link, linkIndex) => (
                    <li key={`${link.outboundCallId}:${link.inboundCallId}:${linkIndex}`} className="min-w-0 space-y-0.5 py-1.5">
                      <span className={cn('font-medium', link.passed ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>
                        {link.passed ? copy.passed : unmetLabel}
                      </span>
                      <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <EvidenceField label={copy.linkOutbound}>
                          {link.outboundInstance} (<EvidenceCallId callId={link.outboundCallId} ladder={ladder} traceLabel={copy.sipTrace} />)
                        </EvidenceField>
                        <EvidenceField label={copy.linkInbound}>
                          {link.inboundInstance} (<EvidenceCallId callId={link.inboundCallId} ladder={ladder} traceLabel={copy.sipTrace} />)
                        </EvidenceField>
                        <EvidenceField label={copy.linkTarget}><code>{link.target || '—'}</code></EvidenceField>
                        {link.elapsedMs != null && <EvidenceField label={copy.callElapsed}>{number.format(link.elapsedMs)} ms</EvidenceField>}
                      </dl>
                      {(link.outboundResume || link.inboundResume || link.outboundAudio || link.inboundAudio) && (
                        <dl className="grid gap-y-0.5 break-words">
                          {link.outboundResume && (
                            <EvidenceField label={`${copy.linkResumeOutbound} (${link.inboundInstance} → ${link.outboundInstance})`}>
                              {resumeSummary(link.outboundResume)}
                            </EvidenceField>
                          )}
                          {link.outboundAudio && (
                            <EvidenceField label={`${link.outboundResume ? copy.linkPostResumeAudioOutbound : copy.linkAudioOutbound} (${link.inboundInstance} → ${link.outboundInstance})`}>
                              {audioSummary(link.outboundAudio)}
                            </EvidenceField>
                          )}
                          {link.inboundResume && (
                            <EvidenceField label={`${copy.linkResumeInbound} (${link.outboundInstance} → ${link.inboundInstance})`}>
                              {resumeSummary(link.inboundResume)}
                            </EvidenceField>
                          )}
                          {link.inboundAudio && (
                            <EvidenceField label={`${link.inboundResume ? copy.linkPostResumeAudioInbound : copy.linkAudioInbound} (${link.outboundInstance} → ${link.inboundInstance})`}>
                              {audioSummary(link.inboundAudio)}
                            </EvidenceField>
                          )}
                        </dl>
                      )}
                      {link.routingChecks?.length ? <RoutingHeaderChecks checks={link.routingChecks} unmetColor={unmetColor} /> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {check.nats?.length ? (
              <NATSamples samples={check.nats} ladder={ladder} number={number} unmetColor={unmetColor} audioSummary={audioSummary} />
            ) : null}
            {check.transfers?.length ? (
              <div>
                <p className="font-medium text-muted-foreground">{copy.transferSamples}</p>
                <ul role="list" aria-label={copy.transferSamples} className="divide-y divide-border">
                  {check.transfers.map((transfer, transferIndex) => (
                    <li key={`${transfer.originalCallId}:${transfer.peerCallId}:${transferIndex}`} className="min-w-0 space-y-0.5 py-1.5">
                      <span className={cn('font-medium', transfer.passed ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>
                        {transfer.passed ? copy.passed : unmetLabel}
                      </span>
                      <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <EvidenceField label={copy.transferTransferor}>{transfer.transferor}</EvidenceField>
                        <EvidenceField label={copy.transferPeer}>{transfer.peer}</EvidenceField>
                        <EvidenceField label={copy.transferTarget}>{transfer.target}</EvidenceField>
                        <EvidenceField label={copy.transferNumber}><code>{transfer.number}</code></EvidenceField>
                      </dl>
                      <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <EvidenceField label={copy.transferOriginalID}>
                          {transfer.originalCallId
                            ? <EvidenceCallId callId={transfer.originalCallId} ladder={ladder} traceLabel={copy.sipTrace} />
                            : '—'}
                        </EvidenceField>
                        {transfer.consultCallId && (
                          <EvidenceField label={copy.transferConsultID}>
                            <EvidenceCallId callId={transfer.consultCallId} ladder={ladder} traceLabel={copy.sipTrace} />
                          </EvidenceField>
                        )}
                        {transfer.peerCallId && (
                          <EvidenceField label={copy.transferPeerID}>
                            <EvidenceCallId callId={transfer.peerCallId} ladder={ladder} traceLabel={copy.sipTrace} />
                          </EvidenceField>
                        )}
                        {transfer.targetCallId && (
                          <EvidenceField label={copy.transferTargetID}>
                            <EvidenceCallId callId={transfer.targetCallId} ladder={ladder} traceLabel={copy.sipTrace} />
                          </EvidenceField>
                        )}
                      </dl>
                      <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <EvidenceField label={copy.transferRefer}>{transfer.referCode || copy.transferNotObserved}</EvidenceField>
                        <EvidenceField label={copy.transferNotify}>{transfer.notifyCode || copy.transferNotObserved}</EvidenceField>
                        <EvidenceField label={copy.transferConnection}>
                          {transfer.connected ? copy.transferConfirmed : copy.transferUnconfirmed}
                        </EvidenceField>
                      </dl>
                      <dl className="grid gap-y-0.5 break-words">
                        <EvidenceField label={`${copy.transferPeerAudio} (${transfer.target} → ${transfer.peer})`}>
                          {audioSummary(transfer.peerAudio)}
                        </EvidenceField>
                        <EvidenceField label={`${copy.transferTargetAudio} (${transfer.peer} → ${transfer.target})`}>
                          {audioSummary(transfer.targetAudio)}
                        </EvidenceField>
                      </dl>
                      <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <EvidenceField label={copy.transferOriginalCleanup}>
                          {transfer.originalClosed ? copy.transferClosed : copy.transferCloseUnconfirmed}
                        </EvidenceField>
                        {transfer.consultClosed != null && (
                          <EvidenceField label={copy.transferConsultCleanup}>
                            {transfer.consultClosed ? copy.transferClosed : copy.transferCloseUnconfirmed}
                          </EvidenceField>
                        )}
                      </dl>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {check.ringGroups?.length ? (
              <div>
                <p className="font-medium text-muted-foreground">{copy.ringGroupSamples}</p>
                <ul role="list" aria-label={copy.ringGroupSamples} className="divide-y divide-border">
                  {check.ringGroups.map((group, groupIndex) => (
                    <li key={`${group.outboundCallId}:${groupIndex}`} className="min-w-0 space-y-1 py-1.5">
                      <span className={cn('font-medium', group.passed ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>
                        {group.passed ? copy.passed : unmetLabel}
                      </span>
                      <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <EvidenceField label={copy.ringGroupCaller}>{group.caller}</EvidenceField>
                        <EvidenceField label={copy.ringGroupOutboundID}>
                          <EvidenceCallId callId={group.outboundCallId} ladder={ladder} traceLabel={copy.sipTrace} />
                        </EvidenceField>
                        <EvidenceField label={copy.ringGroupConfirmation}>
                          {group.callerConfirmed ? copy.ringGroupConfirmed : copy.ringGroupUnconfirmed}
                        </EvidenceField>
                        <EvidenceField label={copy.ringGroupSkew}>
                          {group.ringSkewMs != null ? `${number.format(group.ringSkewMs)} ms` : copy.ringGroupUnmeasured}
                        </EvidenceField>
                        {group.limitMs != null && <EvidenceField label={copy.ringGroupLimit}>{number.format(group.limitMs)} ms</EvidenceField>}
                      </dl>
                      <ul role="list" aria-label={copy.ringGroupBranches} className="space-y-1 border-l border-border pl-2">
                        {group.branches.map((branch, branchIndex) => (
                          <li key={`${branch.instance}:${branch.callId}:${branchIndex}`} className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              <span className="min-w-0 font-medium break-words">{branch.instance}</span>
                              {branch.winner && <span className="text-muted-foreground">{copy.ringGroupExpectedWinner}</span>}
                              <span>{Object.hasOwn(copy.ringGroupBranchStatus, branch.status)
                                ? copy.ringGroupBranchStatus[branch.status as keyof typeof copy.ringGroupBranchStatus]
                                : branch.status}</span>
                            </div>
                            <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                              <EvidenceField label={branch.status === 'unexpected' ? copy.linkTarget : copy.ringGroupExpectedNumber}>
                                <code>{branch.number || '—'}</code>
                              </EvidenceField>
                              {branch.observedNumber && (
                                <EvidenceField label={copy.ringGroupObservedNumber}><code>{branch.observedNumber}</code></EvidenceField>
                              )}
                              {branch.callId && (
                                <EvidenceField label="Call-ID">
                                  <EvidenceCallId callId={branch.callId} ladder={ladder} traceLabel={copy.sipTrace} />
                                </EvidenceField>
                              )}
                              <EvidenceField label={copy.ringGroupRinging}>{branch.ringing ? copy.ringGroupSeen : copy.ringGroupUnseen}</EvidenceField>
                              {branch.finalCode != null && <EvidenceField label={copy.ringGroupFinal}>{branch.finalCode}</EvidenceField>}
                              <EvidenceField label={copy.ringGroupInviteAck}>{branch.inviteAck ? copy.ringGroupSeen : copy.ringGroupUnseen}</EvidenceField>
                              {branch.cancelCode != null && <EvidenceField label={copy.ringGroupCancel}>{branch.cancelCode}</EvidenceField>}
                              {branch.byeCode != null && <EvidenceField label={copy.ringGroupBye}>{branch.byeCode}</EvidenceField>}
                            </dl>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
    </RunLogIdContext.Provider>
  );
}

function NATSamples({ samples, ladder, number, unmetColor, audioSummary }: {
  samples: readonly NATEvidence[];
  ladder: CallCheckResultsProps['ladder'];
  number: Intl.NumberFormat;
  unmetColor: string;
  audioSummary: (audio: ConnectedAudioEvidence | null | undefined) => string;
}) {
  const { messages: { scenarioTest: copy } } = useI18n();
  const mediaRow = (label: string, source: string | undefined, destination: string | undefined, media: NATEvidence['outboundMedia']) => {
    const direction = source && destination ? ` (${source} → ${destination})` : '';
    const audio = media?.audio;
    return (
      <EvidenceField label={label + direction}>
        {audioSummary(audio?.status === 'not-measured' ? undefined : audio)}
        {media?.expectedSource && <> · {copy.natExpectedSource}: <code className="break-all">{media.expectedSource}</code></>}
        {media?.unexpectedSource && <> · {copy.natUnexpectedSource}: <code className="break-all">{media.unexpectedSource}</code></>}
        {' · '}{copy.natUnexpectedPackets}: {media?.unexpectedPackets != null
          ? number.format(media.unexpectedPackets) : copy.linkAudioStatus['not-measured']}
      </EvidenceField>
    );
  };

  return (
    <div>
      <p className="font-medium text-muted-foreground">{copy.natSamples}</p>
      <ul role="list" aria-label={copy.natSamples} className="divide-y divide-border">
        {samples.map((sample, index) => {
          const registration = sample.registration;
          const status = Object.hasOwn(copy.natStatus, sample.status)
            ? copy.natStatus[sample.status as keyof typeof copy.natStatus] : sample.status;
          const registrationStatus = !registration ? copy.natNotObserved
            : Object.hasOwn(copy.natRegistrationStatus, registration.status)
              ? copy.natRegistrationStatus[registration.status as keyof typeof copy.natRegistrationStatus] : registration.status;
          return (
            <li key={`${sample.outboundCallId}:${sample.inboundCallId}:${index}`} className="min-w-0 space-y-1 py-1.5">
              <span className={cn('font-medium', sample.passed ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>{status}</span>
              <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                <EvidenceField label={copy.linkOutbound}>
                  {sample.outboundInstance || copy.natNotObserved}
                  {sample.outboundCallId && <> (<EvidenceCallId callId={sample.outboundCallId} ladder={ladder} traceLabel={copy.sipTrace} />)</>}
                </EvidenceField>
                <EvidenceField label={sample.inboundCallId ? copy.linkInbound : copy.natReceiver}>
                  {sample.inboundInstance}
                  {sample.inboundCallId && <> (<EvidenceCallId callId={sample.inboundCallId} ladder={ladder} traceLabel={copy.sipTrace} />)</>}
                </EvidenceField>
              </dl>
              <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                <EvidenceField label={copy.natRegistration}>{registrationStatus}</EvidenceField>
                {registration?.callId && (
                  <EvidenceField label="REGISTER Call-ID">
                    <EvidenceCallId callId={registration.callId} ladder={ladder} traceLabel={copy.sipTrace} />
                  </EvidenceField>
                )}
                {registration?.contact && <EvidenceField label="Contact"><code className="break-all">{registration.contact}</code></EvidenceField>}
                {registration?.sentBy && <EvidenceField label="Via sent-by"><code className="break-all">{registration.sentBy}</code></EvidenceField>}
                {registration?.localSocket && <EvidenceField label={copy.natLocalSocket}><code className="break-all">{registration.localSocket}</code></EvidenceField>}
                {registration?.mapped && <EvidenceField label={copy.natMappedAddress}><code className="break-all">{registration.mapped}</code></EvidenceField>}
              </dl>
              <dl className="grid gap-y-0.5 break-words">
                {mediaRow(copy.linkAudioOutbound, sample.inboundInstance, sample.outboundInstance, sample.outboundMedia)}
                {mediaRow(copy.linkAudioInbound, sample.outboundInstance, sample.inboundInstance, sample.inboundMedia)}
              </dl>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RoutingHeaderChecks({ checks, unmetColor }: {
  checks: readonly RoutingHeaderEvidence[];
  unmetColor: string;
}) {
  const { messages: { scenarioTest: copy } } = useI18n();
  return (
    <div className="min-w-0 space-y-1">
      <p className="font-medium text-muted-foreground">{copy.linkRoutingChecks}</p>
      <ul role="list" aria-label={copy.linkRoutingChecks} className="space-y-1 border-l border-border pl-2">
        {checks.map((check, index) => {
          const direction = check.direction === 'sent' ? 'TX' : 'RX';
          const status = Object.hasOwn(copy.linkRoutingStatus, check.status)
            ? copy.linkRoutingStatus[check.status as keyof typeof copy.linkRoutingStatus]
            : check.status;
          const absent = check.operator === 'ABSENT' && check.passed;
          return (
            <li key={index} className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <code className="min-w-0 break-words">{direction} {check.field} {check.operator}</code>
                <span className={cn('font-medium', check.passed ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>
                  {status}
                </span>
              </div>
              <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                {check.expected && <EvidenceField label={copy.linkRoutingExpected}><code>{check.expected}</code></EvidenceField>}
                <EvidenceField label={formatMessage(copy.linkRoutingObserved, { direction })}>
                  {check.observed?.length ? <code>{check.observed.join(', ')}</code> : absent ? copy.linkRoutingStatus.missing : '—'}
                </EvidenceField>
                {check.operator === 'SAME' && (
                  <EvidenceField label={copy.linkRoutingCompared}>
                    {check.compared?.length ? <code>{check.compared.join(', ')}</code> : '—'}
                  </EvidenceField>
                )}
              </dl>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function SessionTimerSamples({ sessions, ladder, number, unmetColor }: {
  sessions: readonly SessionTimerEvidence[];
  ladder: CallCheckResultsProps['ladder'];
  number: Intl.NumberFormat;
  unmetColor: string;
}) {
  const { messages: { scenarioTest: copy } } = useI18n();
  const statusLabel = (status: string) => {
    if (Object.hasOwn(copy.sessionStatus, status)) {
      return copy.sessionStatus[status as keyof typeof copy.sessionStatus];
    }
    return status;
  };
  const refresherLabel = (direction: string, role: string) => {
    if ((direction !== 'sent' && direction !== 'received') || (role !== 'uac' && role !== 'uas')) return role;
    const local = (direction === 'sent') === (role === 'uac');
    return formatMessage(local ? copy.sessionLocalRefresher : copy.sessionPeerRefresher, { role });
  };

  return (
    <div>
      <p className="font-medium text-muted-foreground">{copy.sessionSamples}</p>
      <ul role="list" aria-label={copy.sessionSamples} className="divide-y divide-border">
        {sessions.map((sample, index) => (
          <li key={`${sample.instance}:${sample.callId}:${sample.toTag}:${index}`} className="min-w-0 space-y-1 py-1.5">
            <span className={cn('font-medium', sample.status === 'refreshed' || sample.status === 'expired'
              ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>
              {statusLabel(sample.status)}
            </span>
            <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
              <EvidenceField label={copy.callInstance}>{sample.instance}</EvidenceField>
              {sample.callId && (
                <EvidenceField label="Call-ID">
                  <EvidenceCallId callId={sample.callId} ladder={ladder} traceLabel={copy.sipTrace} />
                </EvidenceField>
              )}
              {sample.toTag && <EvidenceField label="To-tag"><code className="break-all">{sample.toTag}</code></EvidenceField>}
              <EvidenceField label={copy.sessionInitialInvite}><code>{sample.direction === 'received' ? copy.received : copy.sent} INVITE</code></EvidenceField>
              {sample.sessionExpires != null && (
                <EvidenceField label={copy.sessionInitialExpires}>{number.format(sample.sessionExpires)} s</EvidenceField>
              )}
              {sample.initialRefresher && (
                <EvidenceField label={copy.sessionInitialRefresher}>{refresherLabel(sample.direction, sample.initialRefresher)}</EvidenceField>
              )}
              <EvidenceField label={copy.sessionRejects}>{number.format(sample.rejects422)}</EvidenceField>
              {sample.minSE != null && <EvidenceField label="Min-SE">{number.format(sample.minSE)} s</EvidenceField>}
              <EvidenceField label={copy.sessionCycles}>{number.format(sample.cycles)}</EvidenceField>
              <EvidenceField label={copy.sessionExpiry}>{sample.expired ? copy.sessionExpiryObserved : copy.sessionExpiryNotObserved}</EvidenceField>
              {sample.byeCode != null && <EvidenceField label={copy.sessionByeResponse}>{sample.byeCode}</EvidenceField>}
              {sample.byeElapsedMs != null && (
                <EvidenceField label={copy.sessionByeElapsed}>{number.format(sample.byeElapsedMs)} ms</EvidenceField>
              )}
            </dl>
            {sample.refreshes?.length ? (
              <ul role="list" aria-label={copy.sessionRefreshSamples} className="space-y-1 border-l border-border pl-2">
                {sample.refreshes.map((refresh, refreshIndex) => (
                  <li key={`${refresh.direction}:${refresh.method}:${refresh.cseq}:${refreshIndex}`} className="min-w-0">
                    <span className={cn('font-medium', refresh.status === 'refreshed' ? 'text-emerald-700 dark:text-emerald-300' : unmetColor)}>
                      {statusLabel(refresh.status)}
                    </span>
                    <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
                      <EvidenceField label={copy.sessionRefreshRequest}><code>{refresh.direction === 'received' ? copy.received : copy.sent} {refresh.method}</code></EvidenceField>
                      <EvidenceField label="CSeq"><code>{refresh.cseq}</code></EvidenceField>
                      {refresh.responseCode != null && <EvidenceField label={copy.sessionRefreshResponse}>{refresh.responseCode}</EvidenceField>}
                      {refresh.elapsedMs != null && (
                        <EvidenceField label={copy.sessionRefreshElapsed}>{number.format(refresh.elapsedMs)} ms</EvidenceField>
                      )}
                      {refresh.deadlineMs != null && (
                        <EvidenceField label={copy.sessionRefreshDeadline}>{number.format(refresh.deadlineMs)} ms</EvidenceField>
                      )}
                      {refresh.sessionExpires != null && (
                        <EvidenceField label={copy.sessionRefreshExpires}>{number.format(refresh.sessionExpires)} s</EvidenceField>
                      )}
                      {refresh.refresher && <EvidenceField label={copy.sessionRefresher}>{refresherLabel(refresh.direction, refresh.refresher)}</EvidenceField>}
                    </dl>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function EvidenceCallId({ callId, ladder, traceLabel }: {
  callId: string;
  ladder: CallCheckResultsProps['ladder'];
  traceLabel: string;
}) {
  const logRunId = useContext(RunLogIdContext);
  return <>
    {ladder?.callIds.has(callId) ? <Button type="button" variant="link" size="custom" title={traceLabel}
      className="inline max-w-full text-left font-mono text-xs whitespace-normal break-all text-primary underline underline-offset-2"
      onClick={() => ladder.onShowCall(callId)}>{callId}</Button> : <code className="break-all">{callId}</code>}
    <RunLogCallLink runId={logRunId} sipCallId={callId} />
  </>;
}

function EvidenceField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mr-1 inline text-muted-foreground">{label}:</dt>
      <dd className="inline break-words tabular-nums">{children}</dd>
    </div>
  );
}
