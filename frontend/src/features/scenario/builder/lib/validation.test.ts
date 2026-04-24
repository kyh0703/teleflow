import { describe, expect, it } from 'vitest';

import {
  validateInstanceAssignments,
  validatePbxRequirements,
  validateRequiredFields,
} from './validation';

describe('validateRequiredFields', () => {
  it('requires number for MakeCall and BlindTransfer', () => {
    const errors = validateRequiredFields([
      {
        id: 'make-call',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'MakeCall',
        },
      },
      {
        id: 'blind-transfer',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'BlindTransfer',
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'make-call',
          message: 'MakeCall command requires number',
        }),
        expect.objectContaining({
          nodeId: 'blind-transfer',
          message: 'BlindTransfer command requires number',
        }),
      ])
    );
  });

  it('requires both primaryCallId and consultCallId for MuteTransfer', () => {
    const errors = validateRequiredFields([
      {
        id: 'mute-transfer',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'MuteTransfer',
          consultCallId: 'consult',
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'mute-transfer',
          message: 'MuteTransfer command requires primaryCallId',
        }),
      ])
    );
  });

  it('accepts MuteTransfer when both call IDs are present', () => {
    const errors = validateRequiredFields([
      {
        id: 'mute-transfer',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'MuteTransfer',
          primaryCallId: 'primary',
          consultCallId: 'consult',
        },
      },
    ]);

    expect(errors).toEqual([]);
  });

  it('requires Number for Start', () => {
    const errors = validateRequiredFields([
      {
        id: 'sip-a',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: {
          label: 'Caller',
          register: false,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'sip-a',
          message: 'Start requires Number',
        }),
      ])
    );
  });

  it('accepts arbitrary incoming numbers but requires a positive timeout', () => {
    const errors = validateRequiredFields([
      {
        id: 'incoming-1',
        type: 'event',
        position: { x: 0, y: 0 },
        data: {
          event: 'Incoming',
          number: '4605',
          timeout: 0,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'incoming-1',
          message: 'Incoming event requires a positive timeout value',
        }),
      ])
    );
    expect(errors).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: 'No Start found for number 4605',
        }),
      ])
    );
  });

  it('accepts any-caller incoming nodes without a number', () => {
    const errors = validateRequiredFields([
      {
        id: 'incoming-any',
        type: 'event',
        position: { x: 0, y: 0 },
        data: {
          event: 'Incoming',
          matchMode: 'any_caller',
          timeout: 1000,
        },
      },
    ]);

    expect(errors).toEqual([]);
  });

  it('requires a caller number only when caller-number mode is selected', () => {
    const errors = validateRequiredFields([
      {
        id: 'incoming-filtered',
        type: 'event',
        position: { x: 0, y: 0 },
        data: {
          event: 'Incoming',
          matchMode: 'caller_number',
          timeout: 1000,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'incoming-filtered',
          message: 'Incoming event requires a caller number when caller filter is enabled',
        }),
      ])
    );
  });

  it('requires a SIP response code for Reject', () => {
    const errors = validateRequiredFields([
      {
        id: 'reject-missing',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Reject',
        },
      },
      {
        id: 'reject-invalid',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Respond',
          responseCode: 180,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'reject-missing',
          message: 'Reject command requires responseCode',
        }),
        expect.objectContaining({
          nodeId: 'reject-invalid',
          message: 'Reject command requires a failure responseCode (400-699)',
        }),
      ])
    );
  });

  it('accepts failure response codes for Reject and legacy Respond', () => {
    const errors = validateRequiredFields([
      {
        id: 'reject-486',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Reject',
          responseCode: 486,
        },
      },
      {
        id: 'respond-603',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Respond',
          responseCode: 603,
        },
      },
    ]);

    expect(errors).toEqual([]);
  });

  it('accepts Ringing with or without an early media file', () => {
    const errors = validateRequiredFields([
      {
        id: 'ringing-empty',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Ringing',
        },
      },
      {
        id: 'ringing-file',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Ringing',
          filePath: '/tmp/ringback.wav',
        },
      },
    ]);

    expect(errors).toEqual([]);
  });
});

describe('validateInstanceAssignments', () => {
  it('accepts nodes assigned through a connected sip instance chain', () => {
    const errors = validateInstanceAssignments(
      [
        {
          id: 'inst-a',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: 'A', dn: '100', register: false },
        },
        {
          id: 'evt-1',
          type: 'event',
          position: { x: 0, y: 0 },
          data: { event: 'Incoming', number: '100' },
        },
        {
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'Answer' },
        },
      ],
      [
        { id: 'inst-a-evt-1', source: 'inst-a', target: 'evt-1' },
        { id: 'evt-1-cmd-1', source: 'evt-1', target: 'cmd-1' },
      ]
    );

    expect(errors).toEqual([]);
  });

  it('rejects nodes that merge multiple sip instance chains', () => {
    const errors = validateInstanceAssignments(
      [
        {
          id: 'inst-a',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: 'A', dn: '100', register: false },
        },
        {
          id: 'inst-b',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: 'B', dn: '200', register: false },
        },
        {
          id: 'cmd-a',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'Answer' },
        },
        {
          id: 'cmd-b',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'Release' },
        },
        {
          id: 'cmd-shared',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'PlayAudio' },
        },
      ],
      [
        { id: 'inst-a-cmd-a', source: 'inst-a', target: 'cmd-a' },
        { id: 'inst-b-cmd-b', source: 'inst-b', target: 'cmd-b' },
        { id: 'cmd-a-shared', source: 'cmd-a', target: 'cmd-shared' },
        { id: 'cmd-b-shared', source: 'cmd-b', target: 'cmd-shared' },
      ]
    );

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'cmd-shared',
          message: 'Command node is assigned to more than one Start',
        }),
      ])
    );
  });
});

