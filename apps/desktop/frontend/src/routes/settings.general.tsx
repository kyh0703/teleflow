import { createFileRoute } from '@tanstack/react-router';
import { Check, Languages, Monitor } from 'lucide-react';
import { themeOptions } from '@/lib/themes';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { RoutePending } from '@/components/route-pending';
import { useI18n } from '@/lib/i18n/provider';
import type { AppLocale } from '@/lib/i18n/types';
import { LicensePanel } from '@/features/settings/components/license-panel';
import { RunLogSettings } from '@/features/settings/components/run-log-settings';
import { WorkspaceSettings } from '@/features/workspaces/workspace-bar';
import { UpdateSettingsCard } from '@/features/update/components/update-settings-card';
import { MonitorAlertSettings } from '@/features/alerts/monitor-alert-settings';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

function SettingsSelectCard({
  title,
  description,
  control,
}: {
  title: string;
  description: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="operator-section-title">{title}</h2>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{description}</p>
      </div>
      <div className="w-full sm:w-44">{control}</div>
    </div>
  );
}

function ThemePicker() {
  const { theme, setTheme } = useTheme();
  const { messages } = useI18n();
  const copy = messages.settingsGeneral;

  return (
    <fieldset aria-label={copy.themeLabel} className="@container min-w-0 border-t pt-3">
      <h2 className="operator-section-title">{copy.themeTitle}</h2>
      <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{copy.themeDescription}</p>
      <RadioGroup name="theme" aria-label={copy.themeLabel} value={theme} onValueChange={setTheme}
        className="mt-3 grid grid-cols-1 gap-2 @min-[16rem]:grid-cols-2 @min-[33rem]:grid-cols-4 @min-[57rem]:grid-cols-7">
        {themeOptions(copy.themeOptions).map(([id, name]) => (
          <label key={id} className="group relative cursor-pointer">
            <RadioGroupItem className="peer sr-only" aria-label={name} value={id} />
            <span className="block h-full rounded-lg border border-border p-1 transition-colors group-hover:border-primary/60 peer-data-[state=checked]:border-primary peer-data-[state=checked]:ring-2 peer-data-[state=checked]:ring-primary/20 peer-focus-visible:outline-2 peer-focus-visible:outline-ring">
              <span aria-hidden="true" className={`${id} flex h-12 items-center justify-center rounded-md border border-border bg-background`}>
                {id === 'system' ? <Monitor className="size-6 text-muted-foreground" /> : (
                  <span className="flex w-4/5 items-center">
                    <span className="flex h-8 flex-1 flex-col justify-center gap-1 rounded-md border border-border bg-card px-1.5 shadow-sm">
                      <span className="h-1 w-3/4 rounded-full bg-primary" />
                      <span className="h-1 w-1/2 rounded-full bg-muted-foreground/55" />
                    </span>
                    <span className="h-px w-3 bg-muted-foreground" />
                    <span className="h-5 w-1/3 rounded-md bg-[var(--flow-command)] ring-1 ring-inset ring-[var(--flow-command-ink)]/25" />
                  </span>
                )}
              </span>
              <span className="flex items-center justify-between gap-1 px-1.5 pt-2 pb-1 text-xs font-medium">
                {name}
                {theme === id && <Check className="size-3.5 text-[var(--accent-text)]" aria-hidden="true" />}
              </span>
            </span>
          </label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}

function LanguageSelect({
  mounted,
  value,
  onChange,
  label,
  options,
}: {
  mounted: boolean;
  value: AppLocale;
  onChange: (value: AppLocale) => void;
  label: string;
  options: Record<AppLocale, string>;
}) {
  if (!mounted) {
    return <div className="h-9 rounded-lg border border-border bg-card" />;
  }

  return (
    <Select value={value} onValueChange={(nextValue) => onChange(nextValue as AppLocale)}>
      <SelectTrigger
        aria-label={label}
        className="border-border bg-card text-sm font-medium shadow-none"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="en">
          <span className="flex items-center gap-2">
            <Languages className="h-4 w-4" />
            {options.en}
          </span>
        </SelectItem>
        <SelectItem value="ko">
          <span className="flex items-center gap-2">
            <Languages className="h-4 w-4" />
            {options.ko}
          </span>
        </SelectItem>
      </SelectContent>
    </Select>
  );
}

export function SettingsGeneralPage() {
  const [mounted, setMounted] = useState(false);
  const { locale, setLocale, messages } = useI18n();
  const copy = messages.settingsGeneral;

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <div className="@container/settings min-w-0">
      <h1 className="sr-only">{messages.appSidebar.settings}</h1>
      <div className="grid items-start gap-4 @min-[62rem]/settings:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          <section className="operator-panel grid min-w-0 gap-4 p-4">
            <SettingsSelectCard
              title={copy.languageTitle}
              description={copy.languageDescription}
              control={
                <LanguageSelect
                  mounted={mounted}
                  value={locale}
                  onChange={setLocale}
                  label={copy.languageLabel}
                  options={copy.languageOptions}
                />
              }
            />
            <ThemePicker />
          </section>
          <WorkspaceSettings />
          <MonitorAlertSettings />
        </div>
        <div className="grid min-w-0 gap-4">
          <RunLogSettings />
          <LicensePanel />
          <UpdateSettingsCard />
        </div>
      </div>
    </div>
  );
}

export function SettingsGeneralPending() {
  const { messages } = useI18n();
  const copy = messages.settingsGeneral;

  return (
    <RoutePending
      title={copy.pendingTitle}
      description={copy.pendingDescription}
    />
  );
}

export const Route = createFileRoute('/settings/general')({
  component: SettingsGeneralPage,
  pendingComponent: SettingsGeneralPending,
});
