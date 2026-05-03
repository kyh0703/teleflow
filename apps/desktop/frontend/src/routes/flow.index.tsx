import { Link, createFileRoute } from '@tanstack/react-router';
import { Bell, ChevronRight, GitBranch, Play, SquareTerminal } from 'lucide-react';
import { useEffect } from 'react';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ScenarioTree } from '@/features/scenario/components/scenario-tree';
import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';

export const HOME_NOTICE_ITEMS = [
  {
    category: '공지',
    date: '준비 중',
    title: '외부 공지 피드',
    summary: '운영 공지가 연결되면 최신 안내가 이 위치에 표시됩니다.',
    accentClass: 'bg-[#0071e3]',
  },
  {
    category: '업데이트',
    date: '준비 중',
    title: '릴리즈 노트',
    summary: '새 버전 안내와 변경 사항을 홈에서 바로 확인할 수 있습니다.',
    accentClass: 'bg-[#34c759]',
  },
  {
    category: '공지',
    date: '준비 중',
    title: '공지사항 전체보기',
    summary: '공지와 업데이트를 한 화면에서 확인하는 전체보기 페이지가 준비됩니다.',
    accentClass: 'bg-[#ff9f0a]',
  },
  {
    category: '업데이트',
    date: '준비 중',
    title: '워크스페이스 개선',
    summary: '시나리오 작업 흐름에 영향을 주는 변경 사항을 이 영역에서 안내합니다.',
    accentClass: 'bg-[#af52de]',
  },
];

function HomeNoticePreview() {
  return (
    <section
      aria-labelledby="home-notice-title"
      className="w-full max-w-5xl rounded-lg border border-border bg-card px-5 py-4 shadow-[rgba(0,0,0,0.08)_0px_8px_24px_0px] dark:bg-[#242426]"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-[#fafafc] dark:bg-[#2a2a2d]">
            <Bell className="size-4 text-[var(--accent-text)]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 id="home-notice-title" className="text-sm font-semibold text-foreground">
                공지사항
              </h2>
              <Badge variant="outline" className="h-5 px-2 text-[10px] text-muted-foreground">
                미리보기
              </Badge>
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">공지 및 릴리즈 소식</p>
          </div>
        </div>

        <Link
          to="/flow/notices"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--accent-text)] transition-colors hover:bg-secondary"
        >
          전체 보기
          <ChevronRight className="size-3.5" />
        </Link>
      </div>

      <ScrollArea
        data-testid="home-notice-scroll"
        className="mt-4 h-48 pr-2"
      >
        <div className="divide-y divide-border">
          {HOME_NOTICE_ITEMS.map((item, index) => (
            <article key={item.title} className="flex gap-3 py-3 first:pt-0 last:pb-0">
              <div className={`mt-1 h-9 w-1 rounded-full ${index === 0 ? item.accentClass : 'bg-border'}`} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="h-5 rounded-md px-2 text-[10px]">
                    {item.category}
                  </Badge>
                  <span className="text-xs text-muted-foreground">{item.date}</span>
                </div>
                <h3 className="mt-1 truncate text-sm font-semibold text-foreground">{item.title}</h3>
                <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">{item.summary}</p>
              </div>
            </article>
          ))}
        </div>
      </ScrollArea>
    </section>
  );
}

