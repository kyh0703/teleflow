package cibundle

import (
	"bytes"
	"strings"
	"testing"

	"teleflow/internal/core/execution/compiler"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

func TestBuiltinAudioBundle(t *testing.T) {
	t.Parallel()
	const flow = `{"nodes":[{"id":"p","type":"phone","data":{"dn":"100"}},{"id":"ring","type":"command","data":{"command":"Ringing","builtinAudio":"hello-ko","filePath":""}},{"id":"play","type":"command","data":{"command":"PlayAudio","builtinAudio":"count-ko","playbackMode":"loop","timeout":67500,"measureRtp":true}}],"edges":[{"source":"p","target":"ring"},{"source":"ring","target":"play"}]}`
	for _, tc := range []struct{ name, source, required string }{
		{"portable", flow, ""},
		{"custom early media", strings.Replace(flow, `"builtinAudio":"hello-ko","filePath":""`, `"filePath":"/desktop/early.wav"`, 1), "TELEFLOW_NODE_2_AUDIO_FILE"},
		{"custom playback", strings.Replace(flow, `"builtinAudio":"count-ko"`, `"filePath":"/desktop/voice.pcm"`, 1), "TELEFLOW_NODE_3_AUDIO_FILE"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b, err := Export(scenariodomain.Scenario{FlowData: tc.source}, []string{"INVITE=200"}, "")
			if err != nil {
				t.Fatal(err)
			}
			var out bytes.Buffer
			if err := b.Write(&out); err != nil {
				t.Fatal(err)
			}
			if strings.Contains(out.String(), "/desktop/") {
				t.Fatal("export leaked local media path")
			}
			decoded, err := Decode(&out)
			if err != nil {
				t.Fatal(err)
			}
			resolved, err := decoded.Resolve(nil)
			if tc.required != "" {
				if err == nil || !strings.Contains(err.Error(), tc.required) {
					t.Fatalf("expected missing %s, got %v", tc.required, err)
				}
				resolved, err = decoded.Resolve(func(env string) (string, bool) { return "/runner/custom.wav", env == tc.required })
			}
			if err != nil {
				t.Fatal(err)
			}
			graph, err := compiler.ParseScenario(resolved.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			if play := graph.Nodes["play"]; play.Data["playbackMode"] != "loop" || play.Timeout.Milliseconds() != 67500 || play.Data["measureRtp"] != true {
				t.Fatalf("lost measured repeat after import: %+v", play)
			}
			for id, builtin := range map[string]string{"ring": "hello-ko", "play": "count-ko"} {
				node := graph.Nodes[id]
				if strings.Contains(tc.source, builtin) {
					if node.BuiltinAudio != builtin || node.FilePath != "" {
						t.Errorf("lost built-in selection on %s: %+v", id, node.Data)
					}
				} else if node.FilePath != "/runner/custom.wav" {
					t.Errorf("%s: lost custom media path", id)
				}
			}
		})
	}
	ambiguous := strings.Replace(flow, `"filePath":""`, `"filePath":"/desktop/early.wav"`, 1)
	if _, err := Export(scenariodomain.Scenario{FlowData: ambiguous}, []string{"INVITE=200"}, ""); err == nil || strings.Contains(err.Error(), "/desktop/") {
		t.Fatalf("ambiguous audio source export: %v", err)
	}
}

func TestBuiltinAudioBundleRejectsUntrustedSelections(t *testing.T) {
	t.Parallel()
	const doc = `{"version":1,"scenario":{"flow":{"nodes":[{"id":"p","type":"phone","data":{"dn":"100"}},{"id":"audio","type":"command","data":{"command":"Ringing","builtinAudio":"hello-en"}}],"edges":[{"source":"p","target":"audio"}]}},"expectations":["INVITE=200"]}`
	if _, err := Decode(strings.NewReader(doc)); err != nil {
		t.Fatal(err)
	}
	manifest := strings.Replace(doc, `"version":1`, `"version":1,"inputs":[{"node":2,"role":"audioFile","env":"TELEFLOW_NODE_2_AUDIO_FILE","kind":"path"}]`, 1)
	for _, bad := range []string{
		strings.Replace(doc, `"hello-en"`, `"private-value"`, 1),
		strings.Replace(doc, `"hello-en"`, `null`, 1),
		strings.Replace(doc, `"Ringing"`, `"Answer"`, 1),
		strings.Replace(doc, `"hello-en"`, `"hello-en","filePath":"private-value"`, 1),
		strings.Replace(manifest, `"hello-en"}`, `"hello-en"},"runnerInputs":["audioFile"]`, 1),
		strings.Replace(manifest, `"Ringing"`, `"PlayAudio"`, 1),
	} {
		if _, err := Decode(strings.NewReader(bad)); err == nil || strings.Contains(err.Error(), "private-value") {
			t.Errorf("untrusted bundle: expected redacted error, got %v for %s", err, bad)
		}
	}
}
