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
          message: 'Phone requires Number',
        }),
      ])
    );
  });

  it('requires valid range and performance controls for Phone Pool', () => {
    const errors = validateRequiredFields([
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: {
          startDn: '200019',
          endDn: '200010',
          cps: 0,
          maxCall: 0,
          concurrencyCall: 0,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool end DN must be greater than or equal to start DN',
        }),
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool requires CPS greater than 0',
        }),
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool requires MAX_CALL greater than 0',
        }),
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool requires CONCURRENCY_CALL greater than 0',
        }),
      ])
    );
  });

  it('rejects malformed Phone Pool DN range input', () => {
    const errors = validateRequiredFields([
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: {
          startDn: '200010abc',
          endDn: '200019',
          cps: 1,
          maxCall: 10,
          concurrencyCall: 2,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool DN range must be numeric',
        }),
      ])
    );
  });

  it('accepts a valid Phone Pool range and local endpoint override', () => {
    const errors = validateRequiredFields([
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: {
          startDn: '200010',
          endDn: '200019',
          cps: 1,
          maxCall: 10,
          concurrencyCall: 2,
          useCustomLocalEndpoint: true,
          localIp: '100.100.108.141',
          localPort: '8120',
        },
      },
    ]);

    expect(errors).toEqual([]);
  });

  it('accepts Trunk and Trunk Pool without caller identity fields', () => {
    const errors = validateRequiredFields([
      {
        id: 'trunk-a',
        type: 'trunk',
        position: { x: 0, y: 0 },
        data: {
          label: 'Inbound Trunk',
          register: false,
        },
      },
      {
        id: 'trunk-pool-a',
        type: 'trunkPool',
        position: { x: 0, y: 0 },
        data: {
          label: 'Trunk Pool',
          cps: 2,
          maxCall: 10,
          concurrencyCall: 3,
          register: false,
        },
      },
    ]);

    expect(errors).toEqual([]);
  });

  it('does not require a local port when port assignment is automatic', () => {
    const errors = validateRequiredFields([
      {
        id: 'sip-a',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: {
          label: 'Caller',
          dn: '200010',
          register: false,
          useCustomLocalEndpoint: false,
          localPort: '',
        },
      },
    ]);

    expect(errors).toEqual([]);
  });

  it('rejects a Phone Pool range that overlaps another Start DN', () => {
    const errors = validateRequiredFields([
      {
        id: 'sip-a',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: {
          label: 'Caller',
          dn: '200012',
          register: false,
        },
      },
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: {
          startDn: '200010',
          endDn: '200019',
          cps: 1,
          maxCall: 10,
          concurrencyCall: 2,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'DN 200012 must be unique',
        }),
      ])
    );
  });

  it('rejects an oversized Phone Pool range before expanding DNs', () => {
    const errors = validateRequiredFields([
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: {
          startDn: '1',
          endDn: '10001',
          cps: 1,
          maxCall: 10,
          concurrencyCall: 2,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool range is too large',
        }),
      ])
    );
  });

  it('rejects oversized Phone Pool performance controls', () => {
    const errors = validateRequiredFields([
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: {
          startDn: '200010',
          endDn: '200019',
          cps: 1,
          maxCall: 100001,
          concurrencyCall: 1001,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool MAX_CALL is too large',
        }),
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool CONCURRENCY_CALL is too large',
        }),
      ])
    );
  });

  it('rejects non-integer Phone Pool controls and malformed local ports', () => {
    const errors = validateRequiredFields([
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: {
          startDn: '200010',
          endDn: '200019',
          cps: '1.5',
          maxCall: '10abc',
          concurrencyCall: '2.2',
          useCustomLocalEndpoint: true,
          localIp: '100.100.108.141',
          localPort: '8120abc',
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool requires CPS greater than 0',
        }),
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool requires MAX_CALL greater than 0',
        }),
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Phone Pool requires CONCURRENCY_CALL greater than 0',
        }),
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'Local port must be between 1 and 65535',
        }),
      ])
    );
  });

  it('preserves unequal-width Phone Pool start DN for overlap checks', () => {
    const errors = validateRequiredFields([
      {
        id: 'sip-a',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: {
          label: 'Caller',
          dn: '9',
          register: false,
        },
      },
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: {
          startDn: '9',
          endDn: '10',
          cps: 1,
          maxCall: 10,
          concurrencyCall: 2,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'pool-a',
          message: 'DN 9 must be unique',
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
          message: 'No Phone or Trunk found for number 4605',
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
          message: 'Command node is assigned to more than one Phone or Trunk',
        }),
      ])
    );
  });
});

describe('validatePbxRequirements', () => {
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
        message: 'Phone 1000 requires PBX setting',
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
        message: 'Phone 1000 requires PBX setting',
      }),
      expect.objectContaining({
        nodeId: 'start-2',
        message: 'Phone 2000 requires PBX setting',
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
        message: 'Phone 1000 requires PBX setting',
      }),
    ]);
  });

  it('requires a PBX setting for Trunk number-first outbound commands', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'trunk-1',
          type: 'trunk',
          position: { x: 0, y: 0 },
          data: { label: 'Inbound Trunk', register: false },
        },
        {
          id: 'make-call',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'MakeCall', number: '1001' },
        },
      ],
      [{ id: 'trunk-1-make-call', source: 'trunk-1', target: 'make-call' }],
      {
        pbxInstances: [],
      }
    );

    expect(errors).toEqual([
      expect.objectContaining({
        nodeId: 'trunk-1',
        message: 'Trunk requires PBX setting',
      }),
    ]);
  });

  it('requires a PBX setting for register-enabled Phone Pool', () => {
    const errors = validatePbxRequirements(
      [
        {
          id: 'pool-1',
          type: 'startPool',
          position: { x: 0, y: 0 },
          data: {
            label: 'Pool',
            startDn: '200010',
            endDn: '200019',
            register: true,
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
        nodeId: 'pool-1',
        message: 'Phone Pool 200010-200019 requires PBX setting',
      }),
    ]);
  });
});
