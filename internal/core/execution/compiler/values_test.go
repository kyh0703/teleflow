package compiler

import (
	"encoding/json"
	"strings"
	"testing"
)

func valuesFlow(t *testing.T, pool map[string]any, number string) string {
	t.Helper()
	data := map[string]any{"label": "Load", "pbxHost": "127.0.0.1", "pbxPort": "5099", "cps": 1.0, "maxCall": 10.0, "concurrencyCall": 1.0}
	for key, value := range pool {
		data[key] = value
	}
	flow, err := json.Marshal(map[string]any{
		"nodes": []map[string]any{
			{"id": "pool", "type": "trunkPool", "data": data},
			{"id": "dial", "type": "command", "data": map[string]any{"command": "MakeCall", "number": number}},
		},
		"edges": []map[string]any{{"id": "e", "source": "pool", "target": "dial"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return string(flow)
}

func TestValuesFileFeedsPoolAndClampsRowsUsedOnce(t *testing.T) {
	graph, err := ParseScenario(valuesFlow(t, map[string]any{"ani": "{{caller}}", "valuesCsv": "caller,number\n1000,600\n1001,601\n", "valuesEachRowOnce": true}, "{{Number}}"))
	if err != nil {
		t.Fatal(err)
	}
	pool := graph.Instances["pool"].Pool
	if pool.Values == nil || len(pool.Values.Rows) != 2 || pool.MaxCalls != 2 {
		t.Fatalf("each row once must stop after the last row: %+v", pool)
	}
	graph, err = ParseScenario(valuesFlow(t, map[string]any{"valuesCsv": "number\n600\n"}, "{{number}}"))
	if err != nil || graph.Instances["pool"].Pool.MaxCalls != 10 {
		t.Fatalf("rows are reused when each-row-once is off: %v", err)
	}
}

func TestValuesFilePlaceholdersAreCheckedBeforeRunning(t *testing.T) {
	for _, tc := range []struct {
		name   string
		pool   map[string]any
		number string
		want   string
	}{
		{"misspelled column", map[string]any{"valuesCsv": "number,password\n600,x\n"}, "{{numbr}}", `node dial uses {{numbr}}, but the values file has no column "numbr" (columns: number, password)`},
		{"no values file", nil, "{{number}}", "node dial uses {{number}}, but pool has no values file"},
		{"misspelled caller", map[string]any{"ani": "{{calller}}", "valuesCsv": "caller\n1\n"}, "600", `pool caller number uses {{calller}}, but the values file has no column "calller" (columns: caller)`},
		{"broken file", map[string]any{"valuesCsv": "number,number\n1,2\n"}, "600", "trunkPool pool values file:"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ParseScenario(valuesFlow(t, tc.pool, tc.number)); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
		})
	}
}

func TestValuesPlaceholdersNeedAPoolInstance(t *testing.T) {
	flow := `{"nodes":[{"id":"phone","type":"phone","data":{"dn":"100","pbxHost":"127.0.0.1"}},{"id":"dial","type":"command","data":{"command":"MakeCall","number":"{{number}}"}}],"edges":[{"id":"e","source":"phone","target":"dial"}]}`
	if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), "node dial uses {{number}}, but phone has no values file") {
		t.Fatalf("got %v", err)
	}
}

func TestValuesRowsMustBeDialableBeforeRunning(t *testing.T) {
	for _, tc := range []struct {
		name, csv, ani, number, want string
	}{
		{"number with host", "number\n600\n600@other.example\n", "", "{{number}}", `values file row 2: node dial {{number}} gives "600@other.example", which is not a dial string`},
		{"number with URI parameters", "number\n600;transport=tcp\n", "", "{{number}}", `values file row 1: node dial {{number}} gives "600;transport=tcp", which is not a dial string`},
		{"blank caller", "caller,number\n1000,600\n,601\n", "{{caller}}", "{{number}}", "values file row 2: pool caller number {{caller}} is empty"},
		{"blank number", "number,note\n,x\n", "", "9{{number}}", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseScenario(valuesFlow(t, map[string]any{"ani": tc.ani, "valuesCsv": tc.csv}, tc.number))
			if tc.want == "" {
				if err != nil {
					t.Fatalf("a dial prefix with an empty cell is still dialable: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
		})
	}
}

func TestValuesRowsMustBeValidDTMF(t *testing.T) {
	flow := `{"nodes":[{"id":"pool","type":"trunkPool","data":{"pbxHost":"127.0.0.1","cps":1,"maxCall":1,"concurrencyCall":1,"valuesCsv":"pin\n12E4\n"}},` +
		`{"id":"dial","type":"command","data":{"command":"MakeCall","number":"600"}},{"id":"dtmf","type":"command","data":{"command":"SendDTMF","digits":"{{pin}}#"}}],` +
		`"edges":[{"id":"a","source":"pool","target":"dial"},{"id":"b","source":"dial","target":"dtmf"}]}`
	if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), `values file row 1: node dtmf {{pin}}# gives "12E4#", which is not DTMF (0-9, *, #, A-D)`) {
		t.Fatalf("got %v", err)
	}
}

func TestValuesIncomingPlaceholdersRequireSingleWorker(t *testing.T) {
	for _, poolType := range []string{"phonePool", "trunkPool"} {
		for _, field := range []string{"incomingNumber", "calledNumber"} {
			for _, concurrency := range []int{1, 2} {
				t.Run(poolType+"/"+field+"/"+string(rune('0'+concurrency)), func(t *testing.T) {
					inputField := field
					if field == "incomingNumber" {
						inputField = "number"
					}
					flow, err := json.Marshal(map[string]any{
						"nodes": []map[string]any{
							{"id": "pool", "type": poolType, "data": map[string]any{"pbxHost": "127.0.0.1", "startDn": "100", "endDn": "101", "cps": 1, "maxCall": 2, "concurrencyCall": concurrency, "valuesCsv": "number\n600\n601\n"}},
							{"id": "incoming", "type": "event", "data": map[string]any{"event": "Incoming", inputField: "{{number}}"}},
						},
						"edges": []map[string]any{{"id": "e", "source": "pool", "target": "incoming"}},
					})
					if err != nil {
						t.Fatal(err)
					}
					graph, err := ParseScenario(string(flow))
					if concurrency == 1 {
						if err != nil {
							t.Fatal(err)
						}
						if limit := graph.Instances["pool"].Pool.MaxConcurrency; limit != 1 {
							t.Fatalf("per-row matching permits %d concurrent calls", limit)
						}
					} else if err == nil || !strings.Contains(err.Error(), field) || !strings.Contains(err.Error(), "concurrencyCall") {
						t.Fatalf("got %v, want a %s concurrencyCall error", err, field)
					}
				})
			}
		}
	}
}

func TestValuesCallerPlaceholderDoesNotBecomeIncomingFilter(t *testing.T) {
	for _, concurrency := range []int{1, 2} {
		flow, err := json.Marshal(map[string]any{
			"nodes": []map[string]any{
				{"id": "pool", "type": "trunkPool", "data": map[string]any{"pbxHost": "127.0.0.1", "ani": "{{caller}}", "cps": 1, "maxCall": 2, "concurrencyCall": concurrency, "valuesCsv": "caller\n1000\n1001\n"}},
				{"id": "incoming", "type": "event", "data": map[string]any{"event": "Incoming"}},
			},
			"edges": []map[string]any{{"id": "e", "source": "pool", "target": "incoming"}},
		})
		if err != nil {
			t.Fatal(err)
		}
		graph, err := ParseScenario(string(flow))
		if err != nil {
			t.Fatal(err)
		}
		pool := graph.Instances["pool"].Pool
		if limit := min(pool.MaxCalls, pool.MaxConcurrency); limit != 2 {
			t.Fatalf("caller-only values should allow both planned calls concurrently, got %d", limit)
		}
		if got := graph.Nodes["incoming"].IncomingNumber; got != "" {
			t.Fatalf("concurrency %d: inherited per-row incoming filter %q", concurrency, got)
		}
	}
}

func TestValuesExpectedDigitMustExpandToOneDigit(t *testing.T) {
	for _, tc := range []struct{ csv, want string }{
		{"choice\n5\n12\n", "values file row 2"},
		{"choice\nD\n#\n", ""},
	} {
		flow := `{"nodes":[{"id":"pool","type":"trunkPool","data":{"pbxHost":"127.0.0.1","cps":1,"maxCall":2,"concurrencyCall":1,"valuesCsv":` +
			string(mustValuesJSON(t, tc.csv)) + `}},{"id":"dtmf","type":"event","data":{"event":"DtmfReceived","expectedDigit":"{{choice}}"}}],` +
			`"edges":[{"id":"e","source":"pool","target":"dtmf"}]}`
		_, err := ParseScenario(flow)
		if tc.want == "" {
			if err != nil {
				t.Fatal(err)
			}
		} else if err == nil || !strings.Contains(err.Error(), tc.want) || !strings.Contains(err.Error(), "one DTMF digit") {
			t.Fatalf("got %v, want row-numbered single-digit error", err)
		}
	}
}

func mustValuesJSON(t *testing.T, value string) []byte {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return encoded
}
