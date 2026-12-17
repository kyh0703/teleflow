package sshcapture_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"time"

	"teleflow/internal/adapters/sshcapture"
	"teleflow/internal/app/livecapture"
)

func TestLiveCaptureOnWire(t *testing.T) {
	container := os.Getenv("TELEFLOW_CAPTURE_LAB_CONTAINER")
	if container == "" {
		t.Skip("requires the isolated SSH and tshark lab")
	}
	port, err := strconv.Atoi(os.Getenv("TELEFLOW_CAPTURE_LAB_PORT"))
	if err != nil {
		t.Fatal(err)
	}
	cfg := livecapture.Config{Host: "127.0.0.1", Port: port, User: os.Getenv("TELEFLOW_CAPTURE_LAB_USER"),
		Interface: "lo", Address: "127.0.0.1", SIPPort: 5060, RTPStart: 12000, RTPEnd: 12099, Duration: 15}
	service := livecapture.New(sshcapture.Source{})
	t.Cleanup(service.Close)
	ctx, cancel := context.WithTimeout(t.Context(), 28*time.Second)
	defer cancel()
	wait := func(matches func(livecapture.Snapshot) bool) livecapture.Snapshot {
		t.Helper()
		tick := time.NewTicker(50 * time.Millisecond)
		defer tick.Stop()
		for {
			view := service.Snapshot()
			if matches(view) {
				return view
			}
			if view.State == "failed" || view.State == "completed" || view.State == "stopped" {
				t.Fatalf("capture ended before expected evidence: %+v", view)
			}
			select {
			case <-ctx.Done():
				t.Fatalf("capture deadline: %+v", view)
			case <-tick.C:
			}
		}
	}
	start := func() string {
		t.Helper()
		initial, err := service.Start(ctx, cfg)
		if err != nil {
			t.Fatal(err)
		}
		wait(func(s livecapture.Snapshot) bool { return s.State == "running" })
		return initial.ID
	}
	stop := func(id string) {
		t.Helper()
		stopped, err := service.Stop(id)
		if err != nil || stopped.State != "stopped" {
			t.Fatalf("stop: %+v, %v", stopped, err)
		}
		command := exec.CommandContext(ctx, "docker", "exec", container, "sh", "-ec", `for i in $(seq 1 30); do
  if ! ps -eo stat=,comm= | grep -E '^[^Z][^ ]* +(tshark|dumpcap)$' >/dev/null; then exit 0; fi
  sleep 0.1
done
exit 1`)
		if out, err := command.CombinedOutput(); err != nil {
			t.Fatalf("remote capture processes did not exit: %v %s", err, out)
		}
	}
	send := func(script string) {
		t.Helper()
		cmd := exec.CommandContext(ctx, "docker", "exec", "-i", container, "python3", "-")
		cmd.Stdin = strings.NewReader(wireHelpers + script)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("loopback call failed: %v %s", err, out)
		}
	}
	id := start()
	send(wireTraffic)
	wait(func(s livecapture.Snapshot) bool {
		return len(s.SIP) > 0 && s.SIP[len(s.SIP)-1].CallID == "tcp-probe" && s.SIP[len(s.SIP)-1].Code == 200
	})
	stop(id)
	view := service.Snapshot()
	var rows []string
	for _, row := range view.SIP {
		rows = append(rows, fmt.Sprintf("%s:%s/%d", row.Transport, row.Method, row.Code))
	}
	if got := strings.Join(rows, " "); got != "UDP:INVITE/0 UDP:INVITE/200 UDP:ACK/0 UDP:INVITE/0 UDP:INVITE/200 UDP:ACK/0 UDP:BYE/0 UDP:BYE/200 UDP:BYE/0 UDP:BYE/200 TCP:OPTIONS/0 TCP:OPTIONS/200" {
		t.Fatalf("incorrect captured SIP messages: %s", got)
	}
	if view.Packets != 28 || len(view.RTP) != 5 || view.Dropped != 0 {
		t.Fatalf("expected two linked directions, a collision, a second call and unlinked RTP: %+v", view)
	}
	forward, reverse, collision, next, ended := view.RTP[0], view.RTP[1], view.RTP[2], view.RTP[3], view.RTP[4]
	if forward.CallID != "wire-call" || reverse.CallID != forward.CallID || forward.Source != reverse.Destination ||
		reverse.Source != forward.Destination || forward.Packets != 6 || reverse.Packets != 6 || forward.SSRC == reverse.SSRC ||
		forward.LossPercent == nil || *forward.LossPercent != 100.0/7 || reverse.LossPercent == nil || *reverse.LossPercent != 0 ||
		forward.JitterMS == nil || reverse.JitterMS == nil {
		t.Fatalf("missing or incorrect first-call quality: %+v", view.RTP)
	}
	if !collision.Ambiguous || collision.CallID != "" || collision.Packets != 1 || next.CallID != "wire-call-2" ||
		next.Packets != 2 || next.SSRC != forward.SSRC || next.LossPercent == nil || *next.LossPercent != 0 ||
		ended.CallID != "" || ended.Ambiguous || ended.Packets != 1 {
		t.Fatalf("wrong attribution across simultaneous calls sharing ports: %+v", view.RTP)
	}
	if len(view.Diagnostics) != 0 {
		t.Fatalf("short or ambiguous streams produced a false alarm: %+v", view.Diagnostics)
	}
	saveSnapshot(t, view, "TELEFLOW_CAPTURE_EVIDENCE")
	t.Logf("Live SSH capture: %d SIP, %d RTP streams. %s: %.2f%% / %.2f%% loss; collision isolated; %s and post-BYE traffic separate", len(rows), len(view.RTP), forward.CallID, *forward.LossPercent, *reverse.LossPercent, next.CallID)
	id = start()
	if next := service.Snapshot(); next.Packets != 0 || len(next.SIP) != 0 || len(next.RTP) != 0 {
		t.Fatalf("previous packets leaked into a fresh capture: %+v", next)
	}
	stop(id)

	id = start()
	send(diagnosticTraffic)
	live := wait(func(s livecapture.Snapshot) bool {
		return len(s.SIP) > 0 && s.SIP[len(s.SIP)-1].CallID == "end-of-diagnostics" && s.SIP[len(s.SIP)-1].Code == 200
	})
	stop(id)
	for _, observation := range []livecapture.Snapshot{live, service.Snapshot()} {
		issues := observation.Diagnostics
		if len(issues) != 3 || observation.Dropped != 0 {
			t.Fatalf("wanted three incidents and no hold/healthy warnings: %+v (omitted %d)", issues, observation.Dropped)
		}
		for _, issue := range issues {
			switch issue.CallID {
			case "ack-missing":
				if issue.Kind != "missing-ack" || issue.Code != 200 || issue.CSeq != 1 || issue.ElapsedMS < 3000 {
					t.Fatalf("bad ACK evidence: %+v", issue)
				}
			case "loss":
				if issue.Kind != "high-loss" || issue.Lost != 16 || issue.Expected != 161 || issue.Source != "127.0.0.1:12020" {
					t.Fatalf("bad loss evidence: %+v", issue)
				}
			case "one-way":
				if issue.Kind != "one-way-rtp" || issue.Packets != 161 || issue.Source != "127.0.0.1:12010" || issue.ElapsedMS < 2000 {
					t.Fatalf("bad direction evidence: %+v", issue)
				}
			default:
				t.Fatalf("unexpected call diagnosis: %+v", issue)
			}
		}
	}
	stopped := service.Snapshot()
	t.Logf("Live and stopped call diagnostics: %+v", stopped.Diagnostics)
	saveSnapshot(t, stopped, "TELEFLOW_CAPTURE_DIAGNOSTICS")
}