describe('validatePbxRequirements', () => {
  it('does not require PBX for an unregistered Start without PBX-routed commands', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: '1000', dn: '1000', register: false },
        },
        {
          id: 'answer',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'Answer' },
        },
      ],
      [{ id: 'start-1-answer', source: 'start-1', target: 'answer' }],
      {
        pbxInstances: [
          {
            id: 'pbx-1',
            host: '127.0.0.1',
          },
          {
            id: 'pbx-2',
            host: '192.0.2.10',
          },
        ],
      }
    );

    expect(errors).toEqual([]);
  });

  it('requires the selected PBX to exist in current settings even when a node has a stale snapshot', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: {
            label: '1000',
            dn: '1000',
            register: true,
            pbxInstanceId: 'pbx-1',
            serverId: 'pbx-1',
            pbxHost: '127.0.0.1',
            pbxPort: '5060',
            pbxTransport: 'UDP',
          },
        },
      ],
      [],
      {
        pbxInstances: [],
      }
    );

    expect(errors).toEqual([
      expect.objectContaining({
        nodeId: 'start-1',
        message: 'Start 1000 requires PBX setting',
      }),
    ]);
  });

  it('does not accept an id-less PBX snapshot without a backend default', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: {
            label: '1000',
            dn: '1000',
            register: true,
            pbxHost: '127.0.0.1',
            pbxPort: '5060',
            pbxTransport: 'UDP',
          },
        },
      ],
      [],
      {
        pbxInstances: [],
      }
    );

    expect(errors).toEqual([
      expect.objectContaining({
        nodeId: 'start-1',
        message: 'Start 1000 requires PBX setting',
      }),
    ]);
  });

  it('defers PBX-specific validation while backend settings are loading', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: '1000', dn: '1000', register: true },
        },
      ],
      [],
      {
        pbxInstances: [],
        pbxSettingsLoaded: false,
      }
    );

    expect(errors).toEqual([]);
  });

  it('accepts a register-enabled Start node when one configured PBX can be used as the default', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: '1000', dn: '1000', register: true },
        },
      ],
      [],
      {
        pbxInstances: [
          {
            id: 'pbx-1',
            host: '127.0.0.1',
          },
        ],
      }
    );

    expect(errors).toEqual([]);
  });

  it('requires explicit PBX selection when multiple configured PBX endpoints exist', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: '1000', dn: '1000', register: true },
        },
      ],
      [],
      {
        pbxInstances: [
          {
            id: 'pbx-1',
            host: '127.0.0.1',
          },
          {
            id: 'pbx-2',
            host: '192.0.2.10',
          },
        ],
      }
    );

    expect(errors).toEqual([
      expect.objectContaining({
        nodeId: 'start-1',
        message: 'Start 1000 requires PBX setting',
      }),
    ]);
  });

  it('identifies each Start node that still needs PBX when multiple starts are invalid', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: '1000', dn: '1000', register: true },
        },
        {
          id: 'start-2',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: '2000', dn: '2000', register: true },
        },
      ],
      [],
      {
        pbxInstances: [
          {
            id: 'pbx-1',
            host: '127.0.0.1',
          },
          {
            id: 'pbx-2',
            host: '192.0.2.10',
          },
        ],
      }
    );

    expect(errors).toEqual([
      expect.objectContaining({
        nodeId: 'start-1',
        message: 'Start 1000 requires PBX setting',
      }),
      expect.objectContaining({
        nodeId: 'start-2',
        message: 'Start 2000 requires PBX setting',
      }),
    ]);
  });

  it('accepts an explicitly selected PBX even when multiple PBX endpoints exist', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: {
            label: '1000',
            dn: '1000',
            register: true,
            pbxInstanceId: 'pbx-2',
          },
        },
      ],
      [],
      {
        pbxInstances: [
          {
            id: 'pbx-1',
            host: '127.0.0.1',
          },
          {
            id: 'pbx-2',
            host: '192.0.2.10',
          },
        ],
      }
    );

    expect(errors).toEqual([]);
  });

  it('requires a PBX setting for PBX-routed outbound commands', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'start-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: '1000', dn: '1000', register: false },
        },
        {
          id: 'make-call',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'MakeCall', number: '1001' },
        },
      ],
      [{ id: 'start-1-make-call', source: 'start-1', target: 'make-call' }],
      {
        pbxInstances: [],
      }
    );

    expect(errors).toEqual([
      expect.objectContaining({
        nodeId: 'start-1',
        message: 'Start 1000 requires PBX setting',
      }),
    ]);
  });
});
