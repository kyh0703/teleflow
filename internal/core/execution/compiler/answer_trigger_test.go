package compiler

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestGraphAnswerTrigger(t *testing.T) {
	for _, trigger := range []string{"", "notify-talk", "auto-answer-header", "invalid"} {
		t.Run(trigger, func(t *testing.T) {
			graph, err := ParseScenario(fmt.Sprintf(`{"nodes":[{"id":"phone","type":"phone","data":{"dn":"200"}},{"id":"answer","type":"command","data":{"sipInstanceId":"phone","command":"Answer","answerTrigger":%q,"timeout":250}}],"edges":[]}`, trigger))
			if trigger == "invalid" {
				if err == nil || !strings.Contains(err.Error(), "answerTrigger") {
					t.Fatalf("unknown answerTrigger accepted: %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			node := graph.Nodes["answer"]
			if node.AnswerTrigger != trigger {
				t.Fatalf("answerTrigger %q not compiled", trigger)
			}
			if node.Timeout != 250*time.Millisecond {
				t.Fatalf("timeout = %v", node.Timeout)
			}
		})
	}
}
