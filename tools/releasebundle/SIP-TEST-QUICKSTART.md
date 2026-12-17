# Evaluate TeleFlow SIP Testing

Start with a call that cannot reach a real phone number. From the unzipped TeleFlow folder, run:

```sh
./cli/teleflow check --output-dir sip-check
```

On Windows PowerShell:

```powershell
.\cli\teleflow.exe check --output-dir sip-check
```

The directory must not already exist. The command runs seven real SIP checks using only this machine: a call with two-way audio, RTP DTMF, in-band DTMF, SIP INFO DTMF, PRACK, hold/resume, and transfer. It requires no PBX, account, microphone, or desktop database, and does not modify saved scenarios.

- Open a check's **HTML** report in a browser to see the result, SIP call flow, and rule evidence. No server is needed to open the report.
- Publish `sip-check/*.xml` as **JUnit** in CI. Keep the directory as an artifact even when the command fails. Each check also writes a JSON report.
- Exit `0` means all checks passed; `1` means a check or reporting step failed; `2` means invalid arguments; `130` means it was interrupted. A check's timeout is reported as a failed check. Use a different output directory on subsequent runs.

### Inspect a remote SIP call

Use the capture control beside **Run logs**. On an authorized Linux server, install `tshark` and give the account capture permission for the selected interface. On this computer, verify the host key and configure OpenSSH key or agent authentication first. TeleFlow does not accept SSH passwords or interactive sudo prompts.

Enter the SSH connection details, interface, one IP address visible on that interface, SIP port and UDP media range. Start the timed capture before placing the test call. Click a Call-ID in either table to focus both the SIP sequence and its RTP directions. Clear the filter to see unlinked and ambiguous streams.

Both observed RTP endpoints must match the negotiated SDP audio addresses and ports. Missing signaling, NAT or media relays may prevent a match. Packet counts are per payload type. Loss and jitter are estimated per directional SSRC at the capture point; a dash means no reliable measurement. The viewer cannot decrypt SIP/TLS or WSS or see media bypassing the capture host.

**Call diagnostics:** Select a warning's Call-ID to inspect its signaling and media together. TeleFlow flags an unobserved ACK 3 seconds after a matching INVITE 2xx, at least 50 unique audio RTP packets spanning 2 seconds without reverse traffic on an acknowledged duplex call, or at least 5% missing sequence numbers after 50 unique packets per direction and SSRC. These are observations, not confirmed causes. Check capture coverage, routing, NAT, hold and silence suppression before blaming the network.

TeleFlow retains only metadata in local memory. Remote `tshark` may write raw packets to temporary files even when streaming only selected fields. Check permissions and free space on the remote temporary storage before capture, and check for leftover files after an abnormal exit.

### Check browser WebRTC on this machine

With Google Chrome or Chromium installed, run this from the extracted ZIP:

```sh
./cli/teleflow check-webrtc --output-dir webrtc-check
```

The command opens a temporary browser profile and tests a local SIP call over WSS, ICE and DTLS-SRTP, two-way test tones, and BYE. It uses no PBX, microphone, STUN/TURN server, or source checkout. If the browser is not found, set `CHROMIUM_BIN` to the absolute path of its executable. Publish `webrtc-check/webrtc.xml` as JUnit and keep `webrtc-check/webrtc.json` as an artifact. A failed browser check also writes reports; an existing output directory is never overwritten. This is a same-host browser check, not a way to run a saved scenario against a remote WebRTC gateway.

In the desktop app, open **Basic SIP Checks** to run the same default checks with a visual SIP trace. To validate your own PBX, configure an authorized test endpoint, save a scenario, and set its rules in **SIP Test**.

### Check an external WebRTC gateway

Use two dedicated SIP test extensions with matching Digest usernames. Calls must route between them with caller identity intact. The gateway needs trusted WSS, PCMU, ICE and DTLS-SRTP, and the TURN service must support UDP allocations. An external check needs run authorization in Pro builds. Save `gateway.json` without passwords:

