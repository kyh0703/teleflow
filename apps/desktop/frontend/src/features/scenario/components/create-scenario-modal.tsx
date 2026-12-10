import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { overlay } from 'overlay-kit';
import { Modal, ModalAction } from '@/components/modal/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ScenarioCreateModalCopy } from '@/lib/i18n/messages';
import type { CreateScenarioFromTemplate } from '../../../../bindings/teleflow/apps/desktop/app';

type ScenarioKind = keyof ScenarioCreateModalCopy['kinds'];
type TemplateRequest = Parameters<typeof CreateScenarioFromTemplate>[0];
type CreateScenarioResult =
  | { kind: 'empty'; name: string }
  | (TemplateRequest & { kind: Exclude<ScenarioKind, 'empty'> });

const selectClassName = 'h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

function readTemplateRequest(
  kind: Exclude<ScenarioKind, 'empty'>,
  name: string,
  form: HTMLFormElement,
): CreateScenarioResult {
  const data = new FormData(form);
  const value = (field: string) => String(data.get(field) ?? '');

  if (kind === 'local-dtmf') {
    return { kind, name, dtmfMode: value('dtmfMode') };
  }
  if (kind === 'local-prack') {
    return { kind, name };
  }
  if (kind === 'local-session-timer') {
    return {
      kind,
      name,
      sessionExpires: Number(value('sessionExpires')),
      sessionMinSE: Number(value('sessionMinSE')),
      skipSessionRefresh: data.has('skipSessionRefresh'),
    };
  }
  if (kind === 'local-transfer' || kind === 'local-hold-resume') {
    return { kind, name, audioPath: value('audioPath').trim() };
  }

  const request: TemplateRequest & { kind: typeof kind } = {
    kind,
    name,
    pbxHost: value('pbxHost').trim(),
    pbxPort: Number(value('pbxPort')),
    transport: value('transport'),
    targetNumber: value('targetNumber').trim(),
    callerNumber: value('callerNumber'),
  };
  if (kind === 'trunk-load') {
    request.cps = Number(value('cps'));
    request.concurrency = Number(value('concurrency'));
    request.totalCalls = Number(value('totalCalls'));
    return request;
  }

  const authId = value('authId').trim();
  const authPassword = value('authPassword');
  request.extension = value('extension');
  if (authId) request.authId = authId;
  if (authPassword) request.authPassword = authPassword;

  if (kind === 'ivr-handoff') {
    request.digit = value('digit').toUpperCase();
    request.dtmfMode = value('dtmfMode');
    return request;
  }

  const primaryAuthId = value('primaryAuthId').trim();
  const primaryAuthPassword = value('primaryAuthPassword');
  request.primaryExtension = value('primaryExtension');
  if (primaryAuthId) request.primaryAuthId = primaryAuthId;
  if (primaryAuthPassword) request.primaryAuthPassword = primaryAuthPassword;
  if (kind === 'no-answer-failover') request.ringSeconds = Number(value('ringSeconds'));
  return request;
}