func saveSnapshot(t *testing.T, view livecapture.Snapshot, env string) {
	t.Helper()
	encoded, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	for _, private := range []string{"Digest", "fixture-password", "voice-marker", "Via:", "excluded-id", "sdp-private", "RTP/AVP", "z9hG4bK"} {
		if strings.Contains(string(encoded), private) {
			t.Fatal("private content or out-of-scope traffic reached the snapshot")
		}
	}
	if path := os.Getenv(env); path != "" {
		file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write(encoded); err != nil {
			t.Fatal(err)
		}
		if err := file.Close(); err != nil {
			t.Fatal(err)
		}
	}
}

const wireHelpers = `import socket, struct, time

def endpoint(port, kind=socket.SOCK_DGRAM):
    sock = socket.socket(socket.AF_INET, kind)
    sock.settimeout(1.5)
    sock.bind(('127.0.0.1',port))
    return sock

def exchange(a,b,method,number,status=False,transport='UDP',call='wire-call',base=12000,mode='sendrecv'):
    start = 'SIP/2.0 200 OK' if status else method+' sip:200@127.0.0.1 SIP/2.0'
    body = ''
    extra = []
    if method == 'INVITE':
        port = base + (2 if status else 0)
        body = f'v=0\r\no=- 10 10 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio {port} RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=ice-pwd:sdp-private\r\na={mode}\r\n'
        extra.append('Content-Type: application/sdp')
    msg = ('\r\n'.join([start,'Via: SIP/2.0/'+transport+' 127.0.0.1:5080;branch=z9hG4bK-wire'+str(number),
        'From: <sip:100@127.0.0.1>;tag=leg-1','To: <sip:200@127.0.0.1>' + (';tag=leg-2' if status or method in ['ACK','BYE'] else ''),
        'Call-ID: '+call,'CSeq: '+str(number)+' '+method,'Max-Forwards: 70','Authorization: Digest username="fixture-password", realm="private"',
        *extra, 'Content-Length: '+str(len(body)),'',body])).encode()
    if transport == 'UDP': a.sendto(msg,b.getsockname())
    else: a.sendall(msg)
    if transport == 'UDP':
        assert b.recv(8192)==msg
    else:
        assert b.recv(len(msg),socket.MSG_WAITALL)==msg

def media(seq, src, dst, ssrc=0x11112222):
    pkt = struct.pack('!BBHII',128,0,seq,160*seq,ssrc) + b'voice-marker'.ljust(160,b'\xff')
    src.sendto(pkt,dst.getsockname())
    assert dst.recv(2048)==pkt

left, right = endpoint(5080), endpoint(5060)
`

