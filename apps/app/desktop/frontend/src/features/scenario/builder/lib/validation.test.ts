import { describe, expect, it } from 'vitest';

import {
  validateInstanceAssignments,
  validatePbxRequirements,
  validateRequiredFields,
  validateScenario,
} from './validation';
import wanIpScenario from './fixtures/update-wan-ip.flow.json';

it('explains missing numbers in Korean on the affected node without exposing registration credentials', () => {
  const position = { x: 0, y: 0 };
  const issues = validateScenario([
    { id: 'line', type: 'phone', position, data: { register: true, dn: '100', authPassword: 'private' } },
    { id: 'dial', type: 'command', position, data: { command: 'MakeCall' } },
  ], [{ id: 'start', source: 'line', target: 'dial' }], { locale: 'ko' });
  expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'dial', message: expect.stringContaining('번호') }));
  expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'line', message: expect.stringMatching(/PBX.*설정/) }));
  expect(issues.map(issue => issue.message).join(' ')).not.toContain('private');
});

describe('registered WebSocket handset', () => {
  const position = { x: 0, y: 0 };
  const server = {
    dn: '100', register: false, wsPeerDn: '200', pbxTransport: 'WS', wsPath: '/sip',
    localIp: '127.0.0.1', localPort: '8080', useCustomLocalEndpoint: true,
  };
  function issues(phone: Record<string, unknown>, command: Record<string, unknown> = {}) {
    return validateScenario([
      { id: 'phone', type: 'phone', position, data: { ...server, ...phone } },
      { id: 'dial', type: 'command', position, data: { command: 'MakeCall', number: '200', ...command } },
    ], [{ id: 'link', source: 'phone', target: 'dial' }]);
  }

  it('needs no remote PBX, but requires a certificate pair for WSS', () => {
    expect(issues({})).toEqual([]);
    expect(issues({ pbxTransport: 'WSS', tlsCertFile: '/device.pem', tlsKeyFile: '/device.key', wsWebRTC: true })).toEqual([]);
    expect(issues({ pbxTransport: 'WSS' })).toContainEqual(expect.objectContaining({ nodeId: 'phone' }));
  });

  it.each([
    { wsPeerDn: '' }, { wsPeerDn: null }, { wsPeerDn: 200 }, { dn: 'a' }, { localIp: '0.0.0.0' },
    { localPort: '' }, { useCustomLocalEndpoint: false }, { register: true }, { authId: 'admin' },
    { pbxInstanceId: 'office' }, { pbxHost: 'localhost' }, { pbxPort: '80' }, { natSipIp: '127.0.0.1' },
    { tlsCertFile: 'cert.pem' }, { wsWebRTC: 1 }, { srtp: true }, { wsPath: '//example' }, { pbxTransport: 'TCP' },
  ])('rejects incompatible listener configuration %o', (data) => {
    expect(issues(data)).toContainEqual(expect.objectContaining({ nodeId: 'phone' }));
  });

  it('allows plain Ringing but blocks a built-in early-media voice with browser SDP', () => {
    function check(wsWebRTC: boolean, builtinAudio?: string) {
      return validateScenario([
        { id: 'phone', type: 'phone', position, data: { ...server, wsWebRTC } },
        { id: 'in', type: 'event', position, data: { event: 'Incoming', timeout: 30000 } },
        { id: 'ring', type: 'command', position, data: { command: 'Ringing', builtinAudio } },
      ], [
        { id: 'start', source: 'phone', target: 'in' },
        { id: 'next', source: 'in', target: 'ring' },
      ]);
    }
    expect(check(true)).toEqual([]);
    expect(check(false, 'hello-ko')).toEqual([]);
    expect(check(true, 'hello-ko')).toContainEqual(expect.objectContaining({
      nodeId: 'ring', message: expect.stringMatching(/browser SDP/i),
    }));
  });

  it.each([{ number: '201' }, { targetUri: 'sip:a@b' }, { command: 'BlindTransfer' }, { command: 'ReferCall' }])(
    'blocks alternate dial routes %o', (data) => {
      expect(issues({}, data)).toContainEqual(expect.objectContaining({ nodeId: 'dial' }));
    }
  );
});

