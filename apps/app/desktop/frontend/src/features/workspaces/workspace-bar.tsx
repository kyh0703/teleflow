import { useState } from 'react';
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query';
import { Building2, ChevronDown, Pencil, Plus, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useTestSchedule } from '@/features/execution/hooks/use-test-schedule';
import { useExecutionStatus } from '@/features/execution/store/execution-store';
import { useLocalPCAPStatus } from '@/features/pcap/capture-save-controls';
import { usePhone } from '@/features/phone/phone-session';
import { useScenarioStore } from '@/features/scenario/store/scenario-store';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { CreateWorkspace, UpdateWorkspace } from '../../../bindings/teleflow/apps/app/desktop/app';
import type { Workspace, WorkspaceState } from '../../../bindings/teleflow/internal/config/models';
import { workspaceQuery } from './initialize';
import { workspaceMessages } from './messages';
import { useWorkspaceSwitch, type WorkspaceSwitch } from './use-workspace-switch';

export function WorkspaceBar() {
  const text = workspaceMessages[useI18n().locale];
  const { data } = useQuery(workspaceQuery, queryClient);
  const active = data?.workspaces.find(w => w.id === data.activeId);
  const change = useWorkspaceSwitch(active?.id);
  if (!data || !active) return <p role="alert" className="p-2 text-sm text-destructive">{text.unavailable}</p>;
  const multiple = data.workspaces.length > 1;
  if (!multiple && !active.production) return null;

  return <section aria-label={text.workspace} className={`flex min-w-0 max-w-[60%] items-center gap-2 text-xs ${active.production ? 'rounded bg-[var(--flow-failure-bg)] pr-2' : ''}`}>
    {multiple ? <DropdownMenu onOpenChange={change.reset}>
      <DropdownMenuTrigger asChild>
        <Button className="min-w-0 shrink cursor-pointer font-semibold data-[state=open]:bg-accent" variant="ghost" size="xs" type="button" title={active.name}>
          <Building2 className="text-muted-foreground" aria-hidden />
          <span className="truncate">{active.name}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto" side="top" align="start" collisionPadding={8}>
        <WorkspaceChoices state={data} change={change} />
      </DropdownMenuContent>
    </DropdownMenu> : <strong className="truncate px-2 py-1 text-sm" title={active.name}>{active.name}</strong>}
    {active.production && <span className="flex shrink-0 items-center gap-1 font-semibold text-destructive" title={text.protected}>
      <ShieldAlert className="size-4" aria-hidden /><span className="max-sm:sr-only">{text.protected}</span>
      <span aria-hidden className="sm:hidden">{text.production}</span>
    </span>}
  </section>;
}

function useWorkspaceBusy() {
  const scheduled = useTestSchedule(s => Boolean(s.active || s.live));
  const running = useExecutionStatus() === 'running';
  const phone = usePhone(s => Boolean(s.profile) || Object.keys(s.lines).length > 0);
  const writing = useIsMutating({}, queryClient);
  const capture = useLocalPCAPStatus(false);
  return scheduled || running || phone || writing > 0 || capture.data?.active;
}

function WorkspaceChoices({ state, change }: { state: WorkspaceState; change: WorkspaceSwitch }) {
  const text = workspaceMessages[useI18n().locale];
  const busy = useWorkspaceBusy();
  const unsaved = useScenarioStore(s => Object.values(s.dirtyByScenarioId).some(Boolean) || Object.values(s.saveStatusByScenarioId).includes('saving'));
  const blocked = unsaved ? text.unsaved : busy ? text.busy : undefined;

  return <>
    <DropdownMenuLabel className="text-xs text-muted-foreground">{text.switchWorkspace}</DropdownMenuLabel>
    {blocked ? <p role="status" className="px-2 py-1.5 text-xs leading-5 text-muted-foreground">{blocked}</p>
      : change.error && <p role="alert" className="px-2 py-1.5 text-xs leading-5 text-destructive">{text[change.error]}</p>}
    {state.workspaces.map(w => {
      const current = w.id === state.activeId;
      return <DropdownMenuCheckboxItem key={w.id} role="menuitemradio" textValue={w.name}
        className="cursor-pointer gap-2 py-2 data-[state=checked]:font-semibold" checked={current} disabled={!current && !!blocked}
        onSelect={event => {
          if (current) return;
          event.preventDefault();
          void change.select(w.id);
        }}>
        <span className="min-w-0 flex-1 break-words">{w.name}</span>
        {w.production && <Badge variant="outline" className="border-destructive/25 bg-[var(--flow-failure-bg)] text-destructive">{text.production}</Badge>}
      </DropdownMenuCheckboxItem>;
    })}
  </>;
}