function CreateScenarioForm({ copy, onClose }: {
  copy: ScenarioCreateModalCopy;
  onClose: (result: CreateScenarioResult | null) => void;
}) {
  const [kind, setKind] = useState<ScenarioKind>('empty');
  const [name, setName] = useState('');
  const helpId = useId();
  const trimmedName = name.trim();
  const isIvr = kind === 'ivr-handoff';
  const isLoad = kind === 'trunk-load';
  const isNoAnswer = kind === 'no-answer-failover';
  const isFailover = kind === 'busy-failover' || isNoAnswer;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onClose(kind === 'empty'
      ? { kind, name: trimmedName }
      : readTemplateRequest(kind, trimmedName, event.currentTarget));
  };

  return (
    <form onSubmit={handleSubmit} autoComplete="off">
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={copy.fields.kind}>
            <select
              className={selectClassName}
              value={kind}
              onChange={(event) => setKind(event.target.value as ScenarioKind)}
              aria-describedby={helpId}
            >
              {Object.entries(copy.kinds).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </Field>
          <Field label={copy.fields.name}>
            <Input name="name" value={name} onChange={(event) => setName(event.target.value)} required />
          </Field>
        </div>
        <p id={helpId} className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          {copy.help[kind]}
        </p>
        {(kind === 'local-transfer' || kind === 'local-hold-resume') && (
          <Field label={copy.fields.audioPath}>
            <Input name="audioPath" pattern=".*\S.*" required />
          </Field>
        )}
        {kind === 'local-session-timer' && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={copy.fields.sessionExpires}>
                <Input name="sessionExpires" type="number" min={90} max={86400} defaultValue={90} required />
              </Field>
              <Field label={copy.fields.sessionMinSE}>
                <Input name="sessionMinSE" type="number" min={90} max={86400} defaultValue={90} required />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input name="skipSessionRefresh" type="checkbox" />
              {copy.fields.skipSessionRefresh}
            </label>
          </>
        )}
        {(isIvr || isLoad || isFailover) && (
          <>
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
              <Field label={copy.fields.pbxHost}>
                <Input name="pbxHost" pattern=".*\S.*" required />
              </Field>
              <Field label={copy.fields.pbxPort}>
                <Input name="pbxPort" type="number" min={1} max={65535} defaultValue={5060} required />
              </Field>
              <Field label={copy.fields.transport}>
                <select className={selectClassName} name="transport" defaultValue="udp">
                  <option value="udp">UDP</option>
                  <option value="tcp">TCP</option>
                </select>
              </Field>
            </div>
            <div className={isIvr ? 'grid gap-3 sm:grid-cols-3' : 'grid gap-3 sm:grid-cols-2'}>
              <Field label={isIvr ? copy.fields.ivrTargetNumber : copy.fields.targetNumber}>
                <Input name="targetNumber" pattern=".*\S.*" required />
              </Field>
              <Field label={copy.fields.callerNumber}>
                <Input name="callerNumber" inputMode="numeric" pattern="[0-9]+" required />
              </Field>
              {isIvr && (
                <Field label={copy.fields.extension}>
                  <Input name="extension" inputMode="numeric" pattern="[0-9]+" required />
                </Field>
              )}
            </div>
          </>
        )}
        {isFailover && (
          <>
            <div className={isNoAnswer ? 'grid gap-3 sm:grid-cols-3' : 'grid gap-3 sm:grid-cols-2'}>
              <Field label={copy.fields.primaryExtension}>
                <Input name="primaryExtension" inputMode="numeric" pattern="[0-9]+" required />
              </Field>
              <Field label={copy.fields.backupExtension}>
                <Input name="extension" inputMode="numeric" pattern="[0-9]+" required />
              </Field>
              {isNoAnswer && (
                <Field label={copy.fields.ringSeconds}>
                  <Input name="ringSeconds" type="number" min={1} max={60} defaultValue={5} required />
                </Field>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={copy.fields.primaryAuthId}>
                <Input name="primaryAuthId" />
              </Field>
              <Field label={copy.fields.primaryAuthPassword}>
                <Input name="primaryAuthPassword" type="password" />
              </Field>
            </div>
          </>
        )}
        {(isIvr || kind === 'local-dtmf') && (
          <div className="grid gap-3 sm:grid-cols-2">
            {isIvr && (
              <Field label={copy.fields.digit}>
                <Input name="digit" maxLength={1} pattern="[0-9A-Da-d*#]" required />
              </Field>
            )}
            <Field label={copy.fields.dtmfMode}>
              <select className={selectClassName} name="dtmfMode" defaultValue="rtp">
                <option value="rtp">{copy.dtmfModes.rtp}</option>
                <option value="inband">{copy.dtmfModes.inband}</option>
                <option value="sip-info">{copy.dtmfModes['sip-info']}</option>
              </select>
            </Field>
          </div>
        )}
        {(isIvr || isFailover) && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={isFailover ? copy.fields.backupAuthId : copy.fields.authId}>
              <Input name="authId" />
            </Field>
            <Field label={isFailover ? copy.fields.backupAuthPassword : copy.fields.authPassword}>
              <Input name="authPassword" type="password" />
            </Field>
          </div>
        )}
        {isLoad && (
          <div className="grid items-end gap-3 sm:grid-cols-3">
            <Field label={copy.fields.cps}>
              <Input name="cps" type="number" min={1} defaultValue={2} required />
            </Field>
            <Field label={copy.fields.concurrency}>
              <Input name="concurrency" type="number" min={1} defaultValue={2} required />
            </Field>
            <Field label={copy.fields.totalCalls}>
              <Input name="totalCalls" type="number" min={1} defaultValue={10} required />
            </Field>
          </div>
        )}
      </div>
      <ModalAction>
        <Button type="button" variant="outline" onClick={() => onClose(null)}>{copy.cancelLabel}</Button>
        <Button type="submit" disabled={!trimmedName}>{copy.confirmLabel}</Button>
      </ModalAction>
    </form>
  );
}

export function showCreateScenarioModal(copy: ScenarioCreateModalCopy) {
  return overlay.openAsync<CreateScenarioResult | null>(({ isOpen, close, unmount }) => {
    const finish = (result: CreateScenarioResult | null) => {
      close(result);
      unmount();
    };

    return (
      <Modal
        isOpen={isOpen}
        title={copy.title}
        description={copy.description}
        className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] min-w-0 justify-start overflow-y-auto"
        onExit={() => finish(null)}
      >
        <CreateScenarioForm copy={copy} onClose={finish} />
      </Modal>
    );
  });
}
