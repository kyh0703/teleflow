import { Link } from '@tanstack/react-router';
import { ChevronDown, KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { formatRegisterProfileError, useRegisterProfiles } from '../api';
import { appliedRegisterProfile, pinRegisterProfile, useRegisterOverlay } from '../overlay-store';

const OFF = '';

export function ProfileChip({
  scenarioId,
  enabled,
  onEnabledChange,
  className,
}: {
  scenarioId: string;
  enabled: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  className?: string;
}) {
  const copy = useI18n().messages.registerProfiles;
  const profiles = useRegisterProfiles();
  const overlay = useRegisterOverlay();
  const loaded = profiles.data !== undefined && overlay.data !== undefined;
  const applied = loaded ? appliedRegisterProfile(profiles.data, scenarioId, overlay.data) : undefined;
  const failure = loaded ? null : (profiles.error ?? overlay.error);
  const loading = enabled && !loaded && !failure;
  const label = !enabled
    ? copy.chip.off
    : loaded
      ? (applied?.name ?? copy.chip.none)
      : failure
        ? copy.chip.failed
        : '…';

  async function choose(profileId: string) {
    try {
      await pinRegisterProfile(scenarioId, profileId);
      onEnabledChange?.(true);
    } catch (error) {
      toast.error(formatRegisterProfileError(error, copy.errors));
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={loading}>
        <Button
          className={cn('max-w-full min-w-0 data-[state=open]:bg-secondary', className)}
          type="button"
          variant="outline"
          size="xs"
          title={copy.chip.label}
          aria-busy={loading}
        >
          <KeyRound aria-hidden="true" />
          <span className="truncate">REGISTER · {label}</span>
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto"
        align="start"
        collisionPadding={8}
      >
        {(onEnabledChange || loaded) && (
          <DropdownMenuRadioGroup value={enabled ? applied?.id : OFF}>
            {onEnabledChange && (
              <DropdownMenuRadioItem className="cursor-pointer" value={OFF} onSelect={() => onEnabledChange(false)}>
                {copy.chip.off}
              </DropdownMenuRadioItem>
            )}
            {loaded &&
              profiles.data.map((item) => (
                <DropdownMenuRadioItem
                  key={item.id}
                  className="cursor-pointer"
                  value={item.id}
                  onSelect={() => void choose(item.id)}
                >
                  <span className="min-w-0 break-words">{item.name}</span>
                </DropdownMenuRadioItem>
              ))}
          </DropdownMenuRadioGroup>
        )}
        {failure && (
          <>
            <DropdownMenuLabel className="text-xs font-normal break-words text-destructive">
              {formatRegisterProfileError(failure, copy.errors)}
            </DropdownMenuLabel>
            <DropdownMenuItem
              className="cursor-pointer"
              inset
              onSelect={() => {
                if (!profiles.data) void profiles.refetch();
                if (!overlay.data) void overlay.refetch();
              }}
            >
              {copy.page.retry}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="cursor-pointer" asChild inset>
          <Link to="/settings/register">{copy.chip.manage}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