export function WorkspaceSettings() {
  const text = workspaceMessages[useI18n().locale];
  const { data } = useQuery(workspaceQuery, queryClient);
  return <section className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-5">
    <div className="min-w-0 flex-1 basis-64 space-y-1.5">
      <h2 className="font-semibold">{text.workspace}</h2>
      <p className="text-xs leading-5 text-muted-foreground">{text.description}</p>
    </div>
    {data ? <Dialog>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline">{text.manage}</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{text.manage}</DialogTitle>
          <DialogDescription>{text.description}</DialogDescription>
        </DialogHeader>
        <WorkspaceManager state={data} />
      </DialogContent>
    </Dialog> : <span role="alert">{text.unavailable}</span>}
  </section>;
}

function WorkspaceManager({ state }: { state: WorkspaceState }) {
  const text = workspaceMessages[useI18n().locale];
  const [draft, setDraft] = useState<Workspace>();
  const [confirmed, setConfirmed] = useState(false);
  const busy = useWorkspaceBusy();
  const change = useMutation({
    mutationFn: async (value: Workspace) => value.id
      ? UpdateWorkspace(value.id, value.name, value.production)
      : CreateWorkspace(value.name, value.production),
    onSuccess: updated => {
      if (updated.activeId !== state.activeId) return;
      queryClient.setQueryData(workspaceQuery.queryKey, updated);
      setDraft(undefined);
    },
  }, queryClient);
  const locked = busy || change.isPending;
  const removingGuard = draft && !draft.production && state.workspaces.some(w => w.id === draft.id && w.production);
  const canSave = draft?.name.trim() && !locked && (!removingGuard || confirmed);
  const error = change.error?.message;

  function edit(workspace?: Workspace) {
    change.reset();
    setConfirmed(false);
    setDraft(workspace);
  }

  return <div className="min-w-0 space-y-3 text-sm">
    {busy && !change.isPending && <p role="status" className="text-destructive">{text.busy}</p>}
    {draft ? <form className="space-y-4" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      if (canSave) change.mutate(draft);
    }}>
      <label className="grid gap-1.5 font-medium">
        {text.name}
        <Input value={draft.name} aria-describedby="workspace-name-hint" maxLength={48} required disabled={change.isPending}
          onChange={event => { change.reset(); setDraft({ ...draft, name: event.target.value }); }} />
      </label>
      <p id="workspace-name-hint" className="text-xs text-muted-foreground">{text.nameHint}</p>
      <div className="flex items-center justify-between gap-3 rounded-md border p-3">
        <div><strong>{text.production}</strong><p className="text-xs text-muted-foreground">{text.guard}</p></div>
        <Switch aria-label={text.production} checked={draft.production} disabled={change.isPending}
          onCheckedChange={production => { setConfirmed(false); setDraft({ ...draft, production }); }} />
      </div>
      {removingGuard && <label className="flex items-center gap-2 text-destructive">
        <Checkbox checked={confirmed} disabled={change.isPending} onCheckedChange={setConfirmed} />
        {text.removeGuard}
      </label>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={change.isPending} onClick={() => edit()}>{text.cancel}</Button>
        <Button type="submit" disabled={!canSave}>{draft.id ? text.save : text.create}</Button>
      </div>
    </form> : <>
      <ul className="divide-y rounded-lg border">
        {state.workspaces.map(w => {
          const active = w.id === state.activeId;
          return <li key={w.id} className="flex flex-wrap items-center gap-2 p-3">
            <div className="mr-auto min-w-0 flex-1 basis-36">
              <div className="break-words font-semibold">{w.name}</div>
              <div className="flex flex-wrap gap-x-2 text-xs font-medium">
                {active && <span className="text-[var(--accent-text)]">{text.current}</span>}
                {w.production && <span className="text-destructive">{text.production}</span>}
              </div>
            </div>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`${text.edit} ${w.name}`} disabled={locked} onClick={() => edit(w)}><Pencil aria-hidden /></Button>
          </li>;
        })}
      </ul>
      <Button type="button" size="sm" disabled={locked} onClick={() => edit({ id: '', name: '', production: false })}><Plus aria-hidden />{text.add}</Button>
    </>}
    {change.isError && <p role="alert" className="text-destructive">{error?.includes('duplicate workspace') ? text.duplicate
      : error?.includes('invalid workspace name') ? text.nameHint : error?.includes('stop active') ? text.busy : text.failed}</p>}
  </div>;
}
