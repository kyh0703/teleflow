package compiler

import (
	"fmt"
	"testing"
	"time"
)

func TestCancelCommandTimeout(t *testing.T) {
	for _, tc := range []struct {
		extra string
		want  time.Duration
	}{
		{"", 5 * time.Second}, {`,"timeout":1`, time.Millisecond}, {`,"timeout":60000`, time.Minute},
		{`,"timeout":0`, 0}, {`,"timeout":-2`, 0}, {`,"timeout":1.5`, 0}, {`,"timeout":60001`, 0}, {`,"timeout":"5000"`, 0},
	} {
		input := fmt.Sprintf(`{"nodes":[{"id":"a","type":"trunk","data":{"pbxHost":"127.0.0.1"}},{"id":"cancel","type":"command","data":{"command":"Cancel","callId":"sales"%s}}],"edges":[{"source":"a","target":"cancel"}]}`, tc.extra)
		graph, err := ParseScenario(input)
		if tc.want == 0 {
			if err == nil {
				t.Errorf("invalid Cancel deadline accepted: %s", tc.extra)
			}
		} else if err != nil || graph.Nodes["cancel"].Timeout != tc.want || graph.Nodes["cancel"].CallID != "sales" {
			t.Errorf("Cancel%s lost deadline or logical call: %+v %v", tc.extra, graph, err)
		}
	}
}
