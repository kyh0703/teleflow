import {
  ArrowRightLeft, Bell, BellRing, Clock, Ear, Gauge, Globe, Hash, Network, Pause, Phone,
  PhoneCall, PhoneIncoming, PhoneMissed, PhoneOff, Play, Smartphone, Volume2,
} from 'lucide-react';
import { formatEventLabel } from './event-label';
import {
  COMMAND_TYPES, EVENT_TYPES, NODE_CATEGORIES, PHONE_NODE_TITLE, PHONE_POOL_TITLE,
  TRUNK_NODE_TITLE, TRUNK_POOL_TITLE, UPDATE_WAN_IP_TITLE,
} from '../types/scenario';

const commandIcons = {
  MakeCall: Phone,
  Answer: PhoneIncoming,
  Ringing: BellRing,
  Reject: BellRing,
  Release: PhoneOff,
  Cancel: PhoneMissed,
  PlayAudio: Volume2,
  SendDTMF: Hash,
  Hold: Pause,
  Retrieve: Play,
  BlindTransfer: ArrowRightLeft,
  MuteTransfer: ArrowRightLeft,
  ReferCall: ArrowRightLeft,
  AcceptRefer: PhoneIncoming,
  UpdateWANIP: Globe,
};

const commandLabels: Partial<Record<(typeof COMMAND_TYPES)[number], string>> = {
  ReferCall: 'REFER remote dial',
  AcceptRefer: 'Accept REFER and dial',
  UpdateWANIP: UPDATE_WAN_IP_TITLE,
};

const eventIcons = {
  Incoming: Bell,
  Disconnected: PhoneMissed,
  Alerted: BellRing,
  Connected: PhoneCall,
  Timeout: Clock,
  Held: Pause,
  Retrieved: Play,
  Transferred: ArrowRightLeft,
  DtmfReceived: Ear,
  ReInviteReceived: PhoneIncoming,
};

export const componentCatalog = [
  {
    key: 'instances',
    tone: 'sipInstance',
    items: [
      { type: NODE_CATEGORIES.PHONE, label: PHONE_NODE_TITLE, icon: Smartphone },
      { type: NODE_CATEGORIES.TRUNK, label: TRUNK_NODE_TITLE, icon: Network },
      { type: NODE_CATEGORIES.PHONE_POOL, label: PHONE_POOL_TITLE, icon: Gauge },
      { type: NODE_CATEGORIES.TRUNK_POOL, label: TRUNK_POOL_TITLE, icon: Gauge },
    ],
  },
  {
    key: 'commands',
    tone: 'command',
    items: COMMAND_TYPES.map((command) => ({
      type: `command-${command}`,
      label: commandLabels[command] ?? command,
      icon: commandIcons[command],
    })),
  },
  {
    key: 'events',
    tone: 'event',
    items: EVENT_TYPES.map((event) => ({
      type: `event-${event}`,
      label: formatEventLabel(event),
      icon: eventIcons[event],
    })),
  },
] as const;
