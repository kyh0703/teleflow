import { Link } from '@tanstack/react-router';
import { ChevronDown, KeyRound } from 'lucide-react';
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
import { useRegisterProfiles } from '../api';
import {
  appliedRegisterProfile,
  pinRegisterProfile,
  setDefaultRegisterProfile,
  useRegisterOverlay,
} from '../overlay-store';
import type { RegisterProfile } from '../types';

const noProfiles: readonly RegisterProfile[] = [];

export function ProfileChip({ scenarioId, className }: { scenarioId?: string; className?: string }) {
  const copy = useI18n().messages.registerProfiles.chip;
  const overlay = useRegisterOverlay();
  const profiles = useRegisterProfiles().data ?? noProfiles;
  const { profile, source } = appliedRegisterProfile(profiles, scenarioId, overlay);
  const pinnedScenarioId = source === 'pin' ? scenarioId : undefined;

  function choose(profileId: string) {
    if (scenarioId === undefined) setDefaultRegisterProfile(profileId);
    else pinRegisterProfile(scenarioId, profileId);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className={cn('max-w-full min-w-0 data-[state=open]:bg-secondary', className)}
          type="button"
          variant="outline"
          size="xs"
          title={copy.label}
        >
          <KeyRound aria-hidden="true" />
          <span className="truncate">REGISTER · {profile?.name ?? copy.none}</span>
          {pinnedScenarioId !== undefined && (
            <>
              {' '}
              <span className="rounded-sm border px-1 text-[10px] leading-4 font-semibold">{copy.pinned}</span>
            </>
          )}
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto"
        align="start"
        collisionPadding={8}
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {scenarioId === undefined ? copy.defaultHeading : copy.pinHeading}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={profile?.id ?? ''} onValueChange={choose}>
          {profiles.map((item) => (
            <DropdownMenuRadioItem key={item.id} className="cursor-pointer" value={item.id}>
              <span className="min-w-0 break-words">{item.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {pinnedScenarioId !== undefined && (
          <DropdownMenuItem className="cursor-pointer" inset onSelect={() => pinRegisterProfile(pinnedScenarioId, null)}>
            {copy.followDefault}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="cursor-pointer" asChild inset>
          <Link to="/settings/register">{copy.manage}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
