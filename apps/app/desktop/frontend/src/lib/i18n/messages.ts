import { workspace } from '@/features/dashboard/workspace-messages';
import { pcapImport } from '@/features/pcap/pcap-import-messages';
import { monitor } from '@/features/monitor/monitor-messages';
import { consoleInspector } from '@/features/execution/components/console-inspector-messages';
import { failureDiagnosis } from '@/features/execution/components/failure-diagnosis-messages';
import { audioSource } from '@/features/scenario/builder/lib/audio-source-messages';
import { nextNodeMessages } from '@/features/scenario/builder/lib/next-node-messages';
import { pendingCall } from '@/features/scenario/builder/lib/pending-call-messages';
import { poolRoleMessages } from '@/features/scenario/builder/lib/pool-role-messages';
import { sipHeaders } from '@/features/scenario/builder/lib/sip-header-messages';
import { pbxConnectionEn, pbxConnectionKo } from '@/features/settings/pbx-connection-messages';
import type { AppLocale } from './types';

export type PbxSettingsModalCopy = {
  title: string;
  nameLabel: string;
  addressLabel: string;
  portLabel: string;
  transportLabel: string;
  registerIntervalLabel: string;
  cancelLabel: string;
  confirmLabel: string;
  addressPlaceholder: string;
  addressValidationMessage: string;
  endpointPlaceholder: string;
  endpointHint: string;
  security: Record<
    'title' | 'fileHint' | 'chooseFileLabel' | 'filePickerError' |
    'certFileLabel' | 'keyFileLabel' | 'caFileLabel' | 'caFileHint' |
    'serverNameLabel' | 'serverNameHint' | 'filePathRequired' | 'filePathInvalid' |
    'srtpLabel' | 'srtpHint' | 'srtpRequiresTls',
    string
  >;
  nat: Record<
    'title' | 'bindIpLabel' | 'bindIpHint' | 'sipIpLabel' | 'sipIpHint' | 'sipPortLabel' | 'sipPortHint' |
    'mediaIpLabel' | 'mediaIpHint' | 'symmetricRtpLabel' | 'symmetricRtpHint' |
    'ipInvalid' | 'portInvalid' | 'portRequiresSipIp',
    string
  >;
};

type ScenarioCreateKind =
  | 'empty' | 'local-dtmf' | 'local-transfer' | 'local-hold-resume' | 'local-prack' | 'local-session-timer'
  | 'ws-incoming' | 'ws-outgoing' | 'pbx-outgoing' | 'pbx-incoming' | 'ivr-handoff' | 'busy-failover' | 'no-answer-failover' | 'trunk-load';

export type ScenarioCreateModalCopy = {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  kinds: Record<ScenarioCreateKind, string>;
  help: Record<ScenarioCreateKind, string>;
  fields: Record<
    'kind' | 'name' | 'pbxHost' | 'pbxPort' | 'transport' | 'ivrTargetNumber' | 'targetNumber' |
    'callerNumber' | 'extension' | 'digit' | 'dtmfMode' | 'authId' | 'authPassword' |
    'primaryExtension' | 'backupExtension' | 'primaryAuthId' | 'primaryAuthPassword' |
    'backupAuthId' | 'backupAuthPassword' | 'ringSeconds' |
    'cps' | 'concurrency' | 'totalCalls' | 'audioPath' | 'sessionExpires' | 'sessionMinSE' | 'skipSessionRefresh',
    string
  >;
  dtmfModes: Record<'rtp' | 'inband' | 'sip-info', string>;
};

