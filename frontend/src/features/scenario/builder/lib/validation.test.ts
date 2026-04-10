import { describe, expect, it } from 'vitest';

import { validateInstanceAssignments, validateRequiredFields } from './validation';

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

  it('requires Number for SIP Instance', () => {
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
          message: 'SIP Instance requires Number',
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
          event: 'INCOMING',
          number: '4605',
          timeout: 0,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'incoming-1',
          message: 'INCOMING event requires a positive timeout value',
        }),
      ])
    );
    expect(errors).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: 'No SIP Instance found for number 4605',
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
          event: 'INCOMING',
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
          event: 'INCOMING',
          matchMode: 'caller_number',
          timeout: 1000,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'incoming-filtered',
          message: 'INCOMING event requires a caller number when caller filter is enabled',
        }),
      ])
    );
  });

  it('requires a SIP response code for Respond', () => {
    const errors = validateRequiredFields([
      {
        id: 'respond-missing',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Respond',
        },
      },
      {
        id: 'respond-invalid',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Respond',
          responseCode: 200,
        },
      },
    ]);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'respond-missing',
          message: 'Respond command requires responseCode',
        }),
        expect.objectContaining({
          nodeId: 'respond-invalid',
          message: 'Respond command requires a provisional (100-199) or non-2xx final (300-699) responseCode',
        }),
      ])
    );
  });

  it('accepts provisional and non-2xx final response codes for Respond', () => {
    const errors = validateRequiredFields([
      {
        id: 'respond-180',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Respond',
          responseCode: 180,
        },
      },
      {
        id: 'respond-486',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          command: 'Respond',
          responseCode: 486,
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
          data: { event: 'INCOMING', number: '100' },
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
          message: 'Command node is assigned to multiple SIP Instances',
        }),
      ])
    );
  });
});