```json
{"wssUrl":"wss://pbx.example.com:8089/ws","domain":"pbx.example.com","caller":"8101","callee":"8102","turnUrl":"turns:relay.example.com:5349?transport=tcp"}
```

Provide `TELEFLOW_WEBRTC_CALLER_PASSWORD`, `TELEFLOW_WEBRTC_CALLEE_PASSWORD`, `TELEFLOW_WEBRTC_TURN_USERNAME` and `TELEFLOW_WEBRTC_TURN_PASSWORD` through your secret store.

```sh
./cli/teleflow check-webrtc --gateway gateway.json --output-dir gateway-results --timeout 35s
```

Both registrations, incoming call delivery, ACK, TURN-selected ICE paths, distinct remote tones at both ends, BYE and registration cleanup must succeed. Use `webrtc.json` for per-endpoint evidence and `webrtc.xml` for JUnit. A local WebRTC pass alone does not validate an external gateway.

### Run the saved PBX scenario in CI

In **SIP Test → Setup**, choose **Export CI bundle**. The JSON contains one scenario and the checks shown on screen. The export does not place a call. It does not include your scenario database, SIP authentication passwords, private keys, local file paths, or local file contents. Literal DTMF values and expected digits remain in the bundle: review the JSON for sensitive test data, such as IVR PINs, before committing or sharing it.

Set each environment variable listed in the bundle's `inputs` array. Supply SIP credentials through your CI secret store. For audio, CSV, and TLS assets, provision the files separately and set each variable to the path on the runner. Use an authorized test PBX and review the destinations in the bundle before running it.

```sh
./cli/teleflow run --bundle teleflow-sip-test.json --output-dir pbx-results --timeout 30s
```

The output directory must not exist. Copy `sip-result.xml` into your CI test results and retain `sip-result.json` and `sip-result.html` for diagnosis. Bundle mode does not open a scenario or log database. The reports can still contain Call-IDs and endpoint numbers, so restrict access.

To require received audio on every outbound call, add `CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO` and enable **Measure inbound RTP** on a connected Play Audio or Timeout step. The check distinguishes no measurement, no G.711 RTP, and silent RTP; it is not a two-way audio check. Use `LINK … AUDIO` when measuring both TeleFlow endpoints.

### Run a PBX regression suite

Export one CI bundle per case and list 1–50 cases in `suite.json`. IDs must be unique, start with a lowercase letter and contain only lowercase ASCII letters, digits or hyphens. Bundle paths are relative to the manifest file and must stay within its directory:

```json
{"version":1,"cases":[{"id":"normal","bundle":"normal.json"},{"id":"busy","bundle":"busy.json"},{"id":"no-answer","bundle":"no-answer.json"},{"id":"tls-reconnect","bundle":"tls-reconnect.json"}]}
```

```sh
./cli/teleflow run --suite suite.json --output-dir pbx-suite-results --timeout 30s
```

Prefix each bundle input with its case ID: for `tls-reconnect`, `TELEFLOW_NODE_1_TLS_CA_FILE` becomes `TELEFLOW_CASE_TLS_RECONNECT_NODE_1_TLS_CA_FILE`. Cases run in order, and a failure or timeout does not prevent later cases from running. Publish `suite-result.xml` and retain `suite-result.json` and the per-case `sip-result.html` files. Use a test PBX that returns Busy, routes unanswered calls to a backup, and allows a controlled TLS connection interruption. The runner does not inject network faults.

Add `tls-reconnects>=1` to the TLS case's metric thresholds. This requires a verified replacement connection to the same peer IP and port on the same SIP instance after the original connection closed. A REGISTER or initial INVITE must use that replacement. Reusing an open connection or unregistering does not count. Check the call outcome separately with a `CALL` rule.

The local checks verify TeleFlow on this host; they do not certify your SBC, external NAT, maximum call rate, or browser calling. Review the scenario and reports before sharing them: although exports omit SIP authentication headers and raw SDP bodies, call identifiers and numbers can still identify your test traffic.