const diagnosticTraffic = `
calls = [('ack-missing',12006), ('one-way',12010), ('loss',12020), ('on-hold',12030), ('normal',12040)]
legs = {}
for call,base in calls:
    legs[call] = (endpoint(base),endpoint(base+2))
    exchange(left,right,'INVITE',1,call=call,base=base,mode='sendonly' if call=='on-hold' else 'sendrecv')
    exchange(right,left,'INVITE',1,True,call=call,base=base,mode='recvonly' if call=='on-hold' else 'sendrecv')
    if call!='ack-missing':
        exchange(left,right,'ACK',1,call=call)

start = time.monotonic()
for seq in range(1,162):
    time.sleep(max(0, start + (seq-1)*0.020 - time.monotonic()))
    for call in ['one-way', 'loss', 'on-hold', 'normal']:
        src,dst = legs[call]
        if call!='loss' or seq%10!=0:
            media(seq,src,dst)
        if call in ('loss','normal'):
            media(seq,dst,src,0x33334444)
for call,_ in calls:
    exchange(left,right,'BYE',2,call=call)
    exchange(right,left,'BYE',2,True,call=call)
exchange(left,right,'OPTIONS',3,call='end-of-diagnostics')
exchange(right,left,'OPTIONS',3,True,call='end-of-diagnostics')
`

const wireTraffic = `
exchange(left,right,'INVITE',1)
exchange(right,left,'INVITE',1,True)
exchange(left,right,'ACK',1)
m1, m2 = endpoint(12000), endpoint(12002)
for control in [struct.pack('!BBHIIIIII',128,200,6,0x11112222,1,2,3,4,5),struct.pack('!HHI12s',1,0,0x2112a442,b'test-request')]:
    m1.sendto(control,m2.getsockname())
    assert m2.recv(2048)==control
for seq in range(1,7):
    media(seq if seq < 4 else seq+1,m1,m2)
    media(seq,m2,m1,0x33334444)
exchange(left,right,'INVITE',1,call='wire-call-2')
exchange(right,left,'INVITE',1,True,call='wire-call-2')
exchange(left,right,'ACK',1,call='wire-call-2')
media(8,m1,m2)
exchange(left,right,'BYE',2)
exchange(right,left,'BYE',2,True)
media(40,m1,m2)
media(41,m1,m2)
exchange(left,right,'BYE',2,call='wire-call-2')
exchange(right,left,'BYE',2,True,call='wire-call-2')
media(42,m1,m2)
exchange(endpoint(5068),endpoint(5069),'OPTIONS',3,call='excluded-id')
listener = endpoint(5060,socket.SOCK_STREAM)
listener.listen(1)
client = socket.create_connection(listener.getsockname(),timeout=1.5)
server,_ = listener.accept()
exchange(client,server,'OPTIONS',1,transport='TCP',call='tcp-probe')
exchange(server,client,'OPTIONS',1,True,'TCP','tcp-probe')
`
