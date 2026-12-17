package compiler

import (
	"strings"
	"testing"
)

func TestBuiltinAudioRejectsInvalidSources(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ command, fields, want string }{
		{"PlayAudio", ``, "filePath"},
		{"Ringing", `,"playbackMode":"loop"`, "playbackMode"},
		{"PlayAudio", `,"builtinAudio":"hello-ko","playbackMode":"forever"`, "playbackMode"},
		{"PlayAudio", `,"builtinAudio":"hello-ko","playbackMode":null`, "playbackMode"},
		{"PlayAudio", `,"builtinAudio":"hello-ko","playbackMode":"loop","timeout":0`, "timeout"},
		{"PlayAudio", `,"builtinAudio":"hello-ko","playbackMode":"loop","timeout":1.5`, "timeout"},
		{"PlayAudio", `,"builtinAudio":"hello-ko","playbackMode":"loop","timeout":86400001`, "timeout"},
		{"PlayAudio", `,"builtinAudio":"hello-ko","playbackMode":"loop","timeout":"300"`, "timeout"},
		{"PlayAudio", `,"filePath":"  "`, "filePath"},
		{"Ringing", `,"filePath":true`, "filePath"},
		{"PlayAudio", `,"builtinAudio":"hello-ko","filePath":5`, "filePath"},
		{"Ringing", `,"builtinAudio":"hello-ko","filePath":"ring.wav"`, "builtinAudio"},
		{"PlayAudio", `,"builtinAudio":"count-ko","filePath":"track.pcm"`, "builtinAudio"},
		{"PlayAudio", `,"builtinAudio":"../hello-ko"`, "builtinAudio"},
		{"Ringing", `,"builtinAudio":""`, "builtinAudio"},
		{"Ringing", `,"builtinAudio":null`, "builtinAudio"},
		{"Ringing", `,"builtinAudio":["hello-en"]`, "builtinAudio"},
		{"Answer", `,"builtinAudio":"hello-en"`, "builtinAudio"},
	} {
		flow := `{"nodes":[{"id":"p","type":"phone","data":{"dn":"100"}},{"id":"audio","type":"command","data":{"command":"` + tc.command + `"` + tc.fields + `}}],"edges":[{"source":"p","target":"audio"}]}`
		if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s%s: expected %s error, got %v", tc.command, tc.fields, tc.want, err)
		}
	}
}

func TestPlaybackModeTiming(t *testing.T) {
	for _, tc := range []struct {
		mode, fields string
		want         string
		ms           int64
	}{
		{"input_timeout", `,"timeout":500`, "once", 0},
		{"once", "", "once", 0},
		{"loop", "", "loop", 10000},
		{"loop", `,"timeout":1`, "loop", 1},
		{"loop", `,"timeout":86400000`, "loop", 86400000},
		{"until_bye", `,"timeout":10000`, "until_bye", 0},
	} {
		flow := `{"nodes":[{"id":"p","type":"phone","data":{"dn":"100"}},{"id":"play","type":"command","data":{"command":"PlayAudio","builtinAudio":"hello-ko","playbackMode":"` + tc.mode + `"` + tc.fields + `}}],"edges":[{"source":"p","target":"play"}]}`
		graph, err := ParseScenario(flow)
		if err != nil {
			t.Fatal(err)
		}
		play := graph.Nodes["play"]
		if play.Data["playbackMode"] != tc.want || play.Timeout.Milliseconds() != tc.ms {
			t.Fatalf("mode %s: got %v, duration %s", tc.mode, play.Data["playbackMode"], play.Timeout)
		}
	}
}

func TestBuiltinAudioBrowserHandset(t *testing.T) {
	t.Parallel()
	const flow = `{"nodes":[{"id":"p","type":"phone","data":{"wsPeerDn":"200","wsWebRTC":true,"dn":"100","register":false,"useCustomLocalEndpoint":true,"localIp":"127.0.0.1","localPort":8080,"pbxTransport":"WS"}},{"id":"in","type":"event","data":{"event":"Incoming"}},{"id":"audio","type":"command","data":{"command":"Ringing"}}],"edges":[{"source":"p","target":"in"},{"source":"in","target":"audio"}]}`
	if _, err := ParseScenario(flow); err != nil {
		t.Fatalf("plain 180 Ringing: %v", err)
	}
	for _, command := range []string{"Ringing", "PlayAudio"} {
		raw := strings.Replace(flow, `"Ringing"`, `"`+command+`","builtinAudio":"hello-ko"`, 1)
		if _, err := ParseScenario(raw); err == nil || !strings.Contains(err.Error(), "plain RTP") {
			t.Errorf("browser handset %s: expected plain RTP restriction, got %v", command, err)
		}
	}
}
