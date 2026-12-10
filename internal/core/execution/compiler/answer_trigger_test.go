package compiler

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestGraphAnswerTrigger(t *testing.T) {
	for _, tc := range []struct{ raw, want string }{
		{"", "auto"}, {"immediate", "immediate"}, {"notify-talk", "notify-talk"}, {"auto-answer-header", "auto-answer-header"}, {"invalid", ""},
	} {
		t.Run(tc.raw, func(t *testing.T) {
			graph, err := ParseScenario(fmt.Sprintf(`{"nodes":[{"id":"phone","type":"phone","data":{"dn":"200"}},{"id":"answer","type":"command","data":{"sipInstanceId":"phone","command":"Answer","answerTrigger":%q,"timeout":250}}],"edges":[]}`, tc.raw))
			if tc.raw == "invalid" {
				if err == nil || !strings.Contains(err.Error(), "answerTrigger") {
					t.Fatalf("unknown answerTrigger accepted: %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			node := graph.Nodes["answer"]
			if node.AnswerTrigger != tc.want {
				t.Fatalf("answerTrigger %q compiled to %q, want %q", tc.raw, node.AnswerTrigger, tc.want)
			}
			if node.Timeout != 250*time.Millisecond {
				t.Fatalf("timeout = %v", node.Timeout)
			}
		})
	}
}

func TestGraphAnswerTriggerDefaultsToAutoWhenOmitted(t *testing.T) {
	graph, err := ParseScenario(`{"nodes":[{"id":"phone","type":"phone","data":{"dn":"200"}},{"id":"answer","type":"command","data":{"sipInstanceId":"phone","command":"Answer"}}],"edges":[]}`)
	if err != nil {
		t.Fatal(err)
	}
	if got := graph.Nodes["answer"].AnswerTrigger; got != "auto" {
		t.Fatalf("omitted answerTrigger compiled to %q, want auto", got)
	}
}
