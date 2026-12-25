import { forwardRef, useEffect, type ComponentPropsWithoutRef } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { FileInput, FolderTree, Gauge, History, KeyRound, LayoutDashboard, Logs, Network, PanelLeftClose, PanelLeftOpen, Phone, PhoneIncoming, Play, Radio, Settings, SquareTerminal, Workflow, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePhone } from '@/features/phone/phone-session';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { LiveCaptureDialog } from '@/features/logs/components/live-capture-dialog';
import { useExecutionActiveScenarioId, useExecutionStatus } from '@/features/execution/store/execution-store';
import { suiteRunPending, useSuiteRunStore } from '@/features/scenario/store/suite-run-store';
import { usePersistFlowSession } from '@/features/scenario/hooks/use-persist-flow-session';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { openSettings, useSettingsModal } from '@/features/settings/store/settings-modal-store';
import {
  useNavigationCollapsed, useWorkspaceConsoleOpen, useWorkspaceLastOpenedScenarioId,
  useWorkspaceLastOpenedScenarioName, useWorkspaceLeftPanel, useWorkspacePanelActions,
} from './store/workspace-panel-store';

const itemStyle = 'relative flex h-10 w-full shrink-0 cursor-pointer items-center gap-3 rounded-[10px] px-3 text-left text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground dark:hover:bg-sidebar-accent/50 focus-visible:outline-2 focus-visible:outline-ring aria-expanded:bg-sidebar-accent aria-[current=page]:font-semibold';

type NavButtonProps = ComponentPropsWithoutRef<'button'> & { compact: boolean; label: string; caption?: string };

const NavButton = forwardRef<HTMLButtonElement, NavButtonProps>(function NavButton(
  { compact, label, caption, children, title = label, className = itemStyle, ...props }, ref
) {
  const button = <Button variant="ghost" size="custom" ref={ref} type="button" aria-label={label} title={compact ? undefined : title}
    className={cn('justify-start', className, compact && caption && 'rail-caption h-[54px] flex-col justify-center gap-1 px-0 text-[11px] leading-4')} {...props}>
    {children}
    {compact && caption && <span aria-hidden className="max-w-full truncate">{caption}</span>}
  </Button>;
  if (!compact) return button;
  return <Tooltip>
    <TooltipTrigger asChild>{button}</TooltipTrigger>
    <TooltipContent side="right" sideOffset={10} collisionPadding={6}>{title}</TooltipContent>
  </Tooltip>;
});

type Page = '/flow/dashboard' | '/flow/phone' | '/flow' | '/flow/soak' | '/flow/pcap' | '/settings/sip' | '/settings/register';

