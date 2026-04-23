import { createFileRoute } from '@tanstack/react-router';
import { Languages, Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { RoutePending } from '@/components/route-pending';
import { useI18n } from '@/lib/i18n/provider';
import type { AppLocale } from '@/lib/i18n/types';
import { UpdateSettingsCard } from '@/features/update/components/update-settings-card';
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
    <div className="overflow-hidden rounded-lg border border-border bg-card dark:bg-[#242426]">
      <div className="px-5 py-5">
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5 text-left">
            <h3 className="text-base font-semibold text-foreground">{title}</h3>
            <p className="text-xs leading-5 text-muted-foreground">{description}</p>
          </div>
          <div className="w-full shrink-0 sm:w-40">{control}</div>
        </div>
      </div>
    </div>
  );
}

function ThemeSelect({
  mounted,
  value,
  onChange,
  label,
  options,
}: {
  mounted: boolean;
  value: string;
  onChange: (value: string) => void;
  label: string;
  options: {
    system: string;
    dark: string;
    light: string;
  };
}) {
  if (!mounted) {
    return <div className="h-9 rounded-lg border border-border bg-[#fafafc] dark:bg-[#2a2a2d]" />;
  }

  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        className="border-border bg-[#fafafc] text-sm font-medium shadow-none dark:bg-[#2a2a2d]"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="system">
          <span className="flex items-center gap-2">
            <Monitor className="h-4 w-4" />
            {options.system}
          </span>
        </SelectItem>
        <SelectItem value="dark">
          <span className="flex items-center gap-2">
            <Moon className="h-4 w-4" />
            {options.dark}
          </span>
        </SelectItem>
        <SelectItem value="light">
          <span className="flex items-center gap-2">
            <Sun className="h-4 w-4" />
            {options.light}
          </span>
        </SelectItem>
      </SelectContent>
    </Select>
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
    return <div className="h-9 rounded-lg border border-border bg-[#fafafc] dark:bg-[#2a2a2d]" />;
  }

  return (
    <Select value={value} onValueChange={(nextValue) => onChange(nextValue as AppLocale)}>
      <SelectTrigger
        aria-label={label}
        className="border-border bg-[#fafafc] text-sm font-medium shadow-none dark:bg-[#2a2a2d]"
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
  const { theme, setTheme } = useTheme();
  const { locale, setLocale, messages } = useI18n();
  const copy = messages.settingsGeneral;

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <div className="space-y-6 p-6">
      <section className="space-y-4">
        <h2 className="text-xl font-semibold text-foreground">{copy.sectionTitle}</h2>

        <SettingsSelectCard
          title={copy.themeTitle}
          description={copy.themeDescription}
          control={
            <ThemeSelect
              mounted={mounted}
              value={theme ?? 'system'}
              onChange={setTheme}
              label={copy.themeLabel}
              options={copy.themeOptions}
            />
          }
        />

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

        <UpdateSettingsCard />
      </section>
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