export const translations = {
  en: {
    workspace: workspace.en,
    pcapImport: pcapImport.en,
    monitor: monitor.en,
    consoleInspector: consoleInspector.en,
    pbxConnection: pbxConnectionEn,
    audioSource: audioSource.en,
    poolRole: poolRoleMessages.en,
    nextNode: nextNodeMessages.en,
    pendingCall: pendingCall.en,
    sipHeaders: sipHeaders.en,
    failureDiagnosis: failureDiagnosis.en,
    firstCall: {
      title: 'Your first SIP call',
      guide: 'First call guide',
      intro: 'Two local endpoints test SIP and audio in both directions. No PBX or microphone required.',
      ready: 'Local example ready',
      signal: 'SIP call setup',
      audio: 'Two-way audio',
      audioHint: 'Each endpoint must receive an audible test tone.',
      audioCounts: 'Non-silent packets received: caller {caller} · receiver {receiver}',
      run: 'Run local test',
      running: 'Testing the call between two local endpoints…',
      busy: 'Wait for the current scenario to finish.',
      passed: 'Call and two-way audio verified',
      failed: 'The local call did not pass',
      signalFailed: 'Check that the caller dials 200 and the receiver answers. Open the result to inspect the SIP exchange.',
      audioFailed: 'Check audio playback and inbound RTP measurement on both endpoints. Open the result for details.',
      couldNotRun: 'Could not start the test. Check that the example still uses local loopback peers and its test audio file is available.',
      stopped: 'Local test stopped',
      retry: 'Try again',
      stopFailed: 'Could not stop the local test. Try stopping it again.',
      notSaved: 'This result was not saved. Check available disk space and retry.',
      open: 'View result #{id}',
      next: 'Check your PBX',
      exportError: 'Could not save the report. Choose another folder and try again.',
    },
    settingsModal: {
      title: 'Settings',
      description: 'Change app appearance, language, logs, license and updates.',
    },
    settingsGeneral: {
      themeTitle: 'Default theme',
      themeDescription: 'Changes apply immediately and are saved on this device.',
      themeLabel: 'Default theme',
      languageTitle: 'Language',
      languageDescription: 'Choose the default language used across the app.',
      languageLabel: 'Language',
      pendingTitle: 'Loading general settings...',
      pendingDescription: 'Preparing the general settings screen.',
      themeOptions: {
        system: 'System',
        dark: 'Dark',
        light: 'Light',
      },
      languageOptions: {
        en: 'English',
        ko: 'Korean',
      },
      updates: {
        title: 'Application updates',
        description: 'TeleFlow checks GitHub releases for new versions.',
        check: 'Check for updates',
        checking: 'Checking…',
        appVersion: 'Version',
        autoUpdate: 'Update automatically',
        autoUpdateHint: 'Check for updates in the background and download them when available.',
        statusIdle: 'Not checked yet.',
        statusChecking: 'Checking for updates…',
        statusCurrent: 'TeleFlow is up to date.',
        statusAvailable: 'Version {version} is available.',
        statusDownloading: 'Downloading and preparing the update…',
        statusReady: 'The update is ready. Restart TeleFlow to finish.',
        statusError: 'Update check failed.',
        download: 'Download update',
        restart: 'Restart and update',
        close: 'Close',
        releaseNotes: 'Release notes',
      },
    },
    settingsSip: {
      sectionTitle: 'PBX Settings',
      addButton: 'Add',
      pendingTitle: 'Loading PBX settings...',
      pendingDescription: 'Loading saved PBX profiles.',
      addressPlaceholder: 'pbx.example.com',
      addressValidationMessage: 'Enter a valid IPv4 address or DNS name.',
      endpointPlaceholder: 'pbx.example.com:5060',
      endpointHint: 'Enter the PBX address as host:port. Leave the port off to use the default for the protocol.',
      security: {
        title: 'TLS settings',
        fileHint: 'Choose local PEM files or enter their paths. Only the paths are saved.',
        chooseFileLabel: 'Browse',
        filePickerError: 'Could not open the file picker. Enter the path manually.',
        certFileLabel: 'Listener certificate path (required)',
        keyFileLabel: 'Listener private key path (required)',
        caFileLabel: 'Trusted CA path (optional)',
        caFileHint: 'Leave blank to use the system trust store.',
        serverNameLabel: 'PBX certificate name (optional)',
        serverNameHint: 'Leave blank to verify the PBX address.',
        filePathRequired: 'Enter a PEM file path.',
        filePathInvalid: 'Enter a file path, not PEM contents.',
        srtpLabel: 'Require SRTP (SDES)',
        srtpHint: 'Calls must negotiate encrypted media when enabled.',
        srtpRequiresTls: 'SRTP requires TLS or WSS.',
      },
      nat: {
        title: 'NAT settings (optional)',
        bindIpLabel: 'Local bind IP',
        bindIpHint: 'Default SIP and RTP bind address. Leave blank for automatic selection. A start node’s local IP takes precedence.',
        sipIpLabel: 'Advertised SIP IP',
        sipIpHint: 'Overrides Contact and Via, not the PBX destination. Leave blank to advertise the local SIP IP.',
        sipPortLabel: 'Advertised SIP port',
        sipPortHint: 'Leave blank to advertise the local SIP port. Set that port on the start node.',
        mediaIpLabel: 'Advertised media IP',
        mediaIpHint: 'Overrides the SDP address, not the RTP port. Leave blank to advertise the local media IP.',
        symmetricRtpLabel: 'Symmetric RTP',
        symmetricRtpHint: 'Off by default. Learns a verified RTP port only on the SDP peer’s IP. Does not change RTCP.',
        ipInvalid: 'Enter a unicast IPv4 or IPv6 address. Do not use a hostname, wildcard, link-local address, or zone ID.',
        portInvalid: 'Enter a whole number from 1 to 65535.',
        portRequiresSipIp: 'Enter an advertised SIP IP or clear this port.',
      },
      addSuccess: 'Added a new SIP instance.',
      addModal: {
        title: 'Add PBX setting',
        nameLabel: 'Name',
        addressLabel: 'Address',
        portLabel: 'Port',
        transportLabel: 'Transport',
        registerIntervalLabel: 'Expires',
        cancelLabel: 'Cancel',
        confirmLabel: 'Save',
      },
      editModal: {
        title: 'Edit PBX setting',
      },
      removeConfirm: 'Delete "{name}" instance?',
      unnamedInstance: 'Unnamed SIP',
      removeSuccess: 'Deleted the SIP instance.',
      emptyState: 'There are no SIP instances yet. Start with the "Add" button in the top right.',
      deleteLabel: 'Delete SIP instance',
      deleteTitle: 'Delete',
    },
    flowHome: {
      workspace: 'SIP workspace',
      scenarios: 'Scenarios',
      dashboardTitle: 'Test results',
      latest: 'View {name} · {verdict} #{id} · {date}',
      failures: '{count} failed',
      summaryLabel: 'Recent run verdicts',
      passed: 'Passed runs',
      failed: 'Failed runs',
      stopped: 'Stopped runs',
      recentTests: 'Recent SIP tests',
      recentScope: 'Latest 12 saved tests across your scenarios',
      scenario: 'Scenario',
      verdict: 'Verdict',
      mos: 'Est. MOS',
      pbxSettings: 'PBX settings',
      refresh: 'Refresh recent tests',
      showAll: 'Show all results',
      loadError: 'Could not load recent tests.',
      emptyTitle: 'No saved tests yet.',
      emptyHint: 'Create or open a scenario and run a SIP test to start collecting results.',
      emptyFilter: 'No recent tests match this verdict.',
    },
    scenarioTree: {
      createLabel: 'New Scenario',
      updatedAt: 'Updated {date}',
      search: 'Search scenarios',
      noMatches: 'No matching scenarios.',
      examples: {
        'builtin-check-call-audio': 'Answer a local call and verify audible RTP in both directions.',
        'builtin-check-dtmf-rtp': 'Exchange 1 and # as RTP telephone events.',
        'builtin-check-dtmf-inband': 'Send keypad tones inside the audio and check the reply.',
        'builtin-check-dtmf-info': 'Exchange digits in SIP INFO and check the 200 OK.',
        'builtin-check-prack': 'Confirm reliable 180 Ringing with PRACK on both legs.',
        'builtin-check-hold-resume': 'Place a call on hold, resume and check audio recovery within 1.5 s.',
        'builtin-check-transfer': 'Transfer the call to 300 and verify media on the new leg.',
        'builtin-check-direct-call': '100 → 200 · Answer immediately, then the caller hangs up.',
        'builtin-check-ringing': '100 → 200 · Ring for 500 ms, answer, then the receiver hangs up.',
      },
      filter: 'Filter scenarios',
      scopes: { all: 'All', favorites: 'Favorites', mine: 'My scenarios', examples: 'Examples' },
      favorite: 'Favorite: {name}',
      emptyFavorites: 'Star a scenario to add it to Favorites.',
      resetFilters: 'Clear filters',
      suite: {
        title: 'Test suite',
        description: 'Run or export enabled scenarios in the order you add them.',
        settings: 'Settings',
        runLog: 'Run log',
        emptyLog: 'Run the suite to see progress and results here.',
        statusColumn: 'Status',
        logsColumn: 'Logs',
        starterChecks: 'Starter checks',
        useStarterChecks: 'Use starter checks',
        starterHint: 'Starter checks use local peers only. Use a regular suite to test an external PBX.',
        savedScenarios: 'Saved scenarios',
        runOrder: 'Run order',
        addHint: 'Choose scenarios to add to the suite.',
        membershipHint: 'Unchecking removes a scenario. To skip it and keep its rules, turn off its switch.',
        ruleHelp: 'SIP rule examples',
        localOnly: 'Local only',
        enableScenario: 'Enable {name}',
        enableAll: 'Enable all',
        disableAll: 'Disable all',
        autoExpectations: 'Auto: INVITE=200 or, for cancellation, CANCEL=200 and INVITE=487',
        enabledCount: '{enabled} of {total} enabled',
        noneEnabled: 'Enable at least one scenario to run or export this suite.',
        results: 'Suite results',
        remove: 'Remove {name}',
        run: 'Run suite',
        stop: 'Stop suite',
        close: 'Close',
        engineBusy: 'Wait for the current scenario to finish before running or exporting the suite.',
        missingChecks: 'Each enabled scenario needs an expected response or a metric threshold.',
        saveFailed: 'The current scenario could not be saved.',
        stalePbx: '{name}: the saved PBX connection, security, or NAT settings no longer match the linked profile. Open the scenario, check its SIP profile, and save it before trying again.',
        exportCI: 'Export CI suite',
        exporting: 'Exporting CI suite…',
        exportFailed: 'Could not export the CI suite: {error}',
        exportSaved: 'Saved suite.json and the scenario bundles to {path}',
        exportCommand: 'Run from this folder:',
        exportOutput: 'The CLI creates results/ with suite-result.xml (JUnit), suite-result.json and a sip-result.html report for each case.',
        runFailed: 'Could not run the suite: {error}',
        stopFailed: 'Could not stop the suite: {error}',
        savedSuites: 'Saved suites',
        newSuite: 'New suite',
        suiteName: 'Suite name',
        saveSuite: 'Save suite',
        updateSuite: 'Update suite',
        suiteSaved: 'Suite saved on this device.',
        duplicateSuiteName: 'A suite with this name already exists.',
        loadSuitesFailed: 'Could not load saved suites from this device.',
        storeSuiteFailed: 'Could not save the suite on this device.',
        unavailableScenario: 'Scenario unavailable',
        removeUnavailable: 'Disable or remove unavailable scenarios to continue.',
        runAgain: 'Run again',
        compareRuns: 'Compare runs',
        suiteComparison: 'Suite comparison',
        backFromComparison: 'Back',
        scenarioColumn: 'Scenario',
        noSuiteRuns: 'No runs recorded for this suite yet.',
        needAnotherRun: 'Run this suite again to compare two results.',
        chooseSuiteBaseline: 'Choose a baseline run',
        suiteReportFailed: 'Could not save the suite comparison report.',
        suiteConditionsChanged: 'Run order or test conditions changed.',
        notInRun: 'Not part of this run',
        loadComparisonsFailed: 'Could not load the history for this suite.',
        storeComparisonFailed: 'The suite finished, but its comparison history could not be saved on this device.',
        phase: {
          saving: 'Saving current changes…',
          running: 'Running suite…',
          stopping: 'Stopping suite…',
          complete: 'Suite complete',
          stopped: 'Suite stopped',
        },
        states: {
          queued: 'Queued',
          running: 'Running',
          passed: 'PASS',
          failed: 'FAIL',
          stopped: 'Stopped',
          error: 'Error',
          'not-run': 'Not run',
        },
      },
      sortLabel: 'Sort scenarios',
      sortTitle: 'Sort scenarios ({mode})',
      loading: 'Loading...',
      emptyState: 'No scenarios yet',
      currentScenario: 'Current scenario',
      saveStatus: 'Save status: {status}',
      saveStatuses: {
        modified: 'unsaved changes',
        saving: 'saving',
        saved: 'saved',
      },
      sortOptions: {
        nameAsc: 'Name (A-Z)',
        nameDesc: 'Name (Z-A)',
        updatedDesc: 'Updated (Newest)',
        updatedAsc: 'Updated (Oldest)',
        createdDesc: 'Created (Newest)',
        createdAsc: 'Created (Oldest)',
      },
      createModal: {
        title: 'Create Scenario',
        description: 'Choose a starting point for your scenario.',
        confirmLabel: 'Create',
        cancelLabel: 'Cancel',
        kinds: {
          empty: 'Empty scenario',
          'local-dtmf': 'Local DTMF',
          'local-transfer': 'Local call transfer',
          'local-hold-resume': 'Local hold and resume',
          'local-prack': 'Local PRACK',
          'local-session-timer': 'Local session timer',
          'ws-incoming': 'Answer registered handset',
          'ws-outgoing': 'Call registered handset',
          'pbx-outgoing': 'Call through a saved PBX',
          'pbx-incoming': 'Receive through a saved PBX',
          'ivr-handoff': 'IVR handoff',
          'busy-failover': 'Busy failover',
          'no-answer-failover': 'No-answer failover',
          'trunk-load': 'Trunk load',
        },
        help: {
          empty: 'Start with an empty canvas.',
          'local-dtmf': 'Check DTMF between local endpoints. No PBX needed.',
          'local-transfer': 'Uses three local endpoints without a PBX. Provide at least one second of non-silent MP3, WAV or PCM audio. In SIP Test, use TRANSFER transferor VIA peer TO target NUMBER 300.',
          'local-hold-resume': 'Uses two local endpoints without a PBX. Provide at least one second of non-silent MP3, WAV or PCM audio. In SIP Test, enter LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO <= 1500ms.',
          'local-prack': 'Checks reliable 180 Ringing on local endpoints without a PBX. In SIP Test, enter PRACK RX INVITE=180 ON caller and PRACK TX INVITE=180 ON receiver on separate lines.',
          'local-session-timer': 'Uses real SIP timers of at least 90 seconds. Enter SESSION TX INVITE ON caller in SIP Test. Raise the receiver minimum above the caller proposal and add RETRY422 to check renegotiation. If you skip refreshes, use SESSION RX INVITE ON receiver EXPIRES.',
          'ws-incoming': 'After registration, dial your number from the handset. TeleFlow answers the call and hangs up after one second.',
          'ws-outgoing': 'TeleFlow calls the handset as soon as it registers and hangs up one second after you answer.',
          'pbx-outgoing': 'Registers the extension on a saved PBX profile and calls the destination when you run the scenario.',
          'pbx-incoming': 'Registers the extension on a saved PBX profile and answers a call to it when you run the scenario.',
          'ivr-handoff': 'Use a dedicated test extension and route on a lab PBX. After sending the digit, the test checks that a real inbound call reaches the extension.',
          'busy-failover': 'Configure your lab PBX to route the target number to the primary extension and redirect busy calls to the backup extension. The primary returns SIP 486 Busy Here; the test requires the redirected call to reach the backup.',
          'no-answer-failover': 'Configure your lab PBX to route the target number to the primary extension and redirect unanswered calls to the backup extension. The primary sends SIP 180 Ringing without answering. The backup must receive the redirected call after at least the minimum ring time.',
          'trunk-load': 'Running this test places real calls. Use an isolated lab PBX and a test destination only.',
        },
        fields: {
          kind: 'Scenario type',
          name: 'Scenario name',
          pbxHost: 'PBX host',
          pbxPort: 'PBX port',
          transport: 'Transport',
          ivrTargetNumber: 'IVR target number',
          targetNumber: 'Target number',
          callerNumber: 'Caller number',
          audioPath: 'Test audio file path (MP3, WAV or PCM)',
          sessionExpires: 'Caller session interval (seconds)',
          sessionMinSE: 'Receiver minimum interval (seconds)',
          skipSessionRefresh: 'Skip periodic refresh to test expiration',
          extension: 'Extension',
          digit: 'DTMF digit',
          dtmfMode: 'DTMF mode',
          authId: 'Auth ID (optional)',
          authPassword: 'Auth password (optional)',
          primaryExtension: 'Primary extension',
          backupExtension: 'Backup extension',
          primaryAuthId: 'Primary auth ID (optional)',
          primaryAuthPassword: 'Primary auth password (optional)',
          backupAuthId: 'Backup auth ID (optional)',
          backupAuthPassword: 'Backup auth password (optional)',
          ringSeconds: 'Minimum ring time (seconds)',
          cps: 'Calls per second (CPS)',
          concurrency: 'Concurrency',
          totalCalls: 'Total calls',
        },
        dtmfModes: {
          rtp: 'RTP telephone-event',
          inband: 'In-band audio (G.711)',
          'sip-info': 'SIP INFO',
        },
      },
      renameModal: {
        title: 'Rename Scenario',
        description: 'Update the scenario name.',
        confirmLabel: 'Rename',
      },
      deleteConfirm: 'Delete "{name}" and its test history?\nThis action cannot be undone.',
      actions: {
        run: 'Run scenario',
        stop: 'Stop scenario',
        rename: 'Rename',
        delete: 'Delete',
      },
      errors: {
        createFailed: 'Failed to create scenario: {error}',
        loadFailed: 'Failed to load scenario: {error}',
        renameFailed: 'Failed to rename scenario: {error}',
        deleteFailed: 'Failed to delete scenario: {error}',
        runFailed: 'Failed to run scenario: {error}',
        stopFailed: 'Failed to stop scenario: {error}',
        requiredFieldsMissing: 'Required fields missing',
      },
    },
    nodePalette: {
      search: 'Search components',
      close: 'Close components',
      empty: 'No matching components.',
      sections: {
        instances: 'Instances',
        commands: 'Commands',
        events: 'Events',
      },
    },
    canvasToolbar: {
      save: 'Save', run: 'Run', stop: 'Stop',
      title: 'Scenario controls',
      add: 'Add node',
      saveLabel: 'Save scenario',
      runLabel: 'Run current scenario',
      stopLabel: 'Stop current scenario',
      saveTitle: 'Save scenario (Ctrl+S) • {status}',
      saveStatuses: {
        modified: 'unsaved changes',
        saving: 'saving',
        saved: 'saved',
      },
    },
    liveCapture: {
      title: 'Live SIP/RTP capture', start: 'Start capture', stop: 'Stop capture',
      idle: 'Ready', connecting: 'Connecting…', running: 'Capturing', stopping: 'Stopping…',
      total: '{count} packets', omitted: '{count} rows omitted',
      omittedHint: 'Older SIP messages and ignored rows, not network packet loss.',
      server: 'Remote server', host: 'SSH host', port: 'SSH port', user: 'SSH user', interface: 'Interface',
      access: 'Use an authorized server in known_hosts, an SSH key or agent, and an account allowed to capture with tshark. No password or sudo prompts.',
      scope: 'Capture filters', address: 'Target IP', sipPort: 'SIP port', duration: 'Duration (s)', rtpStart: 'RTP start', rtpEnd: 'RTP end',
      privacy: 'TeleFlow keeps only SIP/SDP metadata (UDP/TCP, not TLS) and RTP statistics in local memory. Remote tshark may write raw packets to temporary files. Check for leftovers after an abnormal exit.',
      limits: 'Shows the latest 500 SIP messages and the first 256 RTP streams.',
      closeHint: 'Closing this window stops capture.', restored: 'Reconnected to the active capture.',
      invalidHost: 'Enter an SSH host name, alias or IP address.', invalidUser: 'Enter an SSH user name without the host.',
      invalidInterface: 'Enter an interface name such as eth0 or lo.', invalidAddress: 'Enter one IPv4 or IPv6 address without a prefix or zone.',
      invalidPort: 'Enter a port from 1 to 65535.', invalidRange: 'RTP start must not exceed RTP end.',
      overlap: 'Choose a SIP port outside the RTP range.', invalidDuration: 'Enter a duration from 10 to 600 seconds.',
      sip: 'SIP sequence', rtp: 'RTP streams', filter: 'Filter by Call-ID', exact: 'Exact', clearFilter: 'Clear filter',
      emptySip: 'No SIP messages captured.', noMatch: 'No messages match this Call-ID.', emptyRtp: 'No RTP streams captured.',
      noLinkedRtp: 'No linked RTP streams match this Call-ID. Clear the filter to see all streams.',
      unlinked: 'Unlinked', ambiguous: 'Ambiguous', loss: 'Loss', jitter: 'Jitter',
      qualityHint: 'Loss and jitter include all payload types for each direction and SSRC.',
      diagnostics: 'Call diagnostics', diagnosticsHint: 'Observations at this capture point, not confirmed causes.',
      expectedAck: 'Expected ACK', observedRtp: 'Observed RTP',
      missingAck: 'Missing ACK', missingAckEvidence: 'INVITE {code} · CSeq {cseq} · No ACK seen for {elapsedMs} ms',
      missingAckCheck: 'Check the ACK route and Contact header.',
      oneWayRtp: 'One-way RTP', oneWayEvidence: '{packets} packets in {elapsedMs} ms with none in reverse.',
      oneWayCheck: 'Check NAT, firewall, hold, VAD and one-sided capture.',
      highLoss: 'High RTP loss', highLossEvidence: 'SSRC {ssrc} · {lost} of {expected} packets missing ({loss})',
      highLossCheck: 'Compare network loss with capture drops.',
      source: 'Source', destination: 'Destination', endpoint: 'Endpoint',
      packets: 'Packets', bytes: 'Frame bytes', lastSequence: 'Last sequence', lastAt: 'Last seen',
    },
    runLogs: {
      title: 'Run logs', close: 'Close run logs', runs: 'Saved runs', back: 'Back to runs',
      failedOnly: 'Failed runs only', pinnedOnly: 'Pinned runs only', issuesOnly: 'Warnings and errors',
      filters: 'More filters', resetFilters: 'Clear filters', filteredEmpty: 'No runs match these filters.',
      pinned: 'Pinned', problemsFound: '{count} problems', noMessage: 'No message recorded',
      metrics: 'Metrics', emptyMetrics: 'No stored metrics for this run.', poolLoad: 'Pool load',
      rtpLoss: 'RTP loss (%)', rtpJitter: 'RTP jitter (ms)', rtpMos: 'RTP MOS',
      latest: 'Latest', overall: 'Overall', minimumMos: 'Minimum MOS', receivedPackets: 'Received packets', lostPackets: 'Lost packets',
      allCallSearch: 'Search calls in all runs', allCallPlaceholder: 'Number, IP, port or Call-ID',
      callSearchHint: 'Enter at least 2 characters to find calls and REGISTER messages. You can also enter IP:port.',
      emptyCallSearch: 'No matching calls or registrations.', loadMore: 'Load more',
      compare: 'Compare', compareLadders: 'Compare SIP ladders', baseRun: 'Base run', otherRun: 'Other run',
      changedOnly: 'Changed only', changed: 'Changed', comparisonCount: '{changed} / {total} changed',
      comparisonTruncated: 'Only the first matching call pairs are shown.', stepsTruncated: 'This call has more SIP steps than shown. The full ladder was compared; the list shows the first steps and the first difference.', missingCall: 'No matching call in this run',
      noComparisonRuns: 'No other runs for this scenario.', emptyComparison: 'No matching call pairs.',
      outcome: 'Run outcome', all: 'All', currentScenario: 'Current scenario only',
      running: 'Running', completed: 'Completed', failed: 'Failed', stopped: 'Stopped',
      run: 'Run', test: 'Test', suite: 'Suite', cli: 'CLI',
      events: '{count} events', dropped: '{count} events not saved', duration: 'Duration',
      moreRuns: 'Load more runs', moreEvents: 'Load more events', previous: 'Previous page',
      emptyRuns: 'No saved runs yet.', emptyEvents: 'No matching log events.', emptySip: 'No SIP messages on this page.',
      selectRun: 'Select a run to inspect its logs.', loading: 'Loading…', retry: 'Retry',
      logs: 'Logs', sip: 'SIP', register: 'REGISTER', level: 'Level', source: 'Source', instance: 'Instance',
      callId: 'Call-ID', sipCallId: 'SIP Call-ID', search: 'Search logs', time: 'Time', message: 'Message',
      export: 'Export run', exported: 'Run exported to {path}', delete: 'Delete run',
      deleteConfirm: 'Delete this run, its logs and its recordings? This cannot be undone.',
      pin: 'Pin run', unpin: 'Unpin run', pinSelected: 'Pin selected run', unpinSelected: 'Unpin selected run',
      copy: 'Copy raw SIP message', copied: 'Raw SIP message copied', rawUnavailable: 'Raw SIP unavailable',
      storageUnavailable: 'Run logs are unavailable because the log database could not be opened. Tests still run, but their logs are not saved. Restart TeleFlow after fixing or removing logs.db.',
      calls: 'Calls', callResult: 'Call result', passed: 'Passed', incomplete: 'Incomplete',
      callSearch: 'Search Call-ID or number', moreCalls: 'Load more calls', emptyCalls: 'No matching calls.',
      callsPending: 'Calls will be available when this run finishes.', endpoints: 'From → to',
      finalCode: 'Final code', reason: 'Reason', messageCount: 'Messages', problemCount: 'Problems',
      notFound: 'The saved run could not be found. It may have been deleted or not saved.',
      openRun: 'Open run logs', openCall: 'Open in run logs',
      usage: 'Storage usage', runCount: '{count} runs', pinnedCount: '{count} pinned',
      retentionDays: 'Retention days', maxSizeGB: 'Maximum size (GB)', storeRaw: 'Store raw SIP',
      saveRetention: 'Save retention', retentionSaved: 'Retention saved',
      clearAll: 'Delete all run logs', clearConfirm: 'Delete saved logs and recordings, including pinned runs? Active runs are kept. This cannot be undone.',
      recordings: 'Call recordings', recordingDays: 'Recording retention (days)',
      recordingRetentionHint: '0 keeps audio until its run is deleted. A shorter limit also expires recordings of pinned runs. Saving applies immediately.',
      logDirectory: 'Log storage location',
      logDirectoryHint: 'Folder for the log database and call recordings. Changing it reloads the workspace with the logs from the new folder.',
      logDirectoryChoose: 'Choose folder',
      logDirectoryReset: 'Use default',
      logDirectorySaving: 'Switching log storage…',
      logDirectoryFailed: 'Could not change the log storage location. Check the folder permissions and try again.',
      deleteRecording: 'Delete recording', deleteRecordingConfirm: 'Delete this WAV? SIP messages and other recordings will be kept.',
      noRecording: 'The recording file is missing or unavailable.',
    },
    scenarioTest: {
      title: 'SIP tests',
      description: 'Run this scenario and verify its SIP signaling.',
      expectations: 'Expected SIP responses',
      loadingDefaults: 'Loading check rules…',
      defaultsUnavailable: 'Could not load starter check rules. You can enter your own.',
      syntax: 'Enter one rule per line. A response rule such as REGISTER=200 must match at least once during the run.',
      callSyntax: 'CALL checks steps in order on each SIP leg that starts with the specified INVITE direction: TX (sent) or RX (received). A <= limit is measured from the previous step.',
      earlyMediaSyntax: 'The 183 must advertise active PCMU audio. EARLY-RTP checks for a packet before answer; use EARLY-AUDIO=PCMU to require a non-silent G.711 sample.',
      callAudioSyntax: 'RX AUDIO needs at least 3 non-silent G.711 packets in one receive window after the initial answer and ACK. Enable Measure inbound RTP on Play Audio or Timeout. Use LINK … AUDIO to check both receiving endpoints.',
      callAudioSamples: 'Receive audio samples',
      prackSyntax: 'PRACK checks an INVITE provisional response at the selected endpoint: RX means received, TX means sent. ON can select an instance label or node ID. The optional <= limit runs from the provisional response to the final PRACK response.',
      prackSetup: 'Adding a PRACK rule enables 100rel for initial INVITEs in this test run. The check verifies the same early dialog, a matching RAck for the INVITE transaction, and a 2xx response to that PRACK. In Ringing, leave the early-media file unset for 180 or select a file for 183.',
      sessionSyntax: 'SESSION checks session timer negotiation and, by default, one refresh by UPDATE or re-INVITE. TX and RX refer to the initial INVITE direction. Use ON to select an instance label or node ID. Set REFRESH UPDATE or REFRESH INVITE and CYCLES 1–16 as needed, or use EXPIRES to check for a BYE after a missed refresh.',
      sessionRetrySetup: 'Add RETRY422 only when the peer actually returns 422. The retried INVITE must meet the peer’s Min-SE.',
      sessionSetup: 'Keep the call open with Timeout or Disconnected and use a longer --timeout on the CLI. Session-Expires must be at least 90 seconds. At that interval, TeleFlow’s first automatic refresh is around 45 seconds when it is the refresher. For EXPIRES, wait for a timer-driven BYE instead of hanging up.',
      linkSyntax: 'LINK pairs outbound and inbound INVITEs using node IDs or instance labels. The optional TO checks the Request-URI user. A <= limit before any audio suffix applies between the INVITEs.',
      linkCorrelation: 'Use TOKEN if the PBX forwards X-TeleFlow-Correlation-ID, CALL-ID if it preserves Call-ID, or ANI if it preserves a unique numeric SIP From user. Missing or ambiguous matches fail; LINK never falls back to another mode.',
      linkAudioSyntax: 'The optional AUDIO suffix requires at least 3 non-silent G.711 RTP packets in one receive window on each leg of a confirmed call. Put it before WHERE if you use both.',
      linkAudioSetup: 'After Connected on the caller and Answer on the receiver, enable Measure inbound RTP on a Play Audio or Timeout step on both sides. To send sound both ways, use Play Audio with files on both sides and overlap playback. AUDIO checks for audio presence, not speech or echo matching.',
      linkResumeSyntax: 'Use RESUME-AUDIO instead of AUDIO to check for fresh audio on both legs after hold and resume. Its optional <= limit runs from each leg’s local resume ACK to its third non-silent G.711 packet, independently of the INVITE limit.',
      linkResumeSetup: 'Use Hold and Retrieve on one end. On the other end, wait for Retrieved. Only after resume, use Play Audio with a file and Measure inbound RTP on both ends, with overlapping playback.',
      linkNatSyntax: 'Use NAT instead of AUDIO to verify the receiver’s UDP REGISTER 2xx and Via address translation, INVITE 2xx and ACK on both linked legs, and two-way G.711 audio. Register before calling and measure inbound RTP on both legs. Put NAT before WHERE.',
      linkRoutingSyntax: 'Add WHERE at the end of LINK and separate assertions with semicolons. TX checks the initial INVITE sent by the caller; RX checks the initial INVITE received by the receiver. All assertions must pass on that matched pair.',
      linkRoutingFields: 'REQUEST-URI, FROM, P-ASSERTED-IDENTITY, HISTORY-INFO, and DIVERSION use URI users. PRIVACY uses tokens. Enter an expected user or token without quotes.',
      linkRoutingOperators: '= value requires every parsed value to match; HAS value requires at least one exact match. FIRST value checks the first HISTORY-INFO or DIVERSION entry. PRESENT and ABSENT take no value and require captured evidence. RX field SAME compares the same parsed field on RX and TX.',
      transferSyntax: 'TRANSFER requires all three instance names and the dialed number. It verifies the actual peer–target connection, two-way G.711 audio, and required BYE cleanup.',
      transferSetup: 'During the active call, run BlindTransfer or MuteTransfer on Transferor. On Peer, wait for Transferred on the original call. On Target, answer the new INVITE. On both Peer and Target, select a file in Play Audio, enable Measure inbound RTP, and overlap playback.',
      ringGroupSyntax: 'RINGGROUP checks that one outbound call reaches exactly the named receivers. Use TOKEN, CALL-ID, or ANI as in LINK and add one WITH clause for each branch other than the winner.',
      ringGroupTiming: 'Every branch must send 180 Ringing before the winner sends a 2xx. The optional final <= limits the time between the earliest and latest branch 180 Ringing.',
      ringGroupSetup: 'Use MakeCall on one caller to dial the ring group. Name each receiving instance and use its expected Request-URI user after TO. Connect Incoming to Ringing on each receiver. Run Answer on the winner after all branches ring; on the other receivers, wait for Disconnected.',
      ringGroupLateSetup: 'To test a late answer, also run Answer on another branch after the winner. Keep the run active until the PBX ACKs and closes that branch with BYE. Do not hang up the losing branch locally or rely on end-of-run cleanup.',
      gates: 'Metric thresholds (optional)',
      calls: 'Answered / attempted',
      samples: 'Response samples',
      noSamples: 'No samples',
      loadProfile: 'Load profile',
      pool: 'Pool',
      concurrent: 'Concurrent calls',
      total: 'Total calls',
      noPool: 'No connected pool. Add a Phone or Trunk Pool to generate a load test.',
      editPool: 'These rates come from the connected pool nodes on the canvas.',
      liveLoad: 'Live load',
      waitingForPool: 'Waiting for the pool to start.',
      liveLimits: 'Live limits',
      concurrentLimit: 'Concurrent calls',
      applyLoad: 'Apply load',
      loadApplied: 'Load applied',
      applyingLoad: 'Applying…',
      runOnly: 'This run only. Saved settings stay unchanged.',
      drainLoad: 'Active calls will finish. New calls wait for a free slot.',
      loadRange: 'Enter whole numbers: CPS 1–{rate}, concurrent calls 1–{slots}.',
      measuredCps: 'Measured CPS',
      targetCps: 'Target CPS',
      activeSlots: 'Active pool slots',
      peakSlots: 'Peak',
      failedRuns: 'Failed pool runs',
      totalStarted: 'Started',
      plannedPoolRuns: 'Planned',
      finalPoolOutcomes: 'Final pool outcomes',
      poolOutcomes: { succeeded: 'Succeeded', failed: 'Failed', timedOut: 'Timed out', canceled: 'Canceled', notStarted: 'Not started' },
      samplingLoad: 'One sample per second from each running pool. CPS counts started pool runs.',
      finalLoad: 'Final samples',
      testView: 'Setup',
      monitor: 'Live monitor',
      backToCanvas: 'Back to canvas',
      ready: 'Ready',
      sipTrace: 'SIP trace',
      callIdSearch: 'Filter by Call-ID',
      noSipTrace: 'Waiting for SIP messages.',
      noMatchingCalls: 'No retained calls match this Call-ID.',
      exportReport: 'Save HTML report',
      reportSaved: 'HTML report saved.',
      exportCIBundle: 'Export CI bundle',
      ciBundleSaved: 'CI bundle saved.',
      ciBundleHint: 'SIP authentication passwords, private keys, and local files are not included. Review the JSON for sensitive test data such as IVR PINs entered as DTMF before committing it.',
      historyTitle: 'History',
      historyLoading: 'Loading saved runs…',
      historyEmpty: 'No saved runs yet. Run a test to start a history.',
      historyError: 'Could not load test history.',
      historySaveError: 'The test finished, but the result could not be saved',
      historyRetry: 'Retry',
      baselineRun: 'Baseline run',
      currentRun: 'Selected run',
      noBaseline: 'No baseline yet',
      olderRuns: 'Load older runs',
      historyAttempts: 'Call attempts',
      historySIPProblems: 'SIP/SDP problems',
      historyDuration: 'Run duration',
      historyChanged: 'Scenario or test conditions changed. Compare these results with caution.',
      historyCompare: 'Run comparison',
      historyMissingRun: 'This saved run is no longer available.',
      historyPinnedRun: 'Pinned baseline · #{id}',
      historyNoPin: 'No pinned baseline',
      historyUsingPin: 'Comparing against the pinned passing run.',
      historyNotUsingPin: 'This view is not comparing against the pinned run.',
      historyPinHint: 'Select a passing run to keep it as the baseline for this scenario.',
      historyPinAction: 'Pin selected run as baseline',
      historyUnpinAction: 'Unpin baseline',
      historyPinError: 'Could not save the baseline. Try again.',
      historyMetric: 'Metric',
      historyChange: 'Change',
      historyRules: 'Checks and thresholds',
      signaling: 'SIP signaling',
      mediaQuality: 'Inbound RTP · G.711',
      noMediaWindow: 'No capture configured. Enable Measure inbound RTP on a Timeout or Play Audio step.',
      noMediaPackets: 'No inbound G.711 packets were captured.',
      packets: 'Received / lost packets',
      loss: 'Packet loss',
      jitter: 'Peak jitter',
      mos: 'Estimated MOS (loss only)',
      rtpCoverage: 'Eligible / attempted windows',
      run: 'Run test',
      stop: 'Stop test',
      running: 'Running SIP tests…',
      result: 'Test results',
      passed: 'PASS',
      failed: 'FAIL',
      stopped: 'Stopped',
      notMet: 'Not met',
      callChecks: 'Call checks',
      callPassCount: '{passed} / {total} calls passed',
      callInstance: 'Instance',
      callExpected: 'Expected step',
      callObserved: 'Observed step',
      callElapsed: 'Elapsed',
      callLimit: 'Limit',
      prackSamples: 'PRACK samples',
      prackProvisional: 'Provisional response',
      prackExpectedProvisional: 'Expected provisional response',
      prackResponse: 'PRACK response',
      prackRetransmissions: 'Provisional retransmissions',
      prackStatus: {
        acknowledged: 'PRACK acknowledged',
        'not-reliable': 'Provisional response was not reliable',
        'invalid-rseq': 'Invalid or missing RSeq',
        'missing-prack': 'PRACK not observed',
        'invalid-rack': 'RAck does not match',
        'missing-response': 'PRACK response not observed',
        rejected: 'PRACK rejected',
        late: 'PRACK acknowledgment exceeded the time limit',
        'unavailable-timing': 'PRACK timing unavailable',
        'out-of-order': 'Signaling out of order',
        'not-negotiated': '100rel was not negotiated',
        'missing-provisional': 'Provisional response not observed',
      },
      sessionSamples: 'Session timer samples',
      sessionRefreshSamples: 'Refresh samples',
      sessionInitialInvite: 'Initial INVITE',
      sessionInitialExpires: 'Initial Session-Expires',
      sessionInitialRefresher: 'Initial refresher',
      sessionLocalRefresher: 'Local ({role})',
      sessionPeerRefresher: 'Peer ({role})',
      sessionRejects: '422 responses',
      sessionCycles: 'Completed refresh cycles',
      sessionExpiry: 'Session expiry',
      sessionExpiryObserved: 'Observed',
      sessionExpiryNotObserved: 'Not observed',
      sessionByeResponse: 'BYE response',
      sessionByeElapsed: 'Expiry BYE elapsed',
      sessionRefreshRequest: 'Refresh request',
      sessionRefreshResponse: 'Final response',
      sessionRefreshElapsed: 'Refresh elapsed',
      sessionRefreshDeadline: 'Refresh deadline',
      sessionRefreshExpires: 'Refresh Session-Expires',
      sessionRefresher: 'Refresher',
      sessionStatus: {
        refreshed: 'Session refreshed',
        expired: 'Session expired',
        'not-negotiated': 'Session timer not negotiated',
        'invalid-negotiation': 'Invalid session timer negotiation',
        'not-acked': 'Initial INVITE ACK not observed',
        'missing-refresh': 'Refresh not observed',
        'wrong-refresher': 'Refresh sent by the wrong endpoint',
        'wrong-method': 'Unexpected refresh method',
        rejected: 'Refresh rejected',
        late: 'Refresh past deadline',
        'not-renewed': 'Refresh did not renew the timer',
        'missing-expiry': 'Expiry BYE not observed',
        'unexpected-refresh': 'Unexpected refresh',
        'invalid-422': 'Invalid 422 retry',
        'missing-422': '422 response not observed',
        'ambiguous-dialog': 'Ambiguous dialog',
        'unavailable-timing': 'Session timing unavailable',
        'missing-response': 'Final response not observed',
        'missing-ack': 'Refresh INVITE ACK not observed',
      },
      linkSamples: 'Link samples',
      linkOutbound: 'Outbound leg',
      linkInbound: 'Inbound leg',
      linkTarget: 'Request-URI user',
      linkRoutingChecks: 'Routing and header checks',
      linkRoutingExpected: 'Expected',
      linkRoutingObserved: 'Observed {direction}',
      linkRoutingCompared: 'Compared TX',
      linkRoutingStatus: {
        matched: 'Matched',
        missing: 'Field absent',
        malformed: 'Malformed field',
        unavailable: 'Not captured',
        mismatch: 'Value mismatch',
        unexpected: 'Unexpected field',
      },
      linkAudioOutbound: 'Audio to outbound leg',
      linkAudioInbound: 'Audio to inbound leg',
      linkAudioCounts: '{status} · Windows: {windows} · Best window: {nonSilent} non-silent / {audio} audio packets',
      linkAudioStatus: {
        audible: 'Audible',
        silent: 'Silent',
        'no-rtp': 'No RTP',
        'not-measured': 'Not measured',
        'insufficient-audio': 'Insufficient audio',
        'unsupported-codec': 'Unsupported codec',
      },
      linkResumeOutbound: 'Resume audio to outbound leg',
      linkResumeInbound: 'Resume audio to inbound leg',
      linkPostResumeAudioOutbound: 'Post-resume audio to outbound leg',
      linkPostResumeAudioInbound: 'Post-resume audio to inbound leg',
      linkResumeHoldSDP: 'Hold SDP (offer / answer)',
      linkResumeSDP: 'Resume SDP (offer / answer)',
      linkResumeElapsed: 'Local resume ACK to third non-silent packet',
      linkResumeLimit: 'Recovery limit',
      linkResumeStatus: {
        'not-held': 'Hold not confirmed',
        'not-resumed': 'Resume not confirmed',
        'ambiguous-dialog': 'Ambiguous dialog',
        unmeasured: 'Post-resume audio not measured',
        'audio-failed': 'Audio did not recover',
        late: 'Recovered late',
        recovered: 'Recovered',
        'unavailable-timing': 'Recovery timing unavailable',
      },
      natSamples: 'NAT samples',
      natReceiver: 'Receiver',
      natRegistration: 'Receiver REGISTER',
      natLocalSocket: 'Local UDP socket',
      natMappedAddress: 'Mapped address',
      natNotObserved: 'Not observed',
      natExpectedSource: 'Expected RTP source',
      natUnexpectedSource: 'Unexpected RTP source',
      natUnexpectedPackets: 'Unexpected RTP packets',
      natStatus: {
        'missing-attempt': 'Outbound INVITE not observed',
        'not-registered': 'Receiver registration not confirmed',
        'translation-unproven': 'NAT translation not proven',
        'no-inbound-invite': 'Inbound INVITE not observed',
        'wrong-inbound': 'Inbound INVITE did not match',
        unconfirmed: 'Call not confirmed on both legs',
        'audio-failed': 'Two-way audio not verified',
        passed: 'NAT and two-way audio verified',
      },
      natRegistrationStatus: {
        translated: 'Address translated',
        unchanged: 'Address unchanged',
        unobserved: 'Mapping comparison inconclusive',
      },
      transferSamples: 'Transfer samples',
      transferTransferor: 'Transferor',
      transferPeer: 'Peer',
      transferTarget: 'Target',
      transferNumber: 'Number',
      transferOriginalID: 'Original Call-ID',
      transferConsultID: 'Consultation Call-ID',
      transferPeerID: 'Peer Call-ID',
      transferTargetID: 'Target Call-ID',
      transferRefer: 'REFER acceptance',
      transferNotify: 'Final NOTIFY sipfrag',
      transferConnection: 'Peer–target connection',
      transferConfirmed: 'Confirmed on both sides',
      transferUnconfirmed: 'Not confirmed',
      transferNotObserved: 'Not observed',
      transferPeerAudio: 'RTP received by peer',
      transferTargetAudio: 'RTP received by target',
      transferOriginalCleanup: 'Original dialog BYE cleanup',
      transferConsultCleanup: 'Consultation dialog BYE cleanup',
      transferClosed: 'Closed',
      transferCloseUnconfirmed: 'Not confirmed closed',
      ringGroupSamples: 'Ring group samples',
      ringGroupBranches: 'Receiver branches',
      ringGroupCaller: 'Caller',
      ringGroupOutboundID: 'Outbound Call-ID',
      ringGroupConfirmation: 'Caller confirmation (2xx / ACK)',
      ringGroupConfirmed: 'Confirmed',
      ringGroupUnconfirmed: 'Not confirmed',
      ringGroupSkew: 'Ring skew',
      ringGroupLimit: 'Skew limit',
      ringGroupUnmeasured: 'Not measured',
      ringGroupExpectedWinner: 'Expected winner',
      ringGroupExpectedNumber: 'Expected number',
      ringGroupObservedNumber: 'Observed number',
      ringGroupRinging: '180 Ringing',
      ringGroupFinal: 'INVITE final',
      ringGroupInviteAck: 'INVITE ACK',
      ringGroupCancel: 'CANCEL response',
      ringGroupBye: 'BYE response',
      ringGroupSeen: 'Observed',
      ringGroupUnseen: 'Not observed',
      ringGroupBranchStatus: {
        winner: 'Winner confirmed',
        cancelled: 'Cancelled',
        'late-closed': 'Late answer closed',
        missing: 'Missing branch',
        unexpected: 'Unexpected branch',
        ambiguous: 'Ambiguous branch',
        'wrong-target': 'Wrong Request-URI user',
        'not-ringing': 'Ringing not observed',
        'not-answered': 'Not answered',
        'not-acked': 'ACK not observed',
        'cancel-incomplete': 'CANCEL incomplete',
        'late-not-closed': 'Late answer not closed',
        'out-of-order': 'Out of order',
        'not-terminated': 'Not terminated',
      },
      observed: 'Observed',
      noResponse: 'No response',
      noEvidence: 'No SIP messages were observed for this method.',
      sent: 'Sent',
      received: 'Received',
      request: 'request',
      protocolTitle: 'SIP and SDP checks',
      protocolSummary: '{problems} ({kinds}) in {messages} messages',
      protocolProblemOne: '1 problem',
      protocolProblemOther: '{count} problems',
      protocolKindOne: '1 kind',
      protocolKindOther: '{count} kinds',
      protocolClean: 'No SIP or SDP problems found in {messages} checked messages.',
      protocolHint: 'Checks INVITE, ACK, BYE, CANCEL, REFER, NOTIFY, INFO, UPDATE, PRACK and REGISTER against SIP, SDP and offer/answer rules. Identical retransmissions count once per instance and direction; loopback calls are checked at both ends. TCP/TLS received copies are rewritten: wire-format checks are skipped. Add problems<=0 to fail on problems.',
      protocolShowMessage: 'Show message',
      protocolShowRewritten: 'Show message (rewritten copy)',
      protocolKindsDropped: '{count} more kinds not listed',
    },
    flowEditor: {
      chooseStart: 'Choose the first endpoint',
      phoneStart: 'Register an extension',
      trunkStart: 'Connect without registering',
      poolStart: 'UAC and UAS run independently. The PBX routes calls, so no link between pools is needed.',
      noScenarioSelected: 'No scenario selected. Create or select a scenario first.',
      createOrSelectScenarioFirst: 'Create or select a scenario first',
      saveSuccess: 'Scenario saved successfully',
      unableToSaveBeforeLeave: 'Unable to save the current scenario before leaving the editor.',
      continueOnCallFailure: 'Continue after call failure',
      continueOnCallFailureHint: 'Keep launching planned pool runs after a call fails instead of stopping the scenario. SIP checks and thresholds still apply.',
      errors: {
        saveFailed: 'Failed to save scenario: {error}',
        stopFailed: 'Failed to stop scenario: {error}',
        startFailed: 'Failed to start scenario: {error}',
        saveCurrentFailed: 'Failed to save current scenario: {error}',
      },
      validation: {
        cycleTitle: 'Cycle detected',
        cycleDescriptionOne: '1 node is part of a cycle',
        cycleDescriptionMany: '{count} nodes are part of a cycle',
        isolatedTitle: 'Isolated nodes',
        isolatedDescriptionOne: '1 node is not connected to a {startSource}',
        isolatedDescriptionMany: '{count} nodes are not connected to a {startSource}',
        instanceAssignmentTitle: 'Missing {startSource} assignment',
        instanceAssignmentDescriptionOne: '1 node needs to be assigned to a {startSource}',
        instanceAssignmentDescriptionMany: '{count} nodes need to be assigned to a {startSource}',
        requiredFieldsTitle: 'Required fields missing',
        requiredFieldsMultiple: '{count} nodes have missing required fields. First: {firstMessage}',
      },
    },
    appSidebar: {
      home: 'TeleFlow Home',
      components: 'Components',
      console: 'Console',
      settings: 'Settings',
      navigateFailed: 'Failed to navigate: {error}',
    },
    valuesFile: {
      title: 'Values file (CSV)',
      description: 'Each pool call takes the next row. Use {{column}} in the dialed number, DTMF digits, expected digits, incoming or called number, or the Trunk Pool caller ANI. Incoming or called-number placeholders require pool concurrency 1. An expected-digit placeholder must resolve to exactly one DTMF character. A value written as 5000000+1 counts up each time its row is reused.',
      load: 'Load CSV',
      replace: 'Replace CSV',
      remove: 'Remove',
      summary: '{rows} rows · {columns} columns',
      placeholders: 'Placeholders',
      preview: 'First rows',
      hidden: 'hidden',
      eachRowOnce: 'Use each row once',
      eachRowOnceHint: 'The pool stops after the last row even if MAX_CALL is higher.',
      tooLarge: 'The file is larger than 1 MB.',
      invalid: 'Cannot use this file: {reason}',
    },
    webSocketServer: {
      title: 'WebSocket server',
      myNumber: 'My number',
      peerNumber: 'Handset number',
      localPort: 'Local port',
      url: 'Handset URL',
      registrationHint: 'After you start the scenario, register one handset on this computer within 30 seconds. No authentication is required.',
      registrationWindow: 'Register within 30 s',
      browser: 'Browser SDP (WebRTC)',
      mediaHint: 'Use a direct PCMU connection for a browser. Leave off for a SIP handset using RTP.',
      pemHint: 'Enter local PEM file paths. The handset must trust the certificate for 127.0.0.1.',
      waiting: 'Waiting for handset',
      registered: 'Handset registered',
      failed: 'Registration failed',
    },
    sipInstanceProperties: {
      basicInfoTitle: 'DN Settings',
      registerAuthLabel: 'Use authentication',
      localEndpointTitle: 'Port Settings',
      localEndpointModeLabel: 'Assignment mode',
      autoLocalEndpointLabel: 'Auto',
      manualLocalEndpointLabel: 'Manual',
      localPortLabel: 'Port',
      connectionTitle: 'PBX Settings',
      sipSettingsLabel: 'PBX Settings',
      sipSettingsPlaceholder: 'Select a PBX...',
      noSipInstanceHint: 'Add a server in PBX settings first.',
      codecsTitle: 'Codec Priority',
    },
  },
  ko: {
    workspace: workspace.ko,
    pcapImport: pcapImport.ko,
    monitor: monitor.ko,
    consoleInspector: consoleInspector.ko,
    pbxConnection: pbxConnectionKo,
    audioSource: audioSource.ko,
    poolRole: poolRoleMessages.ko,
    nextNode: nextNodeMessages.ko,
    pendingCall: pendingCall.ko,
    sipHeaders: sipHeaders.ko,
    failureDiagnosis: failureDiagnosis.ko,
    firstCall: {
      title: '첫 SIP 통화 테스트',
      guide: '첫 통화 가이드',
      intro: 'PBX나 마이크 없이 이 기기의 두 단말로 SIP 연결과 양방향 음성을 확인합니다.',
      ready: '로컬 예제 준비 완료',
      signal: 'SIP 통화 연결',
      audio: '양방향 음성',
      audioHint: '두 단말 모두 테스트 음을 수신해야 통과합니다.',
      audioCounts: '무음이 아닌 수신 패킷: 발신 측 {caller}개 · 수신 측 {receiver}개',
      run: '로컬 테스트 실행',
      running: '두 단말의 통화 연결과 음성을 확인하는 중입니다.',
      busy: '실행 중인 시나리오가 끝난 뒤 시작하세요.',
      passed: '통화 연결과 양방향 음성을 확인했습니다',
      failed: '로컬 통화 테스트를 통과하지 못했습니다',
      signalFailed: '발신 단말이 200번으로 걸고 수신 단말이 응답하는지 확인하세요. 결과에서 SIP 메시지를 볼 수 있습니다.',
      audioFailed: '양쪽 단말의 음원 재생과 수신 RTP 측정 설정을 확인하세요. 결과에서 통화별 판정을 볼 수 있습니다.',
      couldNotRun: '테스트를 시작하지 못했습니다. 예제가 기기 내부의 단말끼리 연결되어 있는지, 테스트 음원 파일이 있는지 확인하세요.',
      stopped: '로컬 테스트를 중지했습니다',
      retry: '다시 시도',
      stopFailed: '테스트를 중지하지 못했습니다. 다시 중지해 주세요.',
      notSaved: '결과를 저장하지 못했습니다. 디스크 여유 공간을 확인하고 다시 시도하세요.',
      open: '결과 #{id} 보기',
      next: '내 PBX 연결 확인',
      exportError: '보고서를 저장하지 못했습니다. 다른 폴더를 선택하고 다시 시도하세요.',
    },
    settingsModal: {
      title: '설정',
      description: '앱 테마, 언어, 로그, 라이선스와 업데이트를 변경합니다.',
    },
    settingsGeneral: {
      themeTitle: '기본 테마',
      themeDescription: '선택한 테마는 바로 적용되며 이 기기에 저장됩니다.',
      themeLabel: '기본 테마',
      languageTitle: '언어',
      languageDescription: '앱 전체에서 사용할 기본 언어를 선택합니다.',
      languageLabel: '언어',
      pendingTitle: '일반 설정을 불러오는 중...',
      pendingDescription: '일반 설정 화면을 준비하고 있습니다.',
      themeOptions: {
        system: '시스템',
        dark: '다크',
        light: '라이트',
      },
      languageOptions: {
        en: 'English',
        ko: '한국어',
      },
      updates: {
        title: '앱 업데이트',
        description: 'TeleFlow가 GitHub 릴리스에서 새 버전을 확인합니다.',
        check: '업데이트 확인',
        checking: '확인 중…',
        appVersion: '버전',
        autoUpdate: '자동 업데이트',
        autoUpdateHint: '백그라운드에서 업데이트를 확인하고 새 버전이 있으면 다운로드합니다.',
        statusIdle: '아직 확인하지 않았습니다.',
        statusChecking: '업데이트를 확인하는 중…',
        statusCurrent: '최신 버전입니다.',
        statusAvailable: '{version} 버전을 사용할 수 있습니다.',
        statusDownloading: '업데이트를 다운로드하고 준비하는 중…',
        statusReady: '업데이트 준비가 끝났습니다. TeleFlow를 다시 시작하면 적용됩니다.',
        statusError: '업데이트 확인에 실패했습니다.',
        download: '업데이트 다운로드',
        restart: '다시 시작하고 업데이트',
        close: '닫기',
        releaseNotes: '릴리스 노트',
      },
    },
    settingsSip: {
      sectionTitle: 'PBX 설정',
      addButton: '추가',
      pendingTitle: 'PBX 설정을 불러오는 중...',
      pendingDescription: '저장된 PBX 목록을 불러오고 있습니다.',
      addressPlaceholder: 'pbx.example.com',
      addressValidationMessage: '유효한 IPv4 주소 또는 DNS 이름을 입력해 주세요.',
      endpointPlaceholder: 'pbx.example.com:5060',
      endpointHint: 'PBX 주소를 host:port 형식으로 입력하세요. 포트를 생략하면 프로토콜의 기본 포트를 사용합니다.',
      security: {
        title: 'TLS 설정',
        fileHint: '이 컴퓨터에서 PEM 파일을 선택하거나 경로를 입력하세요. 경로만 저장합니다.',
        chooseFileLabel: '찾아보기',
        filePickerError: '파일 선택 창을 열지 못했습니다. 경로를 직접 입력하세요.',
        certFileLabel: '수신용 인증서 경로 (필수)',
        keyFileLabel: '수신용 개인 키 경로 (필수)',
        caFileLabel: '신뢰할 CA 인증서 경로 (선택)',
        caFileHint: '비워 두면 시스템의 신뢰 저장소를 사용합니다.',
        serverNameLabel: 'PBX 인증서 이름 (선택)',
        serverNameHint: '비워 두면 PBX 주소로 인증서를 검증합니다.',
        filePathRequired: 'PEM 파일 경로를 입력해 주세요.',
        filePathInvalid: 'PEM 파일 내용 대신 파일 경로를 입력해 주세요.',
        srtpLabel: 'SRTP(SDES) 사용 필수',
        srtpHint: '켜면 미디어 암호화를 지원하는 통화만 연결됩니다.',
        srtpRequiresTls: 'SRTP를 사용하려면 전송 방식을 TLS 또는 WSS로 설정해 주세요.',
      },
      nat: {
        title: 'NAT 설정 (선택)',
        bindIpLabel: '로컬 바인드 IP',
        bindIpHint: 'SIP와 RTP가 사용할 기본 로컬 IP입니다. 비워 두면 자동으로 선택하며, 시작 노드에 지정한 로컬 IP가 우선합니다.',
        sipIpLabel: '외부에 알릴 SIP IP',
        sipIpHint: 'Contact와 Via에만 적용되며 PBX 주소는 바뀌지 않습니다. 비워 두면 로컬 SIP IP를 알립니다.',
        sipPortLabel: '외부에 알릴 SIP 포트',
        sipPortHint: '비워 두면 로컬 SIP 포트를 알립니다. 로컬 포트는 시작 노드에서 설정하세요.',
        mediaIpLabel: '외부에 알릴 미디어 IP',
        mediaIpHint: 'SDP 주소만 바꾸며 RTP 포트는 유지합니다. 비워 두면 로컬 미디어 IP를 알립니다.',
        symmetricRtpLabel: '대칭 RTP',
        symmetricRtpHint: '기본값은 꺼짐입니다. SDP에 지정된 상대 IP에서 확인된 RTP 포트만 사용하며, RTCP는 바뀌지 않습니다.',
        ipInvalid: '유니캐스트 IPv4 또는 IPv6 주소를 입력하세요. 호스트 이름, 와일드카드, 링크 로컬 주소, 영역 ID는 사용할 수 없습니다.',
        portInvalid: '1~65535 사이의 정수를 입력하세요.',
        portRequiresSipIp: '외부에 알릴 SIP IP를 입력하거나 이 포트를 비워 주세요.',
      },
      addSuccess: '새 SIP 인스턴스를 추가했습니다.',
      addModal: {
        title: 'PBX 설정 추가',
        nameLabel: '이름',
        addressLabel: '주소',
        portLabel: '포트',
        transportLabel: '전송',
        registerIntervalLabel: 'Expires',
        cancelLabel: '취소',
        confirmLabel: '저장',
      },
      editModal: {
        title: 'PBX 설정 수정',
      },
      removeConfirm: '"{name}" 인스턴스를 삭제할까요?',
      unnamedInstance: '이름 없는 SIP',
      removeSuccess: 'SIP 인스턴스를 삭제했습니다.',
      emptyState: '아직 등록된 SIP 인스턴스가 없습니다. 오른쪽 상단의 "추가" 버튼으로 시작해 보세요.',
      deleteLabel: 'SIP 인스턴스 삭제',
      deleteTitle: '삭제',
    },
    flowHome: {
      workspace: 'SIP 작업공간',
      scenarios: '시나리오',
      dashboardTitle: '테스트 결과',
      latest: '{name} · {verdict} #{id} · {date} 결과 보기',
      failures: '실패 {count}건',
      summaryLabel: '최근 테스트 판정 요약',
      passed: '통과한 테스트',
      failed: '실패한 테스트',
      stopped: '중지한 테스트',
      recentTests: '최근 SIP 테스트',
      recentScope: '전체 시나리오의 최근 테스트 12건까지 표시합니다.',
      scenario: '시나리오',
      verdict: '판정',
      mos: '추정 MOS',
      pbxSettings: 'PBX 설정',
      refresh: '최근 테스트 새로고침',
      showAll: '전체 결과 보기',
      loadError: '최근 테스트를 불러오지 못했습니다.',
      emptyTitle: '아직 저장된 테스트가 없습니다.',
      emptyHint: '시나리오를 만들거나 열고 SIP 테스트를 실행하세요.',
      emptyFilter: '선택한 판정과 일치하는 최근 테스트가 없습니다.',
    },
    scenarioTree: {
      createLabel: '새 시나리오',
      updatedAt: '수정일 {date}',
      search: '시나리오 검색',
      noMatches: '검색 결과가 없습니다.',
      examples: {
        'builtin-check-call-audio': '통화를 연결하고 양쪽에서 무음이 아닌 RTP 음성을 확인합니다.',
        'builtin-check-dtmf-rtp': 'RTP 전화 이벤트로 숫자 1을 보내고 # 응답을 확인합니다.',
        'builtin-check-dtmf-inband': '음성에 실은 키패드 신호를 양쪽에서 감지합니다.',
        'builtin-check-dtmf-info': 'SIP INFO로 키패드 신호를 주고받고 200 OK를 확인합니다.',
        'builtin-check-prack': '180 Ringing 수신 후 PRACK을 양쪽에서 확인합니다.',
        'builtin-check-hold-resume': '보류 해제 후 1.5초 안에 음성이 복구되는지 확인합니다.',
        'builtin-check-transfer': '300번으로 통화를 넘긴 뒤 새 통화의 음성을 확인합니다.',
        'builtin-check-direct-call': '100 → 200 · 즉시 응답 후 발신 측이 통화를 종료합니다.',
        'builtin-check-ringing': '100 → 200 · 0.5초간 벨을 울리고 응답한 뒤 수신 측이 종료합니다.',
      },
      filter: '시나리오 필터',
      scopes: { all: '전체', favorites: '즐겨찾기', mine: '내 시나리오', examples: '기본 예제' },
      favorite: '즐겨찾기: {name}',
      emptyFavorites: '시나리오의 별을 눌러 즐겨찾기에 추가하세요.',
      resetFilters: '필터 초기화',
      suite: {
        title: '테스트 스위트',
        description: '켜 둔 시나리오만 추가한 순서대로 실행하거나 내보냅니다.',
        settings: '설정',
        runLog: '실행 로그',
        emptyLog: '스위트를 실행하면 진행 상황과 결과가 여기에 표시됩니다.',
        statusColumn: '상태',
        logsColumn: '로그',
        starterChecks: '기본 SIP 점검',
        useStarterChecks: '기본 SIP 점검 불러오기',
        starterHint: '기본 SIP 점검은 이 기기의 단말끼리만 실행합니다. 외부 PBX는 일반 스위트에서 테스트하세요.',
        savedScenarios: '저장된 시나리오',
        runOrder: '실행 순서',
        addHint: '스위트에 추가할 시나리오를 선택하세요.',
        membershipHint: '체크를 해제하면 시나리오가 빠집니다. 판정 조건을 남겨 두고 건너뛰려면 스위치를 끄세요.',
        ruleHelp: 'SIP 판정 조건 예시',
        localOnly: '로컬 전용',
        enableScenario: '{name} 실행 여부',
        enableAll: '모두 켜기',
        disableAll: '모두 끄기',
        autoExpectations: '자동: INVITE=200 / 발신 취소 시 CANCEL=200과 INVITE=487',
        enabledCount: '전체 {total}개 중 {enabled}개 켜짐',
        noneEnabled: '실행하거나 내보내려면 시나리오를 하나 이상 켜세요.',
        results: '스위트 결과',
        remove: '{name} 빼기',
        run: '스위트 실행',
        stop: '스위트 중지',
        close: '닫기',
        engineBusy: '현재 시나리오가 끝나면 스위트를 실행하거나 내보낼 수 있습니다.',
        missingChecks: '켜 둔 시나리오마다 기대하는 SIP 응답이나 지표 기준을 하나 이상 입력하세요.',
        saveFailed: '현재 시나리오를 저장하지 못했습니다.',
        stalePbx: '{name}: 저장된 PBX 연결, 보안 또는 NAT 설정이 연결된 프로필과 일치하지 않습니다. 시나리오를 열어 SIP 프로필을 확인하고 저장한 뒤 다시 시도하세요.',
        exportCI: 'CI 스위트 내보내기',
        exporting: 'CI 스위트 내보내는 중…',
        exportFailed: 'CI 스위트를 내보내지 못했습니다: {error}',
        exportSaved: 'suite.json과 시나리오별 번들을 저장했습니다: {path}',
        exportCommand: '이 폴더에서 실행하세요:',
        exportOutput: 'CLI가 results/ 폴더에 suite-result.xml(JUnit), suite-result.json과 각 케이스의 sip-result.html 보고서를 만듭니다.',
        runFailed: '스위트를 실행하지 못했습니다: {error}',
        stopFailed: '스위트를 중지하지 못했습니다: {error}',
        savedSuites: '저장된 테스트 묶음',
        newSuite: '새 테스트 묶음',
        suiteName: '묶음 이름',
        saveSuite: '묶음 저장',
        updateSuite: '묶음 변경 저장',
        suiteSaved: '이 기기에 묶음을 저장했습니다.',
        duplicateSuiteName: '같은 이름의 테스트 묶음이 이미 있습니다.',
        loadSuitesFailed: '이 기기의 저장된 테스트 묶음을 불러오지 못했습니다.',
        storeSuiteFailed: '이 기기에 테스트 묶음을 저장하지 못했습니다.',
        unavailableScenario: '사용할 수 없는 시나리오',
        removeUnavailable: '계속하려면 사용할 수 없는 시나리오를 끄거나 빼세요.',
        runAgain: '다시 실행',
        compareRuns: '실행 비교',
        suiteComparison: '묶음 실행 비교',
        backFromComparison: '뒤로',
        scenarioColumn: '시나리오',
        noSuiteRuns: '이 묶음에 저장된 실행이 아직 없습니다.',
        needAnotherRun: '두 결과를 비교하려면 이 묶음을 한 번 더 실행하세요.',
        chooseSuiteBaseline: '기준 실행을 선택하세요',
        suiteReportFailed: '묶음 비교 보고서를 저장하지 못했습니다.',
        suiteConditionsChanged: '실행 순서 또는 판정 조건이 바뀌었습니다.',
        notInRun: '이 실행에 포함되지 않음',
        loadComparisonsFailed: '이 묶음의 실행 이력을 불러오지 못했습니다.',
        storeComparisonFailed: '묶음 실행은 끝났지만 비교용 이력을 이 기기에 저장하지 못했습니다.',
        phase: {
          saving: '현재 변경 사항을 저장하는 중…',
          running: '스위트 실행 중…',
          stopping: '스위트 중지 중…',
          complete: '스위트 완료',
          stopped: '스위트 중지됨',
        },
        states: {
          queued: '대기 중',
          running: '실행 중',
          passed: '통과',
          failed: '실패',
          stopped: '중지됨',
          error: '오류',
          'not-run': '실행 안 함',
        },
      },
      sortLabel: '시나리오 정렬',
      sortTitle: '시나리오 정렬 ({mode})',
      loading: '불러오는 중...',
      emptyState: '아직 시나리오가 없습니다',
      currentScenario: '현재 시나리오',
      saveStatus: '저장 상태: {status}',
      saveStatuses: {
        modified: '저장되지 않은 변경',
        saving: '저장 중',
        saved: '저장됨',
      },
      sortOptions: {
        nameAsc: '이름 (가나다순)',
        nameDesc: '이름 (역순)',
        updatedDesc: '수정일 (최신순)',
        updatedAsc: '수정일 (오래된순)',
        createdDesc: '생성일 (최신순)',
        createdAsc: '생성일 (오래된순)',
      },
      createModal: {
        title: '시나리오 생성',
        description: '빈 시나리오 또는 템플릿을 선택하세요.',
        confirmLabel: '생성',
        cancelLabel: '취소',
        kinds: {
          empty: '빈 시나리오',
          'local-dtmf': '로컬 DTMF',
          'local-transfer': '로컬 통화 전환',
          'local-hold-resume': '로컬 보류·복귀',
          'local-prack': '로컬 PRACK',
          'local-session-timer': '로컬 세션 갱신',
          'ws-incoming': '단말 등록 후 전화 받기',
          'ws-outgoing': '단말 등록 후 전화 걸기',
          'pbx-outgoing': '저장된 PBX로 발신',
          'pbx-incoming': '저장된 PBX로 착신',
          'ivr-handoff': 'IVR 연결 확인',
          'busy-failover': '통화 중 우회',
          'no-answer-failover': '무응답 우회',
          'trunk-load': '트렁크 부하 테스트',
        },
        help: {
          empty: '빈 캔버스에서 시작합니다.',
          'local-dtmf': '로컬 단말 간 DTMF를 확인합니다. PBX가 필요하지 않습니다.',
          'local-transfer': 'PBX 없이 로컬 단말 3개로 전환을 확인합니다. 무음이 아닌 1초 이상의 MP3, WAV 또는 PCM 파일을 지정하고, SIP 테스트에 TRANSFER transferor VIA peer TO target NUMBER 300을 입력하세요.',
          'local-hold-resume': 'PBX 없이 보류·복귀와 오디오 회복을 확인합니다. 무음이 아닌 1초 이상의 MP3, WAV 또는 PCM 파일을 지정하고, SIP 테스트에 LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO <= 1500ms를 입력하세요.',
          'local-prack': 'PBX 없이 신뢰성 있는 180 Ringing을 확인합니다. SIP 테스트에 PRACK RX INVITE=180 ON caller와 PRACK TX INVITE=180 ON receiver를 각각 한 줄에 입력하세요.',
          'local-session-timer': '최소 90초의 실제 SIP 타이머를 사용합니다. SIP 테스트에 SESSION TX INVITE ON caller를 입력하세요. 수신 측 최소 간격을 발신 제안보다 높이고 RETRY422를 붙이면 재협상도 검사합니다. 갱신을 생략할 경우 SESSION RX INVITE ON receiver EXPIRES를 사용하세요.',
          'ws-incoming': '등록한 단말에서 내 번호로 전화하세요. TeleFlow가 전화를 받고 1초 뒤에 끊습니다.',
          'ws-outgoing': '단말이 등록되면 TeleFlow가 바로 전화를 겁니다. 단말에서 전화를 받으면 1초 뒤에 끊습니다.',
          'pbx-outgoing': '저장된 PBX 프로필의 내선으로 등록한 뒤 시나리오를 실행하면 상대 번호로 전화를 겁니다.',
          'pbx-incoming': '저장된 PBX 프로필의 내선으로 등록한 뒤 시나리오를 실행하면 이 번호로 온 전화를 받습니다.',
          'ivr-handoff': '테스트용 PBX의 전용 내선과 라우트를 사용하세요. DTMF를 보낸 뒤 해당 내선에 실제 수신 전화가 도착하는지 확인합니다.',
          'busy-failover': '테스트용 PBX에서 대상 번호로 걸려 온 전화를 기본 내선으로 보내고, 통화 중이면 대체 내선으로 전환하도록 미리 설정하세요. 기본 내선은 SIP 486 Busy Here를 반환하며, PBX가 전환한 전화가 대체 내선에 도착해야 합니다.',
          'no-answer-failover': '테스트용 PBX에서 대상 번호로 걸려 온 전화를 기본 내선으로 보내고, 무응답이면 대체 내선으로 전환하도록 미리 설정하세요. 기본 내선은 SIP 180 Ringing을 보낸 뒤 전화를 받지 않습니다. 최소 벨 울림 시간이 지난 뒤 대체 내선에 전화가 도착해야 합니다.',
          'trunk-load': '테스트를 실행하면 실제 통화가 발생합니다. 격리된 테스트용 PBX와 대상 번호만 사용하세요.',
        },
        fields: {
          kind: '시나리오 유형',
          name: '시나리오 이름',
          pbxHost: 'PBX 호스트',
          pbxPort: 'PBX 포트',
          transport: '전송 방식',
          ivrTargetNumber: 'IVR 대상 번호',
          targetNumber: '대상 번호',
          callerNumber: '발신 번호',
          audioPath: '테스트 음원 경로 (MP3, WAV 또는 PCM)',
          sessionExpires: '발신 측 세션 간격 (초)',
          sessionMinSE: '수신 측 최소 간격 (초)',
          skipSessionRefresh: '갱신을 생략하고 세션 만료 확인',
          extension: '내선 번호',
          digit: 'DTMF 키',
          dtmfMode: 'DTMF 방식',
          authId: '인증 ID (선택)',
          authPassword: '인증 비밀번호 (선택)',
          primaryExtension: '기본 내선 번호',
          backupExtension: '대체 내선 번호',
          primaryAuthId: '기본 내선 인증 ID (선택)',
          primaryAuthPassword: '기본 내선 인증 비밀번호 (선택)',
          backupAuthId: '대체 내선 인증 ID (선택)',
          backupAuthPassword: '대체 내선 인증 비밀번호 (선택)',
          ringSeconds: '최소 벨 울림 시간 (초)',
          cps: '초당 통화 수 (CPS)',
          concurrency: '동시 통화 수',
          totalCalls: '총 통화 수',
        },
        dtmfModes: {
          rtp: 'RTP telephone-event',
          inband: '인밴드 오디오 (G.711)',
          'sip-info': 'SIP INFO',
        },
      },
      renameModal: {
        title: '시나리오 이름 변경',
        description: '시나리오 이름을 수정하세요.',
        confirmLabel: '변경',
      },
      deleteConfirm: '"{name}" 시나리오와 테스트 이력을 삭제할까요?\n이 작업은 되돌릴 수 없습니다.',
      actions: {
        run: '시나리오 실행',
        stop: '시나리오 중지',
        rename: '이름 변경',
        delete: '삭제',
      },
      errors: {
        createFailed: '시나리오 생성 실패: {error}',
        loadFailed: '시나리오 불러오기 실패: {error}',
        renameFailed: '시나리오 이름 변경 실패: {error}',
        deleteFailed: '시나리오 삭제 실패: {error}',
        runFailed: '시나리오 실행 실패: {error}',
        stopFailed: '시나리오 중지 실패: {error}',
        requiredFieldsMissing: '필수 입력값이 없습니다',
      },
    },
    nodePalette: {
      search: '컴포넌트 검색',
      close: '컴포넌트 닫기',
      empty: '일치하는 컴포넌트가 없습니다.',
      sections: {
        instances: '인스턴스',
        commands: '명령',
        events: '이벤트',
      },
    },
    canvasToolbar: {
      save: '저장', run: '실행', stop: '중지',
      title: '시나리오 도구',
      add: '노드 추가',
      saveLabel: '시나리오 저장',
      runLabel: '현재 시나리오 실행',
      stopLabel: '현재 시나리오 중지',
      saveTitle: '시나리오 저장 (Ctrl+S) • {status}',
      saveStatuses: {
        modified: '저장되지 않은 변경',
        saving: '저장 중',
        saved: '저장됨',
      },
    },
    liveCapture: {
      title: '실시간 SIP/RTP 캡처', start: '캡처 시작', stop: '캡처 중지',
      idle: '준비', connecting: '연결 중…', running: '캡처 중', stopping: '중지 중…',
      total: '패킷 {count}개', omitted: '제외된 항목 {count}건',
      omittedHint: '표시 한도를 넘긴 이전 SIP 메시지나 무시한 항목입니다. 네트워크 패킷 손실이 아닙니다.',
      server: '원격 서버', host: 'SSH 호스트', port: 'SSH 포트', user: 'SSH 사용자', interface: '인터페이스',
      access: '허가받은 서버를 known_hosts에 등록하세요. SSH 키나 에이전트와 tshark 캡처 권한이 필요합니다. 비밀번호나 sudo 입력은 지원하지 않습니다.',
      scope: '캡처 필터', address: '대상 IP', sipPort: 'SIP 포트', duration: '캡처 시간(초)', rtpStart: 'RTP 시작 포트', rtpEnd: 'RTP 끝 포트',
      privacy: 'TeleFlow는 SIP/SDP 메타데이터(UDP/TCP, TLS 제외)와 RTP 통계만 로컬 메모리에 보관합니다. 원격 tshark는 패킷 원문을 임시 파일에 쓸 수 있습니다. 비정상 종료 후 남은 파일을 확인하세요.',
      limits: '최근 SIP 메시지 500건과 처음 감지한 RTP 스트림 256개까지 표시합니다.',
      closeHint: '이 창을 닫으면 캡처가 중지됩니다.', restored: '진행 중인 캡처에 다시 연결했습니다.',
      invalidHost: 'SSH 호스트 이름, 별칭 또는 IP 주소를 입력하세요.', invalidUser: '호스트를 제외한 SSH 사용자 이름만 입력하세요.',
      invalidInterface: 'eth0, lo 같은 인터페이스 이름을 입력하세요.', invalidAddress: '접두사나 영역 ID 없이 IPv4 또는 IPv6 주소 하나를 입력하세요.',
      invalidPort: '포트는 1~65535 사이로 입력하세요.', invalidRange: 'RTP 시작 포트는 끝 포트보다 클 수 없습니다.',
      overlap: 'SIP 포트는 RTP 범위 밖으로 지정하세요.', invalidDuration: '캡처 시간은 10~600초 사이로 입력하세요.',
      sip: 'SIP 메시지 흐름', rtp: 'RTP 스트림', filter: 'Call-ID로 필터링', exact: '완전 일치', clearFilter: '필터 해제',
      emptySip: '캡처된 SIP 메시지가 없습니다.', noMatch: '이 Call-ID와 일치하는 메시지가 없습니다.', emptyRtp: '캡처된 RTP 스트림이 없습니다.',
      noLinkedRtp: '이 Call-ID에 연결된 RTP 스트림이 없습니다. 필터를 해제하면 전체 스트림을 볼 수 있습니다.',
      unlinked: '미연결', ambiguous: '연결 불명확', loss: '손실률', jitter: '지터',
      qualityHint: '손실률과 지터는 방향과 SSRC별로 모든 페이로드 유형을 포함해 계산합니다.',
      diagnostics: '통화 진단', diagnosticsHint: '이 캡처 지점에서 관찰한 현상입니다. 원인은 별도로 확인하세요.',
      expectedAck: '예상 ACK 방향', observedRtp: '관측된 RTP 방향',
      missingAck: 'ACK 미감지', missingAckEvidence: 'INVITE {code} 응답(CSeq {cseq}) 후 {elapsedMs}ms 동안 ACK 미감지',
      missingAckCheck: 'ACK 전송 경로와 Contact 헤더를 확인하세요.',
      oneWayRtp: '단방향 RTP', oneWayEvidence: '{elapsedMs}ms 동안 한 방향에서만 패킷 {packets}개 관측',
      oneWayCheck: 'NAT, 방화벽, 통화 보류, VAD, 단방향 캡처 여부를 확인하세요.',
      highLoss: '높은 RTP 손실률', highLossEvidence: 'SSRC {ssrc} · 예상 패킷 {expected}개 중 {lost}개 누락({loss})',
      highLossCheck: '네트워크 손실과 캡처 중 패킷 누락을 구분해 확인하세요.',
      source: '출발지', destination: '목적지', endpoint: '엔드포인트',
      packets: '패킷 수', bytes: '프레임 바이트', lastSequence: '마지막 시퀀스', lastAt: '마지막 감지',
    },
    runLogs: {
      title: '실행 로그', close: '실행 로그 닫기', runs: '저장된 실행', back: '실행 목록으로',
      failedOnly: '실패만', pinnedOnly: '보관만', issuesOnly: '경고·오류만',
      filters: '상세 필터', resetFilters: '필터 초기화', filteredEmpty: '조건에 맞는 실행이 없습니다.',
      pinned: '보관됨', problemsFound: '문제 {count}건', noMessage: '기록된 메시지 없음',
      metrics: '지표', emptyMetrics: '저장된 지표가 없습니다.', poolLoad: '풀 부하',
      rtpLoss: 'RTP 손실률 (%)', rtpJitter: 'RTP 지터 (ms)', rtpMos: 'RTP MOS',
      latest: '최근', overall: '전체', minimumMos: '최소 MOS', receivedPackets: '수신 패킷', lostPackets: '손실 패킷',
      allCallSearch: '모든 실행의 통화 검색', allCallPlaceholder: '번호, IP, 포트 또는 Call-ID',
      callSearchHint: '2자 이상 입력하면 통화와 REGISTER 메시지를 찾습니다. IP:포트로도 검색할 수 있습니다.',
      emptyCallSearch: '조건에 맞는 통화나 등록 기록이 없습니다.', loadMore: '더 보기',
      compare: '비교', compareLadders: 'SIP 래더 비교', baseRun: '기준 실행', otherRun: '비교 실행',
      changedOnly: '변경된 통화만', changed: '변경', comparisonCount: '{total}건 중 {changed}건 변경',
      comparisonTruncated: '조건에 맞는 통화 쌍 중 일부만 표시합니다.', stepsTruncated: '이 통화는 SIP 단계가 표시된 것보다 많습니다. 비교는 전체 래더로 했고, 목록에는 앞부분과 처음 달라진 단계까지만 보입니다.', missingCall: '이 실행에 일치하는 통화가 없습니다',
      noComparisonRuns: '같은 시나리오의 다른 실행이 없습니다.', emptyComparison: '조건에 맞는 통화 쌍이 없습니다.',
      outcome: '실행 결과', all: '전체', currentScenario: '현재 시나리오만',
      running: '실행 중', completed: '완료', failed: '실패', stopped: '중지',
      run: '실행', test: '테스트', suite: '스위트', cli: 'CLI',
      events: '이벤트 {count}건', dropped: '{count}건 저장 안 됨', duration: '실행 시간',
      moreRuns: '이전 실행 더 보기', moreEvents: '로그 더 보기', previous: '이전 페이지',
      emptyRuns: '저장된 실행이 없습니다.', emptyEvents: '조건에 맞는 로그가 없습니다.', emptySip: '이 페이지에 SIP 메시지가 없습니다.',
      selectRun: '로그를 확인할 실행을 선택하세요.', loading: '불러오는 중…', retry: '다시 시도',
      logs: '로그', sip: 'SIP', register: 'REGISTER', level: '레벨', source: '출처', instance: '인스턴스',
      callId: 'Call-ID', sipCallId: 'SIP Call-ID', search: '로그 검색', time: '시간', message: '메시지',
      export: '실행 내보내기', exported: '{path}에 실행을 내보냈습니다', delete: '실행 삭제',
      deleteConfirm: '이 실행의 로그와 녹취 파일을 모두 삭제할까요? 되돌릴 수 없습니다.',
      pin: '실행 보관', unpin: '실행 보관 해제', pinSelected: '선택한 실행 보관', unpinSelected: '선택한 실행 보관 해제',
      copy: 'SIP 원문 복사', copied: 'SIP 원문을 복사했습니다', rawUnavailable: 'SIP 원문이 없습니다',
      storageUnavailable: '로그 데이터베이스를 열 수 없어 실행 로그를 쓸 수 없습니다. 테스트는 실행되지만 로그는 저장되지 않습니다. logs.db를 고치거나 지운 뒤 TeleFlow를 다시 시작하세요.',
      calls: '통화', callResult: '통화 결과', passed: '통과', incomplete: '미완료',
      callSearch: 'Call-ID 또는 번호 검색', moreCalls: '통화 더 보기', emptyCalls: '조건에 맞는 통화가 없습니다.',
      callsPending: '실행이 끝나면 통화 목록을 볼 수 있습니다.', endpoints: '발신 → 수신',
      finalCode: '최종 코드', reason: '사유', messageCount: '메시지 수', problemCount: '문제 수',
      notFound: '저장된 실행을 찾을 수 없습니다. 삭제되었거나 저장되지 않은 실행입니다.',
      openRun: '실행 로그 열기', openCall: '실행 로그에서 열기',
      usage: '저장 공간 사용량', runCount: '실행 {count}건', pinnedCount: '보관 {count}건',
      retentionDays: '보존 기간(일)', maxSizeGB: '최대 크기(GB)', storeRaw: 'SIP 원문 저장',
      saveRetention: '보존 설정 저장', retentionSaved: '보존 설정을 저장했습니다',
      clearAll: '모든 실행 로그 삭제', clearConfirm: '보관된 실행을 포함해 로그와 녹취 파일을 모두 삭제할까요? 실행 중인 항목은 유지됩니다. 되돌릴 수 없습니다.',
      recordings: '통화 녹취', recordingDays: '녹취 보존 기간(일)',
      recordingRetentionHint: '0이면 실행 로그와 함께 삭제합니다. 기간을 지정하면 보관 표시한 통화의 녹취도 만료됩니다. 저장 즉시 적용됩니다.',
      logDirectory: '로그 저장 위치',
      logDirectoryHint: '로그 데이터베이스와 통화 녹취를 저장할 폴더입니다. 변경하면 새 폴더의 로그로 작업 공간을 다시 엽니다.',
      logDirectoryChoose: '폴더 선택',
      logDirectoryReset: '기본 위치 사용',
      logDirectorySaving: '로그 저장 위치를 변경하는 중…',
      logDirectoryFailed: '로그 저장 위치를 변경하지 못했습니다. 폴더 권한을 확인하고 다시 시도하세요.',
      deleteRecording: '녹취 삭제', deleteRecordingConfirm: '이 WAV 파일을 삭제할까요? SIP 메시지와 다른 녹취는 남습니다.',
      noRecording: '녹취 파일이 없거나 열 수 없습니다.',
    },
    scenarioTest: {
      title: 'SIP 테스트',
      description: '시나리오를 실행하고 SIP 시그널링을 검증합니다.',
      expectations: '기대하는 SIP 응답',
      loadingDefaults: '점검 규칙을 불러오는 중…',
      defaultsUnavailable: '기본 점검 규칙을 불러오지 못했습니다. 규칙을 직접 입력할 수 있습니다.',
      syntax: '한 줄에 규칙을 하나씩 입력하세요. REGISTER=200 같은 응답 규칙은 실행 중 한 번 이상 충족해야 합니다.',
      callSyntax: 'CALL은 첫 INVITE의 방향(TX: 발신, RX: 수신)이 일치하는 SIP 레그마다 단계의 순서를 검증합니다. <= 뒤에 적은 시간은 직전 단계부터 측정합니다.',
      earlyMediaSyntax: '183 응답의 SDP에 활성 PCMU 오디오가 있어야 합니다. EARLY-RTP는 통화 연결 전 RTP 수신을, EARLY-AUDIO=PCMU는 무음이 아닌 G.711 샘플 수신을 확인합니다.',
      callAudioSyntax: 'RX AUDIO는 최초 응답과 ACK 이후 한 수신 구간에서 비무음 G.711 패킷이 3개 이상이어야 통과합니다. 음원 재생 또는 타임아웃에 수신 RTP 측정을 켜세요. 양쪽 수신을 확인하려면 LINK … AUDIO를 쓰세요.',
      callAudioSamples: '수신 오디오 표본',
      prackSyntax: 'PRACK의 RX와 TX는 선택한 인스턴스에서 본 INVITE 임시 응답의 방향입니다. RX는 수신, TX는 발신입니다. ON으로 인스턴스 이름이나 노드 ID를 지정할 수 있습니다. <=를 붙이면 임시 응답부터 PRACK 최종 응답까지의 시간을 제한합니다.',
      prackSetup: 'PRACK 규칙을 추가하면 이 테스트 실행의 최초 INVITE에서 100rel 지원이 켜집니다. 같은 초기 다이얼로그에서 PRACK의 RAck가 INVITE 트랜잭션과 일치하고 그 PRACK에 2xx 응답이 오는지 검증합니다. Ringing 단계에서 얼리 미디어 파일을 비워 두면 180, 파일을 지정하면 183을 보냅니다.',
      sessionSyntax: 'SESSION은 세션 타이머 협상과 갱신을 확인합니다. TX(발신)와 RX(수신)는 최초 INVITE의 방향입니다. ON으로 인스턴스 이름이나 노드 ID를 지정하세요. 기본값은 UPDATE 또는 re-INVITE 1회입니다. REFRESH UPDATE 또는 REFRESH INVITE로 방식을 선택하고 CYCLES로 1~16회를 지정할 수 있습니다. 대신 EXPIRES를 붙이면 갱신 없이 만료된 통화를 BYE로 종료하는지 확인합니다.',
      sessionRetrySetup: '상대가 실제로 422를 응답할 때만 RETRY422를 붙이세요. 재시도 INVITE가 상대의 Min-SE를 충족하는지 확인합니다.',
      sessionSetup: 'Timeout 또는 Disconnected 단계에서 통화를 유지하세요. CLI에서는 --timeout을 늘리세요. Session-Expires의 최솟값은 90초입니다. 이때 TeleFlow가 갱신을 맡으면 첫 자동 갱신은 약 45초 뒤에 이루어집니다. EXPIRES를 쓸 때는 직접 끊지 말고 만료로 인한 BYE를 기다리세요.',
      linkSyntax: 'LINK는 노드 ID 또는 인스턴스 이름으로 발신 INVITE와 수신 INVITE를 짝짓습니다. TO를 지정하면 Request-URI의 사용자 값을 검증합니다. 오디오 옵션 앞의 <=는 두 INVITE 사이의 시간을 제한합니다.',
      linkCorrelation: 'PBX가 X-TeleFlow-Correlation-ID를 수신 INVITE에 전달하면 TOKEN, Call-ID를 보존하면 CALL-ID, 고유한 숫자 SIP From 사용자 값을 보존하면 ANI를 사용하세요. 일치하는 레그가 없거나 여러 개면 실패하며, 다른 방식으로 재시도하지 않습니다.',
      linkAudioSyntax: 'AUDIO는 통화가 연결된 뒤 양쪽 레그가 각각 한 수신 측정 구간에서 무음이 아닌 G.711 RTP 패킷을 3개 이상 받았는지 확인합니다. WHERE와 함께 쓰려면 AUDIO를 먼저 적으세요.',
      linkAudioSetup: '발신 측 Connected와 착신 측 Answer 뒤에 Play Audio 또는 Timeout을 배치하고, 양쪽에서 Measure inbound RTP를 켜세요. 양방향으로 소리를 보내려면 양쪽 Play Audio에 파일을 지정하고 재생 시간대가 겹치도록 설정하세요. 오디오 유무만 확인하며 음성 내용이나 에코 일치는 검증하지 않습니다.',
      linkResumeSyntax: '보류 후 통화를 재개했을 때 양쪽 레그에 새로 수신된 오디오를 확인하려면 AUDIO 대신 RESUME-AUDIO를 사용하세요. RESUME-AUDIO 뒤에 <=를 붙이면 각 레그에서 로컬 재개 ACK부터 비무음 G.711 패킷을 세 번째로 수신하기까지의 시간을 제한합니다. 이 한도는 INVITE 시간 제한과 별개입니다.',
      linkResumeSetup: '한쪽에서 Hold와 Retrieve를 실행하고 반대쪽에서는 Retrieved를 기다리세요. 통화를 재개한 뒤에만 양쪽에서 파일을 지정한 Play Audio를 실행하고 수신 RTP 측정을 켜세요. 양쪽 재생 시간대는 겹치게 설정하세요.',
      linkNatSyntax: 'AUDIO 대신 NAT를 쓰면 착신 측의 UDP REGISTER 2xx 응답과 Via 주소 변환, 연결된 양쪽 레그의 INVITE 2xx 및 ACK, 양방향 G.711 오디오를 확인합니다. 발신 전에 착신 측을 등록하고 양쪽 레그에서 수신 RTP를 측정하세요. WHERE를 함께 쓰면 NAT를 앞에 놓으세요.',
      linkRoutingSyntax: 'LINK 규칙의 맨 끝에 WHERE를 붙이고 조건은 세미콜론으로 구분하세요. TX는 발신 측이 보낸 최초 INVITE를, RX는 수신 측이 받은 최초 INVITE를 확인합니다. 짝지은 두 INVITE에서 모든 조건을 충족해야 합니다.',
      linkRoutingFields: 'REQUEST-URI, FROM, P-ASSERTED-IDENTITY, HISTORY-INFO, DIVERSION은 URI의 사용자 값을, PRIVACY는 토큰을 사용합니다. 기대하는 사용자 값이나 토큰에 따옴표를 붙이지 마세요.',
      linkRoutingOperators: '= 값은 해석한 값이 모두 지정한 값과 같아야 하고, HAS 값은 정확히 일치하는 값이 하나 이상 있어야 합니다. FIRST 값은 HISTORY-INFO 또는 DIVERSION의 첫 항목을 확인합니다. PRESENT와 ABSENT 뒤에는 값을 적지 않으며, 판단하려면 관찰 데이터가 필요합니다. RX 필드명 SAME은 RX와 TX에서 같은 필드를 해석한 값끼리 비교합니다.',
      transferSyntax: 'TRANSFER는 세 인스턴스 이름과 전환할 번호를 모두 명시해야 합니다. Peer와 Target의 실제 연결, 양방향 G.711 오디오, 이전 통화의 BYE 종료 여부를 검증합니다.',
      transferSetup: '통화 중에 Transferor에서 BlindTransfer 또는 MuteTransfer를 실행하세요. Peer는 원래 통화에서 Transferred를 기다리고, Target은 새 INVITE에 Answer로 응답합니다. Peer와 Target 모두 Play Audio에 파일을 지정하고 Measure inbound RTP를 켠 뒤, 재생 시간대가 겹치도록 설정하세요.',
      ringGroupSyntax: 'RINGGROUP은 한 발신 통화가 지정한 착신 인스턴스에만 빠짐없이 전달되는지 확인합니다. BY TOKEN, BY CALL-ID, BY ANI는 LINK와 같은 방식으로 매칭합니다. 응답할 브랜치 외에 착신 브랜치마다 WITH를 하나씩 추가하세요.',
      ringGroupTiming: '모든 브랜치는 지정된 응답 브랜치의 2xx보다 먼저 180 Ringing을 보내야 합니다. 규칙 끝에 <=를 붙이면 브랜치가 보낸 첫 180 Ringing과 마지막 180 Ringing 사이의 시간을 제한합니다.',
      ringGroupSetup: '발신 인스턴스 하나에서 MakeCall로 링 그룹에 전화하세요. 규칙에 착신 인스턴스 이름을 적고 TO 뒤에 기대하는 Request-URI 사용자 값을 지정하세요. 모든 착신 인스턴스에서 Incoming을 Ringing에 연결하세요. 모두 울린 뒤 지정된 브랜치만 Answer를 실행하고 나머지는 Disconnected를 기다리세요.',
      ringGroupLateSetup: '늦은 응답을 테스트하려면 지정된 브랜치 다음에 다른 브랜치도 Answer를 실행하세요. PBX가 해당 브랜치에 ACK를 보내고 BYE로 종료할 때까지 실행을 유지하세요. 착신 측에서 직접 끊거나 실행 종료 시 자동 정리에 의존하지 마세요.',
      gates: '지표 기준 (선택)',
      calls: '응답 / 발신 시도',
      samples: '응답시간 표본',
      noSamples: '측정값 없음',
      loadProfile: '부하 설정',
      pool: 'Pool',
      concurrent: '동시 통화',
      total: '총 통화',
      noPool: '연결된 Pool이 없습니다. 부하 테스트에는 Phone Pool 또는 Trunk Pool을 연결하세요.',
      editPool: '캔버스에 연결된 Pool 노드의 설정을 그대로 사용합니다.',
      liveLoad: '실시간 부하',
      waitingForPool: 'Pool이 시작되기를 기다리는 중입니다.',
      liveLimits: '실시간 부하 조절',
      concurrentLimit: '동시 통화 수',
      applyLoad: '부하 적용',
      loadApplied: '부하 적용 완료',
      applyingLoad: '적용 중…',
      runOnly: '이번 실행에만 적용합니다. 저장한 설정은 바뀌지 않습니다.',
      drainLoad: '진행 중인 통화는 유지하고, 빈자리가 생기면 발신합니다.',
      loadRange: '정수로 입력하세요. CPS 1~{rate}, 동시 통화 1~{slots}.',
      measuredCps: '실측 CPS',
      targetCps: '설정 CPS',
      activeSlots: '사용 중인 Pool 슬롯',
      peakSlots: '최대',
      failedRuns: '실패한 Pool 실행',
      totalStarted: '시작',
      plannedPoolRuns: '계획',
      finalPoolOutcomes: '최종 Pool 실행 결과',
      poolOutcomes: { succeeded: '성공', failed: '실패', timedOut: '시간 초과', canceled: '취소', notStarted: '미시작' },
      samplingLoad: '실행 중인 Pool에서 1초마다 표본을 수집합니다. CPS는 초당 시작한 Pool 실행 수입니다.',
      finalLoad: '최종 표본',
      testView: '설정',
      monitor: '실시간 모니터',
      backToCanvas: '캔버스로 돌아가기',
      ready: '준비',
      sipTrace: 'SIP 추적',
      callIdSearch: 'Call-ID로 검색',
      noSipTrace: 'SIP 메시지를 기다리는 중입니다.',
      noMatchingCalls: '보관된 통화 중 일치하는 Call-ID가 없습니다.',
      exportReport: 'HTML 보고서 저장',
      reportSaved: 'HTML 보고서를 저장했습니다.',
      exportCIBundle: 'CI 번들 내보내기',
      ciBundleSaved: 'CI 번들을 저장했습니다.',
      ciBundleHint: 'SIP 인증 비밀번호, 개인 키, 로컬 파일은 포함하지 않습니다. DTMF에 입력한 IVR PIN 등 민감한 테스트 값이 남을 수 있으니 커밋 전에 JSON을 확인하세요.',
      historyTitle: '이력',
      historyLoading: '저장된 테스트를 불러오는 중…',
      historyEmpty: '저장된 실행이 없습니다. 테스트를 실행하면 이력이 시작됩니다.',
      historyError: '테스트 이력을 불러오지 못했습니다.',
      historySaveError: '테스트는 끝났지만 결과를 저장하지 못했습니다',
      historyRetry: '다시 시도',
      baselineRun: '기준 실행',
      currentRun: '선택 실행',
      noBaseline: '비교할 이전 실행 없음',
      olderRuns: '이전 실행 더 보기',
      historyAttempts: '발신 시도',
      historySIPProblems: 'SIP/SDP 문제',
      historyDuration: '실행 시간',
      historyChanged: '시나리오 또는 테스트 조건이 달라졌습니다. 결과 차이를 해석할 때 참고하세요.',
      historyCompare: '실행 결과 비교',
      historyMissingRun: '선택한 실행을 더 이상 볼 수 없습니다.',
      historyPinnedRun: '고정 기준선 · #{id}',
      historyNoPin: '고정 기준선 없음',
      historyUsingPin: '고정한 통과 실행을 기준으로 비교합니다.',
      historyNotUsingPin: '현재 화면은 고정 실행과 비교하고 있지 않습니다.',
      historyPinHint: '통과 실행을 선택해 이 시나리오의 기준선으로 고정하세요.',
      historyPinAction: '선택 실행을 기준선으로 고정',
      historyUnpinAction: '기준선 고정 해제',
      historyPinError: '기준선을 저장하지 못했습니다. 다시 시도하세요.',
      historyMetric: '지표',
      historyChange: '변화',
      historyRules: '검증 조건과 지표 기준',
      signaling: 'SIP 시그널링',
      mediaQuality: '수신 RTP · G.711',
      noMediaWindow: '측정 구간이 없습니다. Timeout 또는 Play Audio에서 수신 RTP 측정을 켜세요.',
      noMediaPackets: '수신한 G.711 패킷이 없습니다.',
      packets: '수신 / 손실 패킷',
      loss: '패킷 손실',
      jitter: '최대 지터',
      mos: '추정 MOS (손실 기반)',
      rtpCoverage: '측정 가능 / 시도 구간',
      run: '테스트 실행',
      stop: '테스트 중지',
      running: 'SIP 테스트 실행 중…',
      result: '테스트 결과',
      passed: '통과',
      failed: '실패',
      stopped: '중지됨',
      notMet: '미충족',
      callChecks: '통화 검증',
      callPassCount: '통과한 통화 {passed} / {total}',
      callInstance: '인스턴스',
      callExpected: '기대 단계',
      callObserved: '관찰된 단계',
      callElapsed: '경과 시간',
      callLimit: '제한 시간',
      prackSamples: 'PRACK 표본',
      prackProvisional: '임시 응답',
      prackExpectedProvisional: '기대하는 임시 응답',
      prackResponse: 'PRACK 응답',
      prackRetransmissions: '임시 응답 재전송 횟수',
      prackStatus: {
        acknowledged: 'PRACK 확인 완료',
        'not-reliable': '신뢰성 없는 임시 응답',
        'invalid-rseq': '잘못되었거나 누락된 RSeq',
        'missing-prack': 'PRACK을 관찰하지 못함',
        'invalid-rack': 'RAck 불일치',
        'missing-response': 'PRACK 응답을 관찰하지 못함',
        rejected: 'PRACK 거절됨',
        late: 'PRACK 확인 시간 초과',
        'unavailable-timing': 'PRACK 경과 시간을 확인할 수 없음',
        'out-of-order': '시그널링 순서 불일치',
        'not-negotiated': '100rel 협상되지 않음',
        'missing-provisional': '임시 응답을 관찰하지 못함',
      },
      sessionSamples: '세션 타이머 표본',
      sessionRefreshSamples: '갱신 표본',
      sessionInitialInvite: '최초 INVITE',
      sessionInitialExpires: '최초 Session-Expires',
      sessionInitialRefresher: '최초 갱신 주체',
      sessionLocalRefresher: '로컬 ({role})',
      sessionPeerRefresher: '상대 ({role})',
      sessionRejects: '422 응답 횟수',
      sessionCycles: '완료된 갱신 횟수',
      sessionExpiry: '세션 만료',
      sessionExpiryObserved: '관찰됨',
      sessionExpiryNotObserved: '관찰되지 않음',
      sessionByeResponse: 'BYE 응답',
      sessionByeElapsed: '만료 BYE까지 경과 시간',
      sessionRefreshRequest: '갱신 요청',
      sessionRefreshResponse: '최종 응답',
      sessionRefreshElapsed: '갱신 경과 시간',
      sessionRefreshDeadline: '갱신 기한',
      sessionRefreshExpires: '갱신 Session-Expires',
      sessionRefresher: '갱신 주체',
      sessionStatus: {
        refreshed: '세션 갱신됨',
        expired: '세션 만료됨',
        'not-negotiated': '세션 타이머 협상되지 않음',
        'invalid-negotiation': '잘못된 세션 타이머 협상',
        'not-acked': '최초 INVITE의 ACK 미관찰',
        'missing-refresh': '갱신 미관찰',
        'wrong-refresher': '갱신을 보낸 주체가 다름',
        'wrong-method': '갱신 방식이 다름',
        rejected: '갱신 거절됨',
        late: '갱신 기한 초과',
        'not-renewed': '세션 타이머가 연장되지 않음',
        'missing-expiry': '만료 BYE 미관찰',
        'unexpected-refresh': '예상치 못한 갱신',
        'invalid-422': '잘못된 422 재시도',
        'missing-422': '422 응답 미관찰',
        'ambiguous-dialog': 'SIP 다이얼로그를 특정할 수 없음',
        'unavailable-timing': '세션 경과 시간을 확인할 수 없음',
        'missing-response': '최종 응답 미관찰',
        'missing-ack': '갱신 INVITE의 ACK 미관찰',
      },
      linkSamples: '통화 연결 표본',
      linkOutbound: '발신 레그',
      linkInbound: '수신 레그',
      linkTarget: 'Request-URI 사용자',
      linkRoutingChecks: '라우팅 및 헤더 검증',
      linkRoutingExpected: '기대값',
      linkRoutingObserved: '{direction} 관찰값',
      linkRoutingCompared: '비교 기준(TX)',
      linkRoutingStatus: {
        matched: '조건 충족',
        missing: '필드 없음',
        malformed: '필드 형식 오류',
        unavailable: '관찰 데이터 미수집',
        mismatch: '값 불일치',
        unexpected: '예상과 달리 필드 있음',
      },
      linkAudioOutbound: '발신 측 오디오 수신',
      linkAudioInbound: '착신 측 오디오 수신',
      linkAudioCounts: '{status} · 측정 구간 {windows}개 · 오디오가 가장 많이 감지된 구간: 비무음 {nonSilent}개 / 오디오 패킷 {audio}개',
      linkAudioStatus: {
        audible: '오디오 감지',
        silent: '무음',
        'no-rtp': 'RTP 없음',
        'not-measured': '측정하지 않음',
        'insufficient-audio': '오디오 부족',
        'unsupported-codec': '지원하지 않는 코덱',
      },
      linkResumeOutbound: '발신 측 오디오 복구',
      linkResumeInbound: '착신 측 오디오 복구',
      linkPostResumeAudioOutbound: '재개 후 발신 측 오디오 수신',
      linkPostResumeAudioInbound: '재개 후 착신 측 오디오 수신',
      linkResumeHoldSDP: '보류 SDP (제안 / 응답)',
      linkResumeSDP: '재개 SDP (제안 / 응답)',
      linkResumeElapsed: '로컬 재개 ACK부터 세 번째 비무음 패킷 수신까지',
      linkResumeLimit: '복구 제한 시간',
      linkResumeStatus: {
        'not-held': '보류 미확인',
        'not-resumed': '재개 미확인',
        'ambiguous-dialog': 'SIP 다이얼로그를 특정할 수 없음',
        unmeasured: '재개 후 오디오를 측정하지 않음',
        'audio-failed': '오디오 복구 실패',
        late: '제한 시간 초과 후 복구',
        recovered: '복구됨',
        'unavailable-timing': '복구 시간을 확인할 수 없음',
      },
      natSamples: 'NAT 표본',
      natReceiver: '착신 측',
      natRegistration: '착신 측 REGISTER',
      natLocalSocket: '로컬 UDP 소켓',
      natMappedAddress: '매핑된 주소',
      natNotObserved: '관찰되지 않음',
      natExpectedSource: '기대 RTP 송신 주소',
      natUnexpectedSource: '예상과 다른 RTP 송신 주소',
      natUnexpectedPackets: '예상과 다른 주소의 RTP 패킷',
      natStatus: {
        'missing-attempt': '발신 INVITE 미관찰',
        'not-registered': '착신 측 등록 미확인',
        'translation-unproven': 'NAT 주소 변환 미확인',
        'no-inbound-invite': '착신 INVITE 미관찰',
        'wrong-inbound': '착신 INVITE 불일치',
        unconfirmed: '양쪽 레그의 통화 연결 미확인',
        'audio-failed': '양방향 오디오 미확인',
        passed: 'NAT 및 양방향 오디오 확인',
      },
      natRegistrationStatus: {
        translated: '주소 변환 확인',
        unchanged: '주소가 바뀌지 않음',
        unobserved: '주소 변환 판정 불가',
      },
      transferSamples: '호 전환 표본',
      transferTransferor: '전환 요청 측',
      transferPeer: '원래 통화 상대',
      transferTarget: '전환 대상',
      transferNumber: '전환 번호',
      transferOriginalID: '원래 통화 Call-ID',
      transferConsultID: '협의 통화 Call-ID',
      transferPeerID: '상대 측 Call-ID',
      transferTargetID: '대상 측 Call-ID',
      transferRefer: 'REFER 수락 응답',
      transferNotify: '최종 NOTIFY sipfrag',
      transferConnection: '상대와 대상 연결',
      transferConfirmed: '양쪽 모두 확인됨',
      transferUnconfirmed: '확인되지 않음',
      transferNotObserved: '관찰되지 않음',
      transferPeerAudio: '상대 측 RTP 수신',
      transferTargetAudio: '대상 측 RTP 수신',
      transferOriginalCleanup: '원래 통화 BYE 종료',
      transferConsultCleanup: '협의 통화 BYE 종료',
      transferClosed: '종료됨',
      transferCloseUnconfirmed: '종료 확인 안 됨',
      ringGroupSamples: '링 그룹 표본',
      ringGroupBranches: '착신 브랜치',
      ringGroupCaller: '발신 인스턴스',
      ringGroupOutboundID: '발신 Call-ID',
      ringGroupConfirmation: '발신 측 연결 확인 (2xx / ACK)',
      ringGroupConfirmed: '확인됨',
      ringGroupUnconfirmed: '확인되지 않음',
      ringGroupSkew: '브랜치 간 벨 울림 시차',
      ringGroupLimit: '허용 시차',
      ringGroupUnmeasured: '측정값 없음',
      ringGroupExpectedWinner: '응답 지정 브랜치',
      ringGroupExpectedNumber: '기대 번호',
      ringGroupObservedNumber: '관찰된 번호',
      ringGroupRinging: '180 Ringing',
      ringGroupFinal: 'INVITE 최종 응답',
      ringGroupInviteAck: 'INVITE ACK',
      ringGroupCancel: 'CANCEL 응답',
      ringGroupBye: 'BYE 응답',
      ringGroupSeen: '관찰됨',
      ringGroupUnseen: '관찰되지 않음',
      ringGroupBranchStatus: {
        winner: '지정 브랜치 연결 확인',
        cancelled: '취소됨',
        'late-closed': '늦은 응답 후 종료됨',
        missing: '누락된 브랜치',
        unexpected: '지정하지 않은 브랜치',
        ambiguous: '브랜치를 특정할 수 없음',
        'wrong-target': 'Request-URI 사용자 불일치',
        'not-ringing': 'Ringing 미관찰',
        'not-answered': '응답하지 않음',
        'not-acked': 'ACK 미관찰',
        'cancel-incomplete': 'CANCEL 처리 미완료',
        'late-not-closed': '늦게 응답한 브랜치가 종료되지 않음',
        'out-of-order': '시그널링 순서 불일치',
        'not-terminated': '종료되지 않음',
      },
      observed: '관찰된 응답',
      noResponse: '응답 없음',
      noEvidence: '이 메서드에 해당하는 SIP 메시지가 없습니다.',
      sent: '발신',
      received: '수신',
      request: '요청',
      protocolTitle: 'SIP·SDP 규격 검사',
      protocolSummary: '메시지 {messages}개에서 {problems} ({kinds})',
      protocolProblemOne: '문제 1건',
      protocolProblemOther: '문제 {count}건',
      protocolKindOne: '1종류',
      protocolKindOther: '{count}종류',
      protocolClean: '검사한 메시지 {messages}개에서 SIP·SDP 문제를 찾지 못했습니다.',
      protocolHint: 'INVITE, ACK, BYE, CANCEL, REFER, NOTIFY, INFO, UPDATE, PRACK, REGISTER를 SIP·SDP·offer/answer 규칙으로 검사합니다. 같은 인스턴스·방향의 동일 재전송은 한 번만 세며, 루프백 통화는 양쪽에서 검사합니다. TCP/TLS 수신본은 재구성된 사본이라 wire 형식 검사를 생략합니다. 실패 기준은 problems<=0을 추가하세요.',
      protocolShowMessage: '메시지 보기',
      protocolShowRewritten: '메시지 보기 (재구성된 사본)',
      protocolKindsDropped: '표시하지 않은 문제 종류 {count}개',
    },
    flowEditor: {
      chooseStart: '첫 단말 선택',
      phoneStart: '내선 번호를 등록해 연결',
      trunkStart: '등록 없이 직접 연결',
      poolStart: 'UAC와 UAS는 독립적으로 동작합니다. PBX가 통화를 연결하므로 풀 사이에 선을 그을 필요가 없습니다.',
      noScenarioSelected: '선택된 시나리오가 없습니다. 먼저 시나리오를 만들거나 선택해 주세요.',
      createOrSelectScenarioFirst: '먼저 시나리오를 만들거나 선택해 주세요',
      saveSuccess: '시나리오를 저장했습니다',
      unableToSaveBeforeLeave: '편집기를 나가기 전에 현재 시나리오를 저장할 수 없습니다.',
      continueOnCallFailure: '통화 실패 후에도 계속 실행',
      continueOnCallFailureHint: '통화가 실패해도 시나리오를 중단하지 않고 계획된 Pool 실행을 이어갑니다. SIP 검사와 지표 기준은 그대로 적용됩니다.',
      errors: {
        saveFailed: '시나리오 저장 실패: {error}',
        stopFailed: '시나리오 중지 실패: {error}',
        startFailed: '시나리오 시작 실패: {error}',
        saveCurrentFailed: '현재 시나리오 저장 실패: {error}',
      },
      validation: {
        cycleTitle: '순환 연결 감지',
        cycleDescriptionOne: '노드 1개가 순환 연결에 포함되어 있습니다',
        cycleDescriptionMany: '노드 {count}개가 순환 연결에 포함되어 있습니다',
        isolatedTitle: '연결되지 않은 노드',
        isolatedDescriptionOne: '노드 1개가 {startSource}에 연결되어 있지 않습니다',
        isolatedDescriptionMany: '노드 {count}개가 {startSource}에 연결되어 있지 않습니다',
        instanceAssignmentTitle: '{startSource} 할당 누락',
        instanceAssignmentDescriptionOne: '노드 1개에 {startSource} 할당이 필요합니다',
        instanceAssignmentDescriptionMany: '노드 {count}개에 {startSource} 할당이 필요합니다',
        requiredFieldsTitle: '필수 입력값이 없습니다',
        requiredFieldsMultiple: '노드 {count}개에 필수 입력값이 없습니다. 첫 항목: {firstMessage}',
      },
    },
    appSidebar: {
      home: 'TeleFlow 홈',
      components: '컴포넌트',
      console: '콘솔',
      settings: '설정',
      navigateFailed: '화면 이동 실패: {error}',
    },
    valuesFile: {
      title: '값 파일 (CSV)',
      description: 'Pool의 각 통화가 다음 행을 사용합니다. 발신 번호, DTMF 숫자, 기대 숫자, 수신·착신 번호, Trunk Pool 발신 번호(ANI)에 {{열 이름}}을 쓰세요. 수신·착신 번호의 치환은 Pool의 동시 통화 수가 1일 때만 사용할 수 있습니다. 기대 숫자는 치환 후에도 DTMF 문자 하나여야 합니다. 5000000+1처럼 쓴 값은 같은 행을 다시 쓸 때마다 1씩 늘어납니다.',
      load: 'CSV 불러오기',
      replace: 'CSV 바꾸기',
      remove: '제거',
      summary: '{rows}행 · {columns}열',
      placeholders: '사용할 수 있는 이름',
      preview: '처음 몇 행',
      hidden: '숨김',
      eachRowOnce: '각 행을 한 번만 사용',
      eachRowOnceHint: 'MAX_CALL이 더 커도 마지막 행까지만 발신합니다.',
      tooLarge: '파일이 1 MB를 넘습니다.',
      invalid: '이 파일은 사용할 수 없습니다: {reason}',
    },
    webSocketServer: {
      title: 'WebSocket 서버',
      myNumber: '내 번호',
      peerNumber: '상대 번호',
      localPort: '로컬 포트',
      url: '단말 접속 주소',
      registrationHint: '시나리오 실행 후 30초 안에 이 컴퓨터에서 단말 한 대를 등록하세요. 별도 인증은 필요하지 않습니다.',
      registrationWindow: '등록 제한 30초',
      browser: '브라우저 SDP(WebRTC)',
      mediaHint: '브라우저와 PCMU로 직접 통화합니다. 일반 RTP를 쓰는 SIP 단말이라면 끄세요.',
      pemHint: '로컬 PEM 파일 경로를 입력하세요. 단말에서 127.0.0.1에 발급된 인증서를 신뢰해야 합니다.',
      waiting: '단말 등록 대기 중',
      registered: '단말 등록 완료',
      failed: '단말 등록 실패',
    },
    sipInstanceProperties: {
      basicInfoTitle: 'DN 설정',
      registerAuthLabel: '인증 사용',
      localEndpointTitle: '포트 설정',
      localEndpointModeLabel: '할당 방식',
      autoLocalEndpointLabel: '자동',
      manualLocalEndpointLabel: '수동',
      localPortLabel: '포트',
      connectionTitle: 'PBX 설정',
      sipSettingsLabel: 'PBX 설정',
      sipSettingsPlaceholder: 'PBX를 선택하세요.',
      noSipInstanceHint: 'PBX 설정에서 서버를 먼저 추가하세요.',
      codecsTitle: '코덱 우선순위',
    },
  },
} satisfies Record<AppLocale, {
  workspace: (typeof workspace)[AppLocale];
  pcapImport: (typeof pcapImport)[AppLocale];
  monitor: (typeof monitor)[AppLocale];
  consoleInspector: (typeof consoleInspector)[AppLocale];
  pbxConnection: typeof pbxConnectionEn | typeof pbxConnectionKo;
  audioSource: (typeof audioSource)[AppLocale];
  poolRole: (typeof poolRoleMessages)[AppLocale];
  nextNode: (typeof nextNodeMessages)[AppLocale];
  pendingCall: (typeof pendingCall)[AppLocale];
  sipHeaders: (typeof sipHeaders)[AppLocale];
  failureDiagnosis: (typeof failureDiagnosis)[AppLocale];
  firstCall: Record<
    'title' | 'guide' | 'intro' | 'ready' | 'signal' | 'audio' | 'audioHint' | 'audioCounts' | 'run' |
    'running' | 'busy' | 'passed' | 'failed' | 'signalFailed' | 'audioFailed' | 'couldNotRun' | 'stopped' |
    'retry' | 'stopFailed' | 'notSaved' | 'open' | 'next' | 'exportError', string
  >;
  settingsModal: {
    title: string;
    description: string;
  };
  settingsGeneral: {
    themeTitle: string;
    themeDescription: string;
    themeLabel: string;
    languageTitle: string;
    languageDescription: string;
    languageLabel: string;
    pendingTitle: string;
    pendingDescription: string;
    themeOptions: Record<'system' | 'dark' | 'light', string>;
    languageOptions: Record<AppLocale, string>;
    updates: {
      title: string;
      description: string;
      check: string;
      checking: string;
      appVersion: string;
      autoUpdate: string;
      autoUpdateHint: string;
      statusIdle: string;
      statusChecking: string;
      statusCurrent: string;
      statusAvailable: string;
      statusDownloading: string;
      statusReady: string;
      statusError: string;
      download: string;
      restart: string;
      close: string;
      releaseNotes: string;
    };
  };
  settingsSip: {
    sectionTitle: string;
    addButton: string;
    pendingTitle: string;
    pendingDescription: string;
    addressPlaceholder: string;
    addressValidationMessage: string;
    endpointPlaceholder: string;
    endpointHint: string;
    security: PbxSettingsModalCopy['security'];
    nat: PbxSettingsModalCopy['nat'];
    addSuccess: string;
    addModal: Omit<PbxSettingsModalCopy, 'addressPlaceholder' | 'addressValidationMessage' | 'endpointPlaceholder' | 'endpointHint' | 'security' | 'nat'>;
    editModal: {
      title: string;
    };
    removeConfirm: string;
    unnamedInstance: string;
    removeSuccess: string;
    emptyState: string;
    deleteLabel: string;
    deleteTitle: string;
  };
  flowHome: {
    workspace: string;
    scenarios: string;
    dashboardTitle: string;
    latest: string;
    failures: string;
    summaryLabel: string;
    passed: string;
    failed: string;
    stopped: string;
    recentTests: string;
    recentScope: string;
    scenario: string;
    verdict: string;
    mos: string;
    pbxSettings: string;
    refresh: string;
    showAll: string;
    loadError: string;
    emptyTitle: string;
    emptyHint: string;
    emptyFilter: string;
  };
  scenarioTree: {
    createLabel: string;
    updatedAt: string;
    search: string;
    noMatches: string;
    filter: string;
    scopes: Record<'all' | 'favorites' | 'mine' | 'examples', string>;
    examples: Record<string, string>;
    favorite: string;
    emptyFavorites: string;
    resetFilters: string;
    suite: Record<
      'title' | 'description' | 'savedScenarios' | 'runOrder' | 'addHint' | 'results' | 'remove' | 'run' | 'stop' |
      'settings' | 'runLog' | 'emptyLog' | 'statusColumn' | 'logsColumn' |
      'starterChecks' | 'useStarterChecks' | 'starterHint' | 'localOnly' | 'membershipHint' | 'ruleHelp' |
      'enableScenario' | 'enableAll' | 'disableAll' | 'enabledCount' | 'noneEnabled' |
      'autoExpectations' |
      'close' | 'engineBusy' | 'missingChecks' | 'saveFailed' | 'stalePbx' | 'runFailed' | 'stopFailed' |
      'exportCI' | 'exporting' | 'exportFailed' | 'exportSaved' | 'exportCommand' | 'exportOutput' |
      'savedSuites' | 'newSuite' | 'suiteName' | 'saveSuite' | 'updateSuite' | 'suiteSaved' |
      'duplicateSuiteName' | 'loadSuitesFailed' | 'storeSuiteFailed' | 'unavailableScenario' | 'removeUnavailable' | 'runAgain' |
      'compareRuns' | 'suiteComparison' | 'backFromComparison' | 'scenarioColumn' | 'noSuiteRuns' | 'needAnotherRun' |
      'suiteConditionsChanged' | 'notInRun' | 'loadComparisonsFailed' | 'storeComparisonFailed' | 'chooseSuiteBaseline' | 'suiteReportFailed',
      string
    > & {
      phase: Record<'saving' | 'running' | 'stopping' | 'complete' | 'stopped', string>;
      states: Record<'queued' | 'running' | 'passed' | 'failed' | 'stopped' | 'error' | 'not-run', string>;
    };
    sortLabel: string;
    sortTitle: string;
    loading: string;
    emptyState: string;
    currentScenario: string;
    saveStatus: string;
    saveStatuses: Record<'modified' | 'saving' | 'saved', string>;
    sortOptions: Record<'nameAsc' | 'nameDesc' | 'updatedDesc' | 'updatedAsc' | 'createdDesc' | 'createdAsc', string>;
    createModal: ScenarioCreateModalCopy;
    renameModal: {
      title: string;
      description: string;
      confirmLabel: string;
    };
    deleteConfirm: string;
    actions: Record<'run' | 'stop' | 'rename' | 'delete', string>;
    errors: Record<'createFailed' | 'loadFailed' | 'renameFailed' | 'deleteFailed' | 'runFailed' | 'stopFailed' | 'requiredFieldsMissing', string>;
  };
  nodePalette: {
    search: string;
    close: string;
    empty: string;
    sections: Record<'instances' | 'commands' | 'events', string>;
  };
  canvasToolbar: {
    title: string;
    add: string;
    save: string;
    run: string;
    stop: string;
    saveLabel: string;
    runLabel: string;
    stopLabel: string;
    saveTitle: string;
    saveStatuses: Record<'modified' | 'saving' | 'saved', string>;
  };
  liveCapture: Record<
    'title' | 'start' | 'stop' | 'idle' | 'connecting' | 'running' | 'stopping' | 'total' | 'omitted' | 'omittedHint' |
    'server' | 'host' | 'port' | 'user' | 'interface' | 'access' | 'scope' | 'address' | 'sipPort' | 'duration' | 'rtpStart' | 'rtpEnd' |
    'privacy' | 'limits' | 'closeHint' | 'restored' | 'invalidHost' | 'invalidUser' | 'invalidInterface' | 'invalidAddress' |
    'invalidPort' | 'invalidRange' | 'overlap' | 'invalidDuration' | 'sip' | 'rtp' | 'filter' | 'exact' | 'clearFilter' |
    'emptySip' | 'noMatch' | 'emptyRtp' | 'noLinkedRtp' | 'unlinked' | 'ambiguous' | 'loss' | 'jitter' | 'qualityHint' |
    'diagnostics' | 'diagnosticsHint' | 'expectedAck' | 'observedRtp' | 'missingAck' | 'missingAckEvidence' | 'missingAckCheck' |
    'oneWayRtp' | 'oneWayEvidence' | 'oneWayCheck' | 'highLoss' | 'highLossEvidence' | 'highLossCheck' |
    'source' | 'destination' | 'endpoint' | 'packets' | 'bytes' | 'lastSequence' | 'lastAt', string
  >;
  runLogs: Record<
    'failedOnly' | 'pinnedOnly' | 'issuesOnly' | 'filters' | 'resetFilters' | 'filteredEmpty' | 'pinned' | 'problemsFound' | 'noMessage' |
    'metrics' | 'emptyMetrics' | 'poolLoad' | 'rtpLoss' | 'rtpJitter' | 'rtpMos' | 'latest' | 'overall' | 'minimumMos' | 'receivedPackets' | 'lostPackets' |
    'allCallSearch' | 'allCallPlaceholder' | 'callSearchHint' | 'emptyCallSearch' | 'loadMore' | 'compare' | 'compareLadders' | 'baseRun' | 'otherRun' | 'changedOnly' | 'changed' | 'comparisonCount' |
    'comparisonTruncated' | 'stepsTruncated' | 'missingCall' | 'noComparisonRuns' | 'emptyComparison' |
    'title' | 'close' | 'runs' | 'back' | 'outcome' | 'all' | 'currentScenario' |
    'running' | 'completed' | 'failed' | 'stopped' | 'run' | 'test' | 'suite' | 'cli' |
    'events' | 'dropped' | 'duration' | 'moreRuns' | 'moreEvents' | 'previous' |
    'emptyRuns' | 'emptyEvents' | 'emptySip' | 'selectRun' | 'loading' | 'retry' |
    'logs' | 'sip' | 'register' | 'level' | 'source' | 'instance' | 'callId' | 'sipCallId' | 'search' | 'time' | 'message' |
    'export' | 'exported' | 'delete' | 'deleteConfirm' | 'pin' | 'unpin' | 'pinSelected' | 'unpinSelected' |
    'copy' | 'copied' | 'rawUnavailable' | 'storageUnavailable' |
    'calls' | 'callResult' | 'passed' | 'incomplete' | 'callSearch' | 'moreCalls' | 'emptyCalls' | 'callsPending' |
    'endpoints' | 'finalCode' | 'reason' | 'messageCount' | 'problemCount' | 'notFound' | 'openRun' | 'openCall' |
    'usage' | 'runCount' | 'pinnedCount' | 'retentionDays' | 'maxSizeGB' | 'storeRaw' |
    'recordings' | 'recordingDays' | 'recordingRetentionHint' | 'deleteRecording' | 'deleteRecordingConfirm' | 'noRecording' |
    'logDirectory' | 'logDirectoryHint' | 'logDirectoryChoose' | 'logDirectoryReset' | 'logDirectorySaving' | 'logDirectoryFailed' |
    'saveRetention' | 'retentionSaved' | 'clearAll' | 'clearConfirm', string
  >;
  scenarioTest: Record<
    'title' | 'description' | 'expectations' | 'syntax' | 'run' | 'stop' | 'running' | 'result' |
    'loadingDefaults' | 'defaultsUnavailable' |
    'callSyntax' | 'earlyMediaSyntax' | 'callChecks' | 'callPassCount' | 'callInstance' | 'callExpected' | 'callObserved' | 'callElapsed' | 'callLimit' |
    'callAudioSyntax' | 'callAudioSamples' |
    'prackSyntax' | 'prackSetup' | 'prackSamples' | 'prackProvisional' | 'prackExpectedProvisional' | 'prackResponse' | 'prackRetransmissions' |
    'sessionSyntax' | 'sessionRetrySetup' | 'sessionSetup' | 'sessionSamples' | 'sessionRefreshSamples' |
    'sessionInitialInvite' | 'sessionInitialExpires' | 'sessionInitialRefresher' | 'sessionLocalRefresher' | 'sessionPeerRefresher' |
    'sessionRejects' | 'sessionCycles' | 'sessionExpiry' | 'sessionExpiryObserved' | 'sessionExpiryNotObserved' | 'sessionByeResponse' | 'sessionByeElapsed' |
    'sessionRefreshRequest' | 'sessionRefreshResponse' | 'sessionRefreshElapsed' | 'sessionRefreshDeadline' | 'sessionRefreshExpires' | 'sessionRefresher' |
    'linkSyntax' | 'linkCorrelation' | 'linkSamples' | 'linkOutbound' | 'linkInbound' | 'linkTarget' |
    'linkAudioSyntax' | 'linkAudioSetup' | 'linkAudioOutbound' | 'linkAudioInbound' | 'linkAudioCounts' |
    'linkResumeSyntax' | 'linkResumeSetup' | 'linkResumeOutbound' | 'linkResumeInbound' |
    'linkPostResumeAudioOutbound' | 'linkPostResumeAudioInbound' | 'linkResumeHoldSDP' | 'linkResumeSDP' | 'linkResumeElapsed' | 'linkResumeLimit' |
    'linkNatSyntax' | 'natSamples' | 'natReceiver' | 'natRegistration' | 'natLocalSocket' | 'natMappedAddress' | 'natNotObserved' |
    'natExpectedSource' | 'natUnexpectedSource' | 'natUnexpectedPackets' |
    'linkRoutingSyntax' | 'linkRoutingFields' | 'linkRoutingOperators' |
    'linkRoutingChecks' | 'linkRoutingExpected' | 'linkRoutingObserved' | 'linkRoutingCompared' |
    'transferSyntax' | 'transferSetup' | 'transferSamples' | 'transferTransferor' | 'transferPeer' | 'transferTarget' |
    'transferNumber' | 'transferOriginalID' | 'transferConsultID' | 'transferPeerID' | 'transferTargetID' |
    'transferRefer' | 'transferNotify' | 'transferConnection' | 'transferConfirmed' | 'transferUnconfirmed' | 'transferNotObserved' |
    'transferPeerAudio' | 'transferTargetAudio' | 'transferOriginalCleanup' | 'transferConsultCleanup' | 'transferClosed' | 'transferCloseUnconfirmed' |
    'ringGroupSyntax' | 'ringGroupTiming' | 'ringGroupSetup' | 'ringGroupLateSetup' | 'ringGroupSamples' | 'ringGroupBranches' |
    'ringGroupCaller' | 'ringGroupOutboundID' | 'ringGroupConfirmation' | 'ringGroupConfirmed' | 'ringGroupUnconfirmed' |
    'ringGroupSkew' | 'ringGroupLimit' | 'ringGroupUnmeasured' | 'ringGroupExpectedWinner' | 'ringGroupExpectedNumber' | 'ringGroupObservedNumber' |
    'ringGroupRinging' | 'ringGroupFinal' | 'ringGroupInviteAck' | 'ringGroupCancel' | 'ringGroupBye' | 'ringGroupSeen' | 'ringGroupUnseen' |
    'passed' | 'failed' | 'stopped' | 'notMet' | 'observed' | 'noResponse' | 'noEvidence' | 'sent' | 'received' | 'request' |
    'protocolTitle' | 'protocolSummary' | 'protocolProblemOne' | 'protocolProblemOther' | 'protocolKindOne' | 'protocolKindOther' |
    'protocolClean' | 'protocolHint' | 'protocolShowMessage' | 'protocolShowRewritten' | 'protocolKindsDropped' |
    'gates' | 'calls' | 'samples' | 'noSamples' | 'loadProfile' | 'pool' | 'concurrent' | 'total' |
    'noPool' | 'editPool' | 'signaling' | 'mediaQuality' | 'noMediaWindow' | 'noMediaPackets' |
    'packets' | 'loss' | 'jitter' | 'mos' | 'rtpCoverage' | 'liveLoad' | 'waitingForPool' |
    'liveLimits' | 'concurrentLimit' | 'applyLoad' | 'loadApplied' | 'applyingLoad' | 'runOnly' | 'drainLoad' | 'loadRange' |
    'measuredCps' | 'targetCps' | 'activeSlots' | 'peakSlots' | 'failedRuns' | 'totalStarted' | 'samplingLoad' | 'finalLoad' |
    'plannedPoolRuns' | 'finalPoolOutcomes' |
    'testView' | 'historyTitle' | 'historyLoading' | 'historyEmpty' | 'historyError' | 'historySaveError' | 'historyRetry' |
    'historyMissingRun' |
    'historyPinnedRun' | 'historyNoPin' | 'historyUsingPin' | 'historyNotUsingPin' | 'historyPinHint' |
    'historyPinAction' | 'historyUnpinAction' | 'historyPinError' |
    'monitor' | 'backToCanvas' | 'ready' | 'sipTrace' | 'callIdSearch' | 'noSipTrace' | 'noMatchingCalls' | 'exportReport' | 'reportSaved' |
    'baselineRun' | 'currentRun' | 'noBaseline' | 'olderRuns' | 'historyAttempts' | 'historyDuration' | 'historyChanged' |
    'historyCompare' | 'historyMetric' | 'historyChange' | 'historyRules' | 'historySIPProblems' |
    'exportCIBundle' | 'ciBundleSaved' | 'ciBundleHint',
    string
  > & {
    poolOutcomes: Record<'succeeded' | 'failed' | 'timedOut' | 'canceled' | 'notStarted', string>;
    linkAudioStatus: Record<'audible' | 'silent' | 'no-rtp' | 'not-measured' | 'insufficient-audio' | 'unsupported-codec', string>;
    linkResumeStatus: Record<'not-held' | 'not-resumed' | 'ambiguous-dialog' | 'unmeasured' | 'audio-failed' | 'late' | 'recovered' | 'unavailable-timing', string>;
    natStatus: Record<
      'missing-attempt' | 'not-registered' | 'translation-unproven' | 'no-inbound-invite' | 'wrong-inbound' |
      'unconfirmed' | 'audio-failed' | 'passed',
      string
    >;
    natRegistrationStatus: Record<'translated' | 'unchanged' | 'unobserved', string>;
    linkRoutingStatus: Record<'matched' | 'missing' | 'malformed' | 'unavailable' | 'mismatch' | 'unexpected', string>;
    prackStatus: Record<
      'acknowledged' | 'not-reliable' | 'invalid-rseq' | 'missing-prack' | 'invalid-rack' | 'missing-response' |
      'rejected' | 'late' | 'unavailable-timing' | 'out-of-order' | 'not-negotiated' | 'missing-provisional',
      string
    >;
    sessionStatus: Record<
      'refreshed' | 'expired' | 'not-negotiated' | 'invalid-negotiation' | 'not-acked' | 'missing-refresh' |
      'wrong-refresher' | 'wrong-method' | 'rejected' | 'late' | 'not-renewed' | 'missing-expiry' | 'unexpected-refresh' |
      'invalid-422' | 'missing-422' | 'ambiguous-dialog' | 'unavailable-timing' | 'missing-response' | 'missing-ack',
      string
    >;
    ringGroupBranchStatus: Record<
      'winner' | 'cancelled' | 'late-closed' | 'missing' | 'unexpected' | 'ambiguous' | 'wrong-target' |
      'not-ringing' | 'not-answered' | 'not-acked' | 'cancel-incomplete' | 'late-not-closed' | 'out-of-order' | 'not-terminated',
      string
    >;
  };
  flowEditor: {
    chooseStart: string;
    phoneStart: string;
    trunkStart: string;
    poolStart: string;
    noScenarioSelected: string;
    createOrSelectScenarioFirst: string;
    saveSuccess: string;
    unableToSaveBeforeLeave: string;
    continueOnCallFailure: string;
    continueOnCallFailureHint: string;
    errors: Record<'saveFailed' | 'stopFailed' | 'startFailed' | 'saveCurrentFailed', string>;
    validation: {
      cycleTitle: string;
      cycleDescriptionOne: string;
      cycleDescriptionMany: string;
      isolatedTitle: string;
      isolatedDescriptionOne: string;
      isolatedDescriptionMany: string;
      instanceAssignmentTitle: string;
      instanceAssignmentDescriptionOne: string;
      instanceAssignmentDescriptionMany: string;
      requiredFieldsTitle: string;
      requiredFieldsMultiple: string;
    };
  };
  appSidebar: {
    home: string;
    components: string;
    console: string;
    settings: string;
    navigateFailed: string;
  };
  valuesFile: Record<
    'title' | 'description' | 'load' | 'replace' | 'remove' | 'summary' | 'placeholders' | 'preview' | 'hidden' |
    'eachRowOnce' | 'eachRowOnceHint' | 'tooLarge' | 'invalid',
    string
  >;
  webSocketServer: Record<
    'title' | 'myNumber' | 'peerNumber' | 'localPort' | 'url' | 'registrationHint' | 'registrationWindow' |
    'browser' | 'mediaHint' | 'pemHint' | 'waiting' | 'registered' | 'failed', string
  >;
  sipInstanceProperties: {
    basicInfoTitle: string;
    registerAuthLabel: string;
    localEndpointTitle: string;
    localEndpointModeLabel: string;
    autoLocalEndpointLabel: string;
    manualLocalEndpointLabel: string;
    localPortLabel: string;
    connectionTitle: string;
    sipSettingsLabel: string;
    sipSettingsPlaceholder: string;
    noSipInstanceHint: string;
    codecsTitle: string;
  };
}>;

export function getTranslations(locale: AppLocale) {
  return translations[locale];
}

export function formatMessage(template: string, values: Record<string, string | number>) {
  return Object.entries(values).reduce(
    (message, [key, value]) => message.replaceAll(`{${key}}`, String(value)),
    template
  );
}
