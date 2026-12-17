import { SlidersHorizontal, StickyNote, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { formatEventLabel } from '../lib/event-label';
import { getInstanceDisplayName } from '../lib/instance-key';
import { NODE_CATEGORY_THEMES } from '../lib/node-category-theme';
import { useFlowEditorActions, useFlowEditorValidationErrors } from '../store/flow-editor-context';
import type { ScenarioNode } from '../types/scenario';
import { nodeMessages } from './nodes/node-messages';
import { commandTitle } from './nodes/step-presentation';
import { CommandProperties } from './properties/command-properties';
import { EventProperties } from './properties/event-properties';
import { SipInstanceProperties } from './properties/sip-instance-properties';
import { StartPoolProperties } from './properties/start-pool-properties';

export function PropertiesPanel({ node }: { node: ScenarioNode }) {
  const { locale } = useI18n();
  const copy = nodeMessages[locale].panel;
  const { updateNodeData, setSelectedNode, onNodesChange } = useFlowEditorActions();
  const issues = useFlowEditorValidationErrors().filter(error => error.nodeId === node.id);
  const note = typeof node.data.editorNote === 'string' && node.data.editorNote.trim();
  const tone = node.type === 'command' || node.type === 'event' ? node.type : 'sipInstance';
  const title = node.type === 'command' ? commandTitle(node.data)
    : node.type === 'event' ? formatEventLabel(node.data.event) : getInstanceDisplayName(node);

  function close() {
    setSelectedNode(null);
    if (node.selected) onNodesChange([{ id: node.id, type: 'select', selected: false }]);
    document.getElementById('xyflow')?.focus({ preventScroll: true });
  }

  function update(data: Partial<ScenarioNode['data']>) {
    updateNodeData(node.id, data);
  }

  return (
    <aside className="flex h-full min-h-0 flex-col bg-card/95 text-card-foreground" aria-label={copy.title}>
      <div className="operator-bar flex shrink-0 items-center gap-2.5 px-4 py-3">
        <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${NODE_CATEGORY_THEMES[tone].paletteItemClass}`}>
          <SlidersHorizontal className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted-foreground">{copy.title}</div>
          <h3 className="truncate text-sm font-semibold" title={title}>{title}</h3>
        </div>
        <Button variant="ghost" size="icon-sm" type="button" aria-label={copy.close} title={copy.close} onClick={close}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <div key={node.id} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4">
        {issues.length > 0 && (
          <div role="alert" className="space-y-1.5 rounded-lg border border-destructive/25 bg-[var(--flow-failure-bg)] px-3 py-2 text-[13px] wrap-anywhere text-destructive">
            {issues.map(({ message }, index) => <p key={index}>{message}</p>)}
          </div>
        )}
        {note && <div className="flex gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
          <StickyNote className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label={copy.note} />
          <span className="min-w-0 whitespace-pre-wrap wrap-anywhere">{note}</span>
        </div>}
        {node.type === 'command' && <CommandProperties node={node} onUpdate={update} />}
        {node.type === 'event' && <EventProperties node={node} onUpdate={update} />}
        {(node.type === 'phone' || node.type === 'trunk' || node.type === 'sipInstance') && (
          <SipInstanceProperties node={node} onUpdate={update} />
        )}
        {(node.type === 'phonePool' || node.type === 'trunkPool' || node.type === 'startPool') && (
          <StartPoolProperties node={node} onUpdate={update} />
        )}
      </div>
    </aside>
  );
}
