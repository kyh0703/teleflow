import { ChevronDown, ChevronUp, Search } from 'lucide-react';
import { createContext, Fragment, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { InputGroup, InputGroupInput } from '@/components/ui/input-group';
import { cn } from '@/lib/utils';
import { sipSourceRows, type SipLine, type SipRow } from '../lib/sip-source';

const messages = {
  en: {
    search: 'Search raw SIP', previous: 'Previous match', next: 'Next match', matches: 'Matches',
    changed: 'Changed', added: 'Added', removed: 'Removed', only: 'Changes only', none: 'No changes',
    before: 'Before', after: 'After',
  },
  ko: {
    search: '원문 검색', previous: '이전 검색 결과', next: '다음 검색 결과', matches: '검색 결과',
    changed: '변경', added: '추가', removed: '삭제', only: '변경만 보기', none: '변경 사항 없음',
    before: '변경 전', after: '변경 후',
  },
};

const syntax = {
  method: 'font-bold text-[var(--accent-text)]',
  header: 'font-semibold text-[var(--flow-phone-ink)]',
  ip: 'text-[var(--flow-command-ink)]',
  port: 'text-[var(--flow-event-ink)]',
  sdp: 'font-semibold text-[var(--flow-phone-ink)]',
  attribute: 'font-semibold text-[var(--flow-command-ink)]',
  media: 'font-bold text-[var(--accent-text)]',
};

function statusStyle(code: string) {
  if (code === '1') return 'font-bold text-[var(--accent-text)]';
  if (code === '2') return 'font-bold text-[var(--flow-success-text)]';
  if (code === '3') return 'font-bold text-[var(--flow-event-ink)]';
  return 'font-bold text-destructive';
}

const CurrentMatch = createContext(0);

function SearchMatch({ index, children }: { index: number; children: string }) {
  const current = useContext(CurrentMatch) === index;
  return <mark aria-current={current || undefined} className={cn('scroll-mt-9 rounded-xs',
    current ? 'bg-primary text-primary-foreground' : 'bg-[var(--flow-event)] text-[var(--flow-event-ink)]')}>
    {children}
  </mark>;
}

function renderSource(rows: SipRow[], compare: boolean, onlyChanges: boolean, query: string) {
  const pattern = query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu') : null;
  let count = 0;

  function paint({ text, tokens }: SipLine) {
    if (!pattern && !tokens.length) return text;
    const parts: ReactNode[] = [];
    let cursor = 0;
    let next = 0;

    function paintUntil(end: number) {
      while (cursor < end) {
        const token = tokens[next];
        if (!token || cursor < token.start) {
          const stop = token ? Math.min(token.start, end) : end;
          parts.push(text.slice(cursor, stop));
          cursor = stop;
        } else if (cursor >= token.end) {
          next++;
        } else {
          const stop = Math.min(token.end, end);
          const style = token.kind === 'status' ? statusStyle(text[token.start]) : syntax[token.kind];
          parts.push(<span key={cursor} data-sip-token={token.kind} className={style}>{text.slice(cursor, stop)}</span>);
          cursor = stop;
        }
      }
    }

    if (pattern) {
      for (let match; (match = pattern.exec(text));) {
        paintUntil(match.index);
        parts.push(<SearchMatch key={cursor} index={count++}>{match[0]}</SearchMatch>);
        cursor = pattern.lastIndex;
      }
    }
    paintUntil(text.length);
    return parts;
  }

  const body: ReactNode[] = [];
  for (const [index, { left, right, change }] of rows.entries()) {
    if (!compare) {
      if (left) body.push(<Fragment key={index}>{paint(left)}{left.ending}</Fragment>);
      continue;
    }
    if (onlyChanges && change === 'same') continue;
    body.push(<tr key={index} data-change={change}>
      <td className={cn('border-r border-border', change !== 'same' && (left
        ? "bg-[var(--flow-failure-bg)] before:text-destructive before:content-['−']" : 'bg-muted/70'))}>
        {left && paint(left)}
      </td>
      <td className={cn(change !== 'same' && (right
        ? "bg-[var(--flow-success-bg)] before:text-[var(--flow-success-text)] before:content-['+']" : 'bg-muted/70'))}>
        {right && paint(right)}
      </td>
    </tr>);
  }
  return { body, count };
}

const arrowStyle = 'rounded text-muted-foreground enabled:cursor-pointer enabled:hover:bg-accent enabled:hover:text-foreground disabled:opacity-40';

interface SipSourceViewProps {
  source: string;
  comparison?: string;
  locale: 'ko' | 'en';
  labels?: readonly [string, string];
}

export function SipSourceView({ source, comparison, locale, labels }: SipSourceViewProps) {
  const copy = messages[locale];
  const compare = comparison !== undefined;
  const pane = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [position, setPosition] = useState(0);
  const { rows, counts } = useMemo(() => sipSourceRows(source, comparison), [source, comparison]);
  const { body, count } = useMemo(() => renderSource(rows, compare, onlyChanges, query), [rows, compare, onlyChanges, query]);
  const current = count ? (position % count + count) % count : 0;

  useLayoutEffect(() => {
    setPosition(0);
    if (pane.current) {
      pane.current.scrollTop = 0;
      pane.current.scrollLeft = 0;
    }
  }, [rows, onlyChanges]);

  useLayoutEffect(() => {
    if (count) pane.current?.querySelector('mark[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [position, body, count]);

  function step(delta: number) {
    if (count) setPosition((index) => index + delta);
  }

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-2 py-1 text-xs">
      <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-0.5">
        <InputGroup className="mr-0.5 h-auto flex-1 gap-1.5 px-1.5">
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <InputGroupInput type="search" aria-label={copy.search} placeholder={copy.search} value={query} spellCheck={false} autoComplete="off"
            className="h-6 p-0 text-xs md:text-xs"
            onChange={(event) => { setQuery(event.target.value); setPosition(0); }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              step(event.shiftKey ? -1 : 1);
            }} />
          {query && <output aria-label={copy.matches} className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
            {count ? `${current + 1}/${count}` : '0/0'}
          </output>}
        </InputGroup>
        <Button type="button" variant="ghost" size="icon-xs" className={arrowStyle} aria-label={copy.previous} title={copy.previous} disabled={!count} onClick={() => step(-1)}>
          <ChevronUp className="size-4" aria-hidden="true" />
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" className={arrowStyle} aria-label={copy.next} title={copy.next} disabled={!count} onClick={() => step(1)}>
          <ChevronDown className="size-4" aria-hidden="true" />
        </Button>
      </div>
      {compare && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-medium tabular-nums">
        <span className="text-[var(--accent-text)]">{copy.changed} {counts.changed}</span>
        <span className="text-[var(--flow-success-text)]">{copy.added} {counts.added}</span>
        <span className="text-destructive">{copy.removed} {counts.removed}</span>
        <label className="flex cursor-pointer items-center gap-1">
          <Checkbox className="size-3.5 cursor-pointer" checked={onlyChanges} onCheckedChange={setOnlyChanges} />
          {copy.only}
        </label>
      </div>}
    </div>
    <div ref={pane} tabIndex={0} className="min-h-0 flex-1 overflow-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
      <CurrentMatch.Provider value={current}>
        {compare ? <table className="w-full min-w-[38rem] table-fixed border-separate border-spacing-0 text-left text-xs">
          <thead className="sticky top-0 z-10 bg-muted [&_th]:border-b [&_th]:border-border [&_th]:px-3 [&_th]:py-1 [&_th]:font-semibold">
            <tr>
              <th scope="col" className="truncate border-r">{labels?.[0] ?? copy.before}</th>
              <th scope="col" className="truncate">{labels?.[1] ?? copy.after}</th>
            </tr>
          </thead>
          <tbody className="font-mono leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] [&_td]:relative [&_td]:h-5 [&_td]:pr-2 [&_td]:pl-5 [&_td]:align-top [&_td]:before:absolute [&_td]:before:left-1.5 [&_td]:before:font-bold">
            {body}
          </tbody>
        </table> : <pre className="px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</pre>}
      </CurrentMatch.Provider>
      {compare && !body.length && <p className="px-3 py-2 text-xs text-muted-foreground">{copy.none}</p>}
    </div>
  </div>;
}
