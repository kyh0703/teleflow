import { SettingsLink } from '@/features/settings/components/settings-link';
import { ArrowRight } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import firstCall from '@/assets/call/first-call.mp4';
import poster from '@/assets/call/first-call.png';
import { Button } from '@/components/ui/button';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';

function LocalCallPreview() {
  const { messages: { workspace: copy } } = useI18n();
  const [motion] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)'));
  const [reduced, setReduced] = useState(motion?.matches ?? false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!motion) return;
    const onChange = () => setReduced(motion.matches);
    motion.addEventListener('change', onChange);
    return () => motion.removeEventListener('change', onChange);
  }, [motion]);

  return <figure className="w-full max-w-[22rem]">
    {reduced || failed ? (
      <img src={poster} alt={copy.localCall} width={1024} height={440} className="h-auto w-full rounded-lg" />
    ) : (
      <video src={firstCall} poster={poster} aria-label={copy.localCall} width={1024} height={440}
        className="h-auto w-full rounded-lg" autoPlay muted loop playsInline onError={() => setFailed(true)} />
    )}
    <figcaption className="mt-2 text-center text-xs font-medium text-muted-foreground" aria-hidden="true">
      {copy.localExample} · {copy.alice} → {copy.bob}
    </figcaption>
  </figure>;
}

function PbxSetup() {
  const { messages: { workspace: copy, pbxConnection } } = useI18n();
  const steps = [
    [copy.pbxStep, formatMessage(copy.pbxFlow, { action: pbxConnection.saveAndSetup })],
    [copy.extensionStep, copy.extensionFlow],
    [copy.runStep, copy.registrationFlow],
  ];
  return <section className="min-w-0 self-center p-4 @min-[45rem]/dashboard:p-5">
    <h2 className="text-lg font-semibold text-balance">{copy.startWithPbx}</h2>
    <ol className="my-3 grid max-w-2xl list-decimal gap-2 pl-5 text-[13px] leading-5 marker:font-semibold marker:text-[var(--accent-text)]">
      {steps.map(([title, detail]) => <li key={title} className="pl-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-pretty text-muted-foreground">{detail}</span>
      </li>)}
    </ol>
    <Button asChild><SettingsLink section="pbx">{copy.setupPbx}<ArrowRight aria-hidden="true" /></SettingsLink></Button>
  </section>;
}

export function FirstCallIntro({ firstRun, children }: { firstRun: boolean; children: ReactNode }) {
  const { messages: { workspace: copy } } = useI18n();
  if (!firstRun && !children) return null;
  return <div className={firstRun ? 'operator-panel grid min-w-0 grid-cols-1 @min-[45rem]/dashboard:grid-cols-[minmax(0,1fr)_min(40%,25rem)]' : 'contents'}>
    {firstRun && <PbxSetup />}
    <div className={firstRun ? 'flex min-w-0 flex-col items-center justify-center gap-1 border-t p-4 @min-[45rem]/dashboard:border-t-0 @min-[45rem]/dashboard:border-l' : 'contents'}>
      {firstRun && <LocalCallPreview />}
      <div className={firstRun ? 'flex flex-wrap items-center justify-center gap-2' : 'contents'}>
        {firstRun && children && <span className="text-[13px] text-muted-foreground">{copy.noPbx}</span>}
        {children}
      </div>
    </div>
  </div>;
}