export function FlowEmptyShell() {
  const { resetForFlowRoot } = useWorkspacePanelActions();

  useEffect(() => {
    resetForFlowRoot();
  }, [resetForFlowRoot]);

  return (
    <div className="flex h-full min-h-0 bg-background">
      <aside
        data-testid="flow-sidebar-shell"
        className="flex shrink-0 flex-col border-r border-border bg-[#f5f5f7] dark:bg-[#1d1d1f]"
        style={{ width: FLOW_WORKSPACE_SIDEBAR_WIDTH }}
      >
        <ScenarioTree />
      </aside>

      <section className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[#f5f5f7] px-6 py-8 dark:bg-black sm:px-10 lg:px-14">
        <div className="flex w-full flex-col items-center gap-4">
          <div className="grid w-full max-w-5xl items-center gap-8 rounded-lg bg-card p-6 shadow-[rgba(0,0,0,0.22)_3px_5px_30px_0px] dark:bg-[#242426] lg:grid-cols-[1fr_0.95fr] lg:p-8">
            <div className="hidden overflow-hidden rounded-lg bg-black p-4 sm:block">
              <div className="relative h-[260px] rounded-lg border border-white/12 bg-[#111113] sm:h-[320px]">
                <div className="absolute left-8 top-8 flex h-14 w-32 items-center justify-center rounded-lg bg-white text-[#1d1d1f]">
                  <GitBranch className="mr-2 size-4 text-[var(--accent-text)]" />
                  <span className="text-xs font-semibold">Start</span>
                </div>
                <div className="absolute left-[10.5rem] top-[3.75rem] h-px w-24 bg-white/32" />
                <div className="absolute right-12 top-12 flex h-14 w-32 items-center justify-center rounded-lg bg-[#0071e3] text-white">
                  <Play className="mr-2 size-4" />
                  <span className="text-xs font-semibold">Run</span>
                </div>
                <div className="absolute left-1/2 top-[8.5rem] h-20 w-px -translate-x-1/2 bg-white/22" />
                <div className="absolute left-[calc(50%-2px)] top-[13rem] h-px w-28 bg-white/22" />
                <div className="absolute left-[calc(50%-2px)] top-[13rem] h-px w-28 -translate-x-full bg-white/22" />
                <div className="absolute left-1/2 top-[12.2rem] h-3 w-3 -translate-x-1/2 rounded-full border-2 border-white/70 bg-[#111113]" />
                <div className="absolute bottom-8 left-10 flex h-14 w-32 items-center justify-center rounded-lg bg-[#272729] text-white">
                  <SquareTerminal className="mr-2 size-4 text-[#2997ff]" />
                  <span className="text-xs font-semibold">Trace</span>
                </div>
                <div className="absolute bottom-8 right-12 h-14 w-32 rounded-lg border border-white/16 bg-[#2a2a2d]" />
              </div>
            </div>

            <div className="flex min-h-[260px] flex-col justify-center text-left sm:min-h-[320px]">
              <div className="inline-flex w-fit items-center gap-2 rounded-full border border-border bg-[#fafafc] px-4 py-2 text-[11px] font-medium uppercase text-muted-foreground dark:bg-[#2a2a2d]">
                SIP scenario builder
              </div>

              <div className="mt-6 max-w-xl">
                <h1 className="text-balance text-[clamp(2.25rem,4.4vw,3.5rem)] font-semibold leading-[1.08] text-foreground">
                  Design SIP dialogs with less visual noise.
                </h1>
                <p className="mt-5 max-w-lg text-[15px] leading-7 text-muted-foreground sm:text-base">
                  Select a scenario from the left rail to open the editor, then run and inspect the message flow from the same workspace.
                </p>
              </div>

              <div className="mt-8 flex flex-wrap gap-3 text-sm">
                <div className="rounded-full border border-border bg-[#fafafc] px-4 py-2 text-foreground dark:bg-[#2a2a2d]">
                  Scenario
                </div>
                <div className="rounded-full border border-border bg-[#fafafc] px-4 py-2 text-foreground dark:bg-[#2a2a2d]">
                  Builder
                </div>
                <div className="rounded-full border border-border bg-[#fafafc] px-4 py-2 text-foreground dark:bg-[#2a2a2d]">
                  Timeline
                </div>
              </div>
            </div>
          </div>
          <HomeNoticePreview />
        </div>
      </section>
    </div>
  );
}

export const Route = createFileRoute('/flow/')({
  component: FlowEmptyShell,
});