export function AppSidebar() {
  const { messages, locale } = useI18n();
  const incoming = usePhone(state => Object.values(state.lines).find(line => line.phase === 'incoming'));
  const phoneLabel = locale === 'ko' ? '소프트폰' : 'Softphone';
  const copy = messages.appSidebar;
  const nav = messages.workspace;
  const location = useLocation();
  const navigate = useNavigate();
  const persist = usePersistFlowSession();
  const consoleOpen = useWorkspaceConsoleOpen();
  const leftPanel = useWorkspaceLeftPanel();
  const lastId = useWorkspaceLastOpenedScenarioId();
  const lastName = useWorkspaceLastOpenedScenarioName();
  const { isFlowRoot, isFlowScenarioRoute, scenarioId, scenarioName } = useCurrentFlowScenario();
  const { toggleConsole, toggleLeftPanel, setNavigationCollapsed, setLastOpenedScenario } = useWorkspacePanelActions();
  useEffect(() => {
    if (isFlowScenarioRoute && scenarioId && scenarioName && (lastId !== scenarioId || lastName !== scenarioName)) {
      setLastOpenedScenario(scenarioId, scenarioName);
    }
  }, [isFlowScenarioRoute, scenarioId, scenarioName, lastId, lastName, setLastOpenedScenario]);
  const executionRunning = useExecutionStatus() === 'running';
  const suiteRunning = useSuiteRunStore((state) => suiteRunPending(state.run));
  const running = executionRunning || suiteRunning;
  const activeExecutionId = useExecutionActiveScenarioId();
  const collapsed = useNavigationCollapsed() ?? true;
  const results = isFlowRoot && (location.search?.view === 'results' || location.search?.view === 'logs');
  const Collapse = collapsed ? PanelLeftOpen : PanelLeftClose;
  const toggleLabel = collapsed ? nav.expand : nav.collapse;
  const deskLabel = locale === 'ko' ? '성능 시험' : 'Performance testing';
  const ko = locale === 'ko';
  const settingsOpen = useSettingsModal(state => state.open);
  const captions: Record<Page, string> = {
    '/flow/dashboard': ko ? '홈' : 'Home',
    '/flow/phone': ko ? '전화' : 'Phone',
    '/flow': ko ? '시나리오' : 'Flows',
    '/flow/soak': ko ? '성능 시험' : 'Load',
    '/flow/pcap': 'PCAP',
    '/settings/sip': 'PBX',
    '/settings/register': ko ? '등록' : 'Register',
  };

  async function go(to: Page, reports = false) {
    if (location.pathname === to && results === reports) return;
    if (!await persist()) return;
    try {
      if (to === '/flow') await navigate({ to, search: reports ? { view: 'logs' } : {} });
      else await navigate({ to });
    } catch (error) {
      toast.error(copy.navigateFailed.replace('{error}', String(error)));
    }
  }

  async function openSettingsModal() {
    if (!await persist()) return;
    try {
      openSettings();
    } catch (error) {
      toast.error(copy.navigateFailed.replace('{error}', String(error)));
    }
  }

  async function openLast() {
    if (!lastId || !await persist()) return;
    try {
      await navigate({ to: '/flow/$id', params: { id: lastId }, search: { name: lastName ?? undefined } });
    } catch (error) {
      toast.error(copy.navigateFailed.replace('{error}', String(error)));
    }
  }

  function page(to: Page, title: string, Icon: LucideIcon, active = location.pathname === to, reports = false) {
    const live = to === '/flow/soak' && running && activeExecutionId !== 'operator-phone';
    return <NavButton compact={collapsed} label={title} caption={reports ? (ko ? '실행 로그' : 'Logs') : captions[to]} aria-current={active ? 'page' : undefined} onClick={() => void go(to, reports)}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {!collapsed && <span className="truncate">{title}</span>}
      {live && <span role="status" aria-label={messages.runLogs.running}
        className={cn('shrink-0 rounded-full bg-emerald-300 text-emerald-950', collapsed ? 'absolute right-0 top-0 p-0.5' : 'ml-auto px-1.5 py-0.5 text-[11px]')}>
        {collapsed ? <Play aria-hidden="true" className="size-2.5 fill-current" /> : messages.runLogs.running}
      </span>}
    </NavButton>;
  }

  function section(label: string) {
    return collapsed ? <div className="mx-2 my-1 h-px shrink-0 bg-sidebar-foreground/20" />
      : <h2 className="px-3 pt-4 pb-1.5 text-xs font-semibold text-sidebar-foreground/80">{label}</h2>;
  }

  return <TooltipProvider delayDuration={180} disableHoverableContent>
    <aside aria-label={nav.navigation} className={cn('operator-rail flex h-full shrink-0 flex-col text-sidebar-foreground', collapsed ? 'w-[70px] px-1.5 [&_button]:justify-center [&_button]:px-0 [&_button>svg]:size-5' : 'w-52 px-3 lg:w-56')}>
    <div className={cn('flex shrink-0 items-center py-3', collapsed ? 'flex-col gap-2' : 'justify-between pl-1')}>
      <Button variant="ghost" size="custom" type="button" onClick={() => void go('/flow/dashboard')} title={copy.home} aria-label={copy.home}
        className="flex h-10 cursor-pointer items-center gap-2.5 rounded-xl text-foreground hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring">
        <img src="/favicon.png?v=alice" alt="" className="size-10 rounded-xl bg-white/10 object-contain p-0.5" draggable={false} />
        {!collapsed && <span className="text-[18px] font-bold tracking-[-0.04em]">TeleFlow</span>}
      </Button>
      <NavButton compact label={toggleLabel} onClick={() => setNavigationCollapsed(!collapsed)} aria-expanded={!collapsed}
        className="grid size-8 cursor-pointer place-items-center rounded-lg text-sidebar-foreground hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring">
        <Collapse aria-hidden="true" className="size-4" />
      </NavButton>
    </div>
    <nav aria-label={nav.navigation} className="-mx-1 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1 pt-1 pb-3">
      {page('/flow/dashboard', nav.dashboard, LayoutDashboard)}
      {page('/settings/sip', messages.flowHome.pbxSettings, Network, location.pathname === '/settings/sip')}
      {page('/settings/register', messages.registerProfiles.nav, KeyRound)}
      {page('/flow/phone', incoming ? `${phoneLabel} · ${incoming.instanceId} ← ${incoming.peer}` : phoneLabel, incoming ? PhoneIncoming : Phone)}
      {page('/flow', messages.flowHome.scenarios, Workflow, (isFlowRoot && !results) || isFlowScenarioRoute)}
      {isFlowScenarioRoute ? <NavButton compact={collapsed} label={nav.editorList} caption={ko ? '목록' : 'List'} aria-expanded={leftPanel === 'scenario'} onClick={() => toggleLeftPanel('scenario')}>
        <FolderTree aria-hidden="true" className="size-4 shrink-0" />{!collapsed && nav.editorList}
      </NavButton> : lastId && <NavButton compact={collapsed} caption={ko ? '최근' : 'Recent'} label={lastName ? `${nav.resume}: ${lastName}` : nav.resume} onClick={() => void openLast()}>
        <History aria-hidden="true" className="size-4 shrink-0" />{!collapsed && <span className="truncate">{lastName || nav.resume}</span>}
      </NavButton>}
      {page('/flow/soak', deskLabel, Gauge)}
      {section(nav.analysis)}
      {page('/flow', messages.runLogs.title, Logs, results, true)}
      {section(nav.tools)}
      <LiveCaptureDialog trigger={<NavButton compact={collapsed} label={messages.liveCapture.title} caption={ko ? '캡처' : 'Capture'}>
        <Radio className="size-4 shrink-0" aria-hidden="true" />{!collapsed && nav.capture}
      </NavButton>} />
      {page('/flow/pcap', messages.pcapImport.title, FileInput)}
    </nav>
    <div className="flex shrink-0 flex-col gap-1 border-t border-sidebar-foreground/15 py-1.5">
      {isFlowScenarioRoute && <NavButton compact={collapsed} label={copy.console} aria-expanded={consoleOpen} onClick={toggleConsole}>
        <SquareTerminal className="size-4 shrink-0" aria-hidden="true" />{!collapsed && copy.console}
      </NavButton>}
      <NavButton compact={collapsed} label={copy.settings} caption={ko ? '설정' : 'Settings'}
        aria-current={settingsOpen ? 'page' : undefined}
        onClick={() => void openSettingsModal()}>
        <Settings aria-hidden="true" className="size-4 shrink-0" />
        {!collapsed && <span className="truncate">{copy.settings}</span>}
      </NavButton>
    </div>
    </aside>
  </TooltipProvider>;
}