describe('independent phone pools', () => {
  const position = { x: 0, y: 0 };
  const receiver = { poolRole: 'uas', pbxHost: 'switch.test', startDn: '5000', endDn: '5009' };
  const caller = { ...receiver, poolRole: 'uac', cps: 1, concurrencyCall: 1, maxCall: 5 };
  const inbound = [{ event: 'Incoming' }, { command: 'Answer' }, { event: 'Disconnected', waitForPeerHangup: true }];
  const outbound = [{ command: 'MakeCall', number: '8000' }, { event: 'Connected' }, { command: 'Release' }];
  function issues(data: Record<string, unknown>, steps: Record<string, unknown>[], type = 'phonePool') {
    const nodes = [{ id: 'pool', type, data, position }, ...steps.map((step, i) => ({
      id: String(i), type: step.command ? 'command' : 'event', data: step, position,
    }))];
    return validateScenario(nodes, steps.map((_, i) => ({ id: `link-${i}`, source: nodes[i].id, target: String(i) })));
  }

  it('validates both role templates without a profile, DN range, load or dial target', () => {
    expect(issues({ poolRole: 'uac', template: true, codecs: ['PCMA'] }, [
      { command: 'MakeCall', timeout: 30000 }, { event: 'Connected' }, { command: 'Release' },
    ])).toEqual([]);
    expect(issues({ poolRole: 'uas', template: true }, inbound)).toEqual([]);
  });

  it('keeps non-injected action fields and the single-call chain mandatory in a template', () => {
    const uac = { poolRole: 'uac', template: true };
    const uas = { poolRole: 'uas', template: true };
    expect(issues(uac, inbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool', message: expect.stringMatching(/MakeCall/) }));
    expect(issues(uas, inbound.slice(0, 2))).toContainEqual(expect.objectContaining({ nodeId: '1' }));
    expect(issues(uas, [{ event: 'Incoming' }, { command: 'BlindTransfer' }])).toMatchObject([{ nodeId: '1' }]);
    expect(issues(uac, [{ command: 'MakeCall' }, { command: 'PlayAudio' }])).toMatchObject([{ nodeId: '1' }]);
    expect(issues(uac, [{ command: 'MakeCall' }, { command: 'Cancel' }, { command: 'MakeCall' }]))
      .toContainEqual(expect.objectContaining({ nodeId: '2', message: expect.stringMatching(/one call/) }));
    expect(issues(caller, [{ command: 'MakeCall' }, { command: 'Cancel' }])).toMatchObject([{ nodeId: '0' }]);
    expect(issues({ ...receiver, pbxHost: undefined }, inbound)).toMatchObject([{ nodeId: 'pool' }]);
  });

  it('rejects execution data on a template and a template flag without a valid role', () => {
    const errors = issues({ ...caller, template: true }, outbound);
    expect(errors).toContainEqual(expect.objectContaining({ nodeId: 'pool' }));
    expect(errors).toContainEqual(expect.objectContaining({ nodeId: '0' }));
    expect(issues({ ...caller, poolRole: undefined, template: true }, outbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool' }));
  });

  it('rejects a concrete start beside a template even if both chains are valid', () => {
    const nodes = [
      { id: 'template', type: 'phonePool', data: { poolRole: 'uas', template: true }, position },
      { id: 'receive', type: 'event', data: { event: 'Incoming' }, position },
      { id: 'reject', type: 'command', data: { command: 'Reject', responseCode: 486 }, position },
      { id: 'phone', type: 'phone', data: { dn: '4000', pbxHost: 'switch.test', register: true }, position },
    ];
    expect(validateScenario(nodes, [
      { id: 'in', source: 'template', target: 'receive' },
      { id: 'out', source: 'receive', target: 'reject' },
    ])).toMatchObject([{ nodeId: 'phone', type: 'required-field' }]);
  });

  it('accepts ongoing inbound service without call limits or an incoming deadline', () => {
    expect(issues({ ...receiver, startPaused: true }, inbound)).toEqual([]);
    expect(issues({ ...receiver, cps: 0, concurrencyCall: 0, maxCall: 0 }, [{ event: 'Incoming' }, { command: 'Reject', responseCode: 486 }])).toEqual([]);
  });

  it('accepts a registered outbound pool but not one with missing load controls', () => {
    expect(issues(caller, outbound)).toEqual([]);
    expect(issues({ ...caller, cps: undefined }, outbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool' }));
    expect(issues({ ...caller, startPaused: true }, [outbound[0], { command: 'Cancel' }])).toEqual([]);
  });

  it('allows only matching PBX targets on UAC plans with a retry delay', () => {
    const dispatch = { mode: 'external', target: '8000', cooldownMs: 3500 };
    expect(issues({ ...caller, dispatch }, outbound)).toEqual([]);
    for (const patch of [{ target: '8100' }, { cooldownMs: -1 }, { peerId: 'receiver' }]) {
      expect(issues({ ...caller, dispatch: { ...dispatch, ...patch } }, outbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool' }));
    }
    expect(issues({ ...caller, dispatch, valuesCsv: 'dn\n5000' }, outbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool' }));
  });

  it('does not allow an explicit UAC to bypass its registrar with a direct target URI', () => {
    const direct = { command: 'MakeCall', number: '8000', targetUri: 'sip:8000@other.test' };
    expect(issues(caller, [direct, { command: 'Cancel' }])).toContainEqual(expect.objectContaining({ nodeId: '0' }));
  });

  it.each([
    { register: false }, { poolRole: 'invalid' }, { poolRole: null }, { startPaused: 'true' },
    { poolRole: undefined, startPaused: false }, { dispatch: { mode: 'pilot' } }, { managedReceiver: true },
  ])('rejects incompatible independent pool settings %o', patch => {
    expect(issues({ ...caller, ...patch }, outbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool' }));
  });

  it('does not permit role metadata on a trunk pool, or a load plan or CSV on a receiver', () => {
    expect(issues(caller, outbound, 'trunkPool')).toContainEqual(expect.objectContaining({ nodeId: 'pool' }));
    for (const invalid of [{ loadPlan: { durationSeconds: 10 } }, { valuesCsv: 'dn\n5000' }, { valuesEachRowOnce: true }]) {
      expect(issues({ ...receiver, ...invalid }, inbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool' }));
    }
  });

  it('guards the role-specific first step, single call and receiver terminal action', () => {
    expect(issues(caller, inbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool', message: expect.stringMatching(/MakeCall/) }));
    expect(issues(receiver, outbound)).toContainEqual(expect.objectContaining({ nodeId: 'pool', message: expect.stringMatching(/Incoming/) }));
    expect(issues(caller, outbound.slice(0, 1))).toContainEqual(expect.objectContaining({ nodeId: '0' }));
    expect(issues(receiver, inbound.slice(0, 2))).toContainEqual(expect.objectContaining({ nodeId: '1' }));
    expect(issues(caller, [...outbound, ...outbound])).toContainEqual(expect.objectContaining({ nodeId: '3' }));
    expect(issues({ ...caller, poolRole: undefined }, [...outbound, ...outbound])).toEqual([]);
  });

  it('rejects another call hidden on a failure branch', () => {
    const nodes = [
      { id: 'pool', type: 'phonePool', data: caller, position },
      { id: 'dial', type: 'command', data: outbound[0], position },
      { id: 'cancel', type: 'command', data: { command: 'Cancel' }, position },
      { id: 'retry', type: 'command', data: outbound[0], position },
    ];
    const errors = validateScenario(nodes, [
      { id: 'start', source: 'pool', target: 'dial' },
      { id: 'end', source: 'dial', target: 'cancel' },
      { id: 'retry', source: 'dial', target: 'retry', sourceHandle: 'failure' },
    ]);
    expect(errors).toContainEqual(expect.objectContaining({ nodeId: 'retry' }));
  });
});

describe('Update WAN IP scenario validation', () => {
  it('accepts a configured registered Phone updating to a new IP in the same family', () => {
    expect(validateScenario(wanIpScenario.nodes, wanIpScenario.edges)).toEqual([]);
  });

  it.each([
    { setup: 'the selected PBX advertises a different IP family', activeIp: '2001:db8::10', register: true, expected: /same IP family/i },
    { setup: 'the selected PBX no longer advertises a SIP IP', activeIp: undefined, register: true, expected: /Advertised SIP IP/i },
    { setup: 'the Phone does not register', activeIp: '192.0.2.10', register: false, expected: /registered Phone/i },
  ])('rejects the update when $setup', ({ activeIp, register, expected }) => {
    const [phone, command] = wanIpScenario.nodes;
    const errors = validateScenario([
      { ...phone, type: 'sipInstance', data: { ...phone.data, register, pbxInstanceId: 'pbx' } },
      command,
    ], wanIpScenario.edges, {
      pbxInstances: [{ id: 'pbx', host: 'pbx.example.test', natSipIp: activeIp }],
    });

    expect(errors).toContainEqual(expect.objectContaining({ nodeId: 'update-wan', message: expect.stringMatching(expected) }));
  });
});

describe('SIP headers before a scenario run', () => {
  function issues(sipHeaders: unknown, command = 'Release') {
    return validateRequiredFields([{ id: 'out', type: 'command', position: { x: 0, y: 0 }, data: { command, sipHeaders } }]);
  }

  it.each([
    ' vIa ', 'i', 'F', 'rEcOrD-RoUtE', 'Content-Length', 'CSeq', 'Refer-To', 'Referred-By', 'RACK',
    'Identity', 'X-TeleFlow-Trace', 'X-Secret', 'X-Api.Key', 'X_auth_id', 'ClientToken', 'X-Credential',
    'X:Bad', 'X-Test\n', 'X-헤더', 'X'.repeat(65),
  ])('blocks a reserved or invalid name even when disabled: %j', (name) => {
    expect(issues([{ name, value: '', enabled: false }])).toContainEqual(expect.objectContaining({
      nodeId: 'out', type: 'required-field', message: expect.stringMatching(/SIP header/i),
    }));
  });

  it.each(['\r\nVia: x', 'abc\t', '\x00x', 'x\x7f', '\x85', '\x9f', 'x\u2028', '\u2029',
    '  bearer confidential', 'DIGEST confidential', '<sips:user:confidential@domain.test>',
    'nonce=confidential', 'foo; access_token : confidential', 'inline:confidential', 'API-KEY=confidential',
  ])('blocks unsafe values without including their content in errors: %j', (value) => {
    const errors = issues([{ name: 'X-Test', value, enabled: false }]);
    expect(errors).toContainEqual(expect.objectContaining({ nodeId: 'out' }));
    expect(errors[0].message).not.toContain('confidential');
  });

  it.each(['{{', '}}', '{{  }}', '{{trace}}/{{', '{{ trace }} }}', '{{Token}}', '{{ pin_pwd }}', '{{password}}', '{{foo.API_Key}}'])(
    'rejects malformed or secret pool placeholders only when enabled: %s', (value) => {
      const row = { name: 'X-Trace-ID', value };
      expect(issues([row])).toContainEqual(expect.objectContaining({ nodeId: 'out' }));
      expect(issues([{ ...row, enabled: false }])).toEqual([]);
    }
  );

  it('validates row shape, required content, command support and the limit on all rows', () => {
    const active = { name: 'X-Test', value: 'hello' };
    const draft = { name: '', value: '', enabled: false };
    for (const input of [null, active, [null], [{ ...active, enabled: 'false' }], [{ ...active, value: 2 }],
      [{ ...active, name: ' ' }], [{ ...active, value: '   ' }], [{ ...active, extra: true }], Array(33).fill(draft)]) {
      expect(issues(input)).toContainEqual(expect.objectContaining({ nodeId: 'out' }));
    }
    expect(issues(Array(32).fill(draft))).toEqual([]);
    expect(issues([active], 'Hold')).toContainEqual(expect.objectContaining({ nodeId: 'out' }));
    expect(issues([{ name: 'P-Asserted-Identity', value: '<sip:{{dn}}@domain.test>' },
      { name: "X-!%*_+`'~.08", value: 'ok' }, draft])).toEqual([]);
  });

  it('counts UTF-8 bytes and the framing of every enabled line, not draft rows or surrounding spaces', () => {
    const maximum = { name: 'X'.repeat(64), value: '한'.repeat(341) + 'a' };
    expect(issues([maximum])).toEqual([]);
    expect(issues([{ ...maximum, value: maximum.value + 'b' }])).toContainEqual(expect.objectContaining({ nodeId: 'out' }));
    const kilobyte = { name: ' X-Test ', value: ` ${'한'.repeat(338)} ` };
    const rest = Array(3).fill(kilobyte);
    expect(issues([...rest, kilobyte, { ...maximum, enabled: false }])).toEqual([]);
    expect(issues([...rest, { ...kilobyte, value: kilobyte.value.trim() + 'a' }])).toContainEqual(expect.objectContaining({ nodeId: 'out' }));
  });
});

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

  it('allows Cancel without a PBX target and bounds an explicit deadline to 1–60000 whole milliseconds', () => {
    const cancel = (timeout?: unknown) => ({
      id: 'cancel', type: 'command', position: { x: 0, y: 0 }, data: { command: 'Cancel', timeout },
    });
    expect(validateRequiredFields([cancel(), cancel(1), cancel(60000)])).toEqual([]);
    for (const timeout of [0, -1, 1.5, 60001, '5000']) {
      expect(validateRequiredFields([cancel(timeout)])).toContainEqual(expect.objectContaining({
        nodeId: 'cancel', message: expect.stringMatching(/timeout/i),
      }));
    }
  });

  it('allows a default re-INVITE wait but rejects invalid explicit deadlines', () => {
    const wait = (timeout?: unknown) => ({
      id: 'refresh', type: 'event', position: { x: 0, y: 0 }, data: { event: 'ReInviteReceived', timeout },
    });
    expect(validateRequiredFields([wait(), wait(1250)])).toEqual([]);
    expect(validateRequiredFields([{ ...wait(), data: { event: 'ReInviteReceived', callId: 2 } }])).toContainEqual(
      expect.objectContaining({ nodeId: 'refresh', message: expect.stringMatching(/callId/) }),
    );
    for (const timeout of [null, 0, -1, 1.5, '1000', 1e20]) {
      expect(validateRequiredFields([wait(timeout)])).toContainEqual(expect.objectContaining({
        nodeId: 'refresh', message: expect.stringMatching(/timeout/i),
      }));
    }
  });

  it('keeps hangup, CANCEL and a specific INVITE rejection distinct', () => {
    const event = (data: Record<string, unknown>) => ({ id: 'disconnect', type: 'event', position: { x: 0, y: 0 }, data: { event: 'Disconnected', ...data } });
    expect(validateRequiredFields([event({}), event({ expectedRejectCode: 486 })])).toEqual([]);
    expect(validateRequiredFields([event({ waitForPeerHangup: true, measureRtp: true })])).toEqual([]);
    for (const extra of [{ timeout: 30000 }, { requireCancel: true }, { expectedRejectCode: 486 }, { event: 'Timeout' }]) {
      expect(validateRequiredFields([event({ waitForPeerHangup: true, ...extra })])).toContainEqual(expect.objectContaining({ nodeId: 'disconnect' }));
    }
    for (const expectedRejectCode of [200, 399, '486', 486.5, 700]) {
      expect(validateRequiredFields([event({ expectedRejectCode })])).toContainEqual(expect.objectContaining({ nodeId: 'disconnect' }));
    }
    expect(validateRequiredFields([event({ requireCancel: true, expectedRejectCode: 486 })])).toContainEqual(expect.objectContaining({ nodeId: 'disconnect' }));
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

  it.each([
    { command: 'Ringing', builtinAudio: 'missing' },
    { command: 'PlayAudio', builtinAudio: 42 },
    { command: 'PlayAudio', builtinAudio: 'hello-en', filePath: '/tmp/local.pcm' },
    { command: 'Ringing', builtinAudio: 'count-ko', filePath: '/tmp/ring.wav' },
    { command: 'Answer', builtinAudio: 'hello-ko' },
    { command: 'PlayAudio', filePath: ' ' },
  ])('rejects an unusable audio source: %o', (data) => {
    const errors = validateRequiredFields([{ id: 'audio', type: 'command', position: { x: 0, y: 0 }, data }]);
    expect(errors).toContainEqual(expect.objectContaining({ type: 'required-field', nodeId: 'audio' }));
  });

  it('validates repeat duration only for timed audio and accepts older one-pass scenarios', () => {
    const audio = (playbackMode: string, timeout?: number) => ({
      id: 'play', type: 'command', position: { x: 0, y: 0 }, data: { command: 'PlayAudio', builtinAudio: 'hello-en', playbackMode, timeout },
    });
    expect(validateRequiredFields([audio('input_timeout'), audio('once'), audio('until_bye'), audio('loop'), audio('loop', 86400000)])).toEqual([]);
    for (const node of [audio('forever'), audio('loop', 0), audio('loop', 2.5), audio('loop', 86400001)]) {
      expect(validateRequiredFields([node])).toContainEqual(expect.objectContaining({ nodeId: 'play' }));
    }
  });

  it('accepts PlayAudio with a voice and no path, or a local PCM file alone', () => {
    const position = { x: 0, y: 0 };
    expect(validateRequiredFields([
      { id: 'voice', type: 'command', position, data: { command: 'PlayAudio', builtinAudio: 'hello-en', filePath: '' } },
      { id: 'file', type: 'command', position, data: { command: 'PlayAudio', filePath: '/tmp/audio.pcm' } },
    ])).toEqual([]);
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
  const phone = { id: 'phone', type: 'phone', position: { x: 0, y: 0 }, data: { dn: '1000', register: true, pbxHost: 'pbx.test' } };

  it.each([
    'ws', 'wss://pbx.test/ws', '//other.test/ws', '/sip//ws', '/./sip', '/sip/..', '/sip/../ws',
    '/ws?token=test', '/ws#frag', '/%2e%2e/', '/ws ', '/sip\\ws', '/ws\n', `/${'s'.repeat(1024)}`, 42,
  ])('rejects an invalid WebSocket remote path %j', (wsPath) => {
    const errors = validatePbxRequirements([{ ...phone, data: { ...phone.data, pbxTransport: 'WS', wsPath } }], []);
    expect(errors).toContainEqual(expect.objectContaining({ nodeId: 'phone', message: expect.stringMatching(/path/i) }));
  });

  it('requires registerAuth for AcceptRefer without depending on an inline password', () => {
    const command = { id: 'accept', type: 'command', position: { x: 200, y: 0 }, data: { command: 'AcceptRefer' } };
    const edges = [{ id: 'phone-accept', source: 'phone', target: 'accept' }];
    const unapproved = validatePbxRequirements([
      { ...phone, data: { ...phone.data, registerAuth: false, authPassword: 'legacy-secret' } },
      command,
    ], edges);
    expect(unapproved).toContainEqual(expect.objectContaining({ nodeId: 'accept', message: expect.stringContaining('AcceptRefer') }));

    const approved = validatePbxRequirements([
      { ...phone, data: { ...phone.data, registerAuth: true } },
      command,
    ], edges);
    expect(approved.some(issue => issue.nodeId === 'accept')).toBe(false);
  });

  it('flags a deleted backup on the phone before saving or running the scenario', () => {
    const primary = {
      id: 'main', name: 'Main', host: 'main.test', port: '5060', transport: 'UDP' as const, registerInterval: '300',
      registrationPolicy: 'standby' as const, secondaryId: 'deleted',
    };
    const data = { ...phone.data, pbxInstanceId: 'main', registerAuth: true, authPassword: 'secret' };
    const errors = validatePbxRequirements([{ ...phone, data }], [], { pbxInstances: [primary] });
    expect(errors).toEqual([expect.objectContaining({ nodeId: 'phone', message: expect.stringMatching(/backup PBX/i) })]);
  });

  it.each([
    { registrationPolicy: 'dual' }, { registrationPolicy: 'unknown' }, { secondaryHost: 'backup.test' },
    { registrationPolicy: 'standby', secondaryHost: 'PBX.TEST', secondaryPort: 5060 },
    { registrationPolicy: 'dual', secondaryHost: 'backup.test', secondaryPort: 5060, register: false },
    { registrationPolicy: 'dual', secondaryHost: 'backup.test', secondaryPort: 5060, manualFailback: 'false' },
  ])('rejects malformed standalone registration settings %o', (patch) => {
    const errors = validatePbxRequirements([{ ...phone, data: { ...phone.data, ...patch } }], []);
    expect(errors).toContainEqual(expect.objectContaining({ nodeId: 'phone' }));
  });

  it('checks the selected WSS profile rather than old snapshot credentials and path', () => {
    const data = { ...phone.data, pbxInstanceId: 'pbx', pbxTransport: 'WS', wsPath: '/old?invalid' };
    const pbx = { id: 'pbx', host: 'new.test', transport: 'WSS' as const, wsPath: '/gateway/.sip/_~a-z/', tlsCertFile: '/cert.pem' };
    const errors = validatePbxRequirements([{ ...phone, data }], [], { pbxInstances: [pbx] });
    expect(errors).toEqual([expect.objectContaining({ nodeId: 'phone', message: expect.stringMatching(/key/i) })]);
    expect(validatePbxRequirements([{ ...phone, data }], [], {
      pbxInstances: [{ ...pbx, tlsKeyFile: '/key.pem' }],
    })).toEqual([]);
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
