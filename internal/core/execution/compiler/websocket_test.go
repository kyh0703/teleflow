package compiler

import (
	"strings"
	"testing"
)

func TestWebSocketServerBoundary(t *testing.T) {
	const flow = `{"nodes":[{"id":"p","type":"phone","data":{"wsPeerDn":"200","dn":"100","register":false,"useCustomLocalEndpoint":true,"localIp":"127.0.0.1","localPort":8080,"pbxTransport":"WS"}},{"id":"d","type":"command","data":{"command":"MakeCall","number":"200"}}],"edges":[{"source":"p","target":"d"}]}`
	check := func(raw string, valid bool) {
		t.Helper()
		g, err := ParseScenario(raw)
		if !valid {
			if err == nil {
				t.Errorf("accepted %s", raw)
			}
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		cfg := g.Instances["p"].Config
		if cfg.Register || cfg.PBXPort != "" || cfg.WSPath != "/" {
			t.Fatalf("client defaults applied to server: %+v", cfg)
		}
		if g.ValidateLocalOnly() == nil {
			t.Fatal("external handset allowed as a built-in check")
		}
	}
	check(flow, true)
	browser := strings.Replace(flow, `"dn":`, `"wsWebRTC":true,"dn":`, 1)
	check(browser, true)
	check(strings.Replace(browser, `"nodes":[`, `"nodes":[{"id":"m","type":"command","data":{"sipInstanceId":"p","command":"PlayAudio"}},`, 1), false)
	for _, port := range []string{"1", "65535", `"8080"`} {
		check(strings.Replace(flow, "8080", port, 1), true)
	}
	for _, bad := range []string{"0", "65536", "1.5", `""`, "null"} {
		check(strings.Replace(flow, "8080", bad, 1), false)
	}
	for _, bad := range []string{`""`, `"abc"`, `" 200"`, `200`, `null`, `false`} {
		check(strings.Replace(flow, `"200"`, bad, 1), false)
	}
	for _, pair := range [][2]string{
		{`"phone"`, `"trunk"`}, {`"phone"`, `"sipInstance"`}, {`"100"`, `"a"`}, {`"register":false`, `"register":true`},
		{`"register":false,`, ``}, {`"127.0.0.1"`, `"0.0.0.0"`}, {`true`, `false`}, {`"WS"`, `"TCP"`}, {`"WS"`, `"WSS"`},
		{`"number":"200"`, `"number":"300"`}, {`"MakeCall"`, `"BlindTransfer"`}, {`"MakeCall"`, `"MuteTransfer"`},
		{`"number":"200"`, `"number":"200","targetUri":"sip:200@offsite"`},
		{`"nodes":[`, `"nodes":[{"id":"other","type":"trunk","data":{}},`},
	} {
		check(strings.Replace(flow, pair[0], pair[1], 1), false)
	}
	for _, field := range []string{`"wsWebRTC":1`, `"wsWebRTC":null`, `"pbxHost":"host"`, `"pbxPort":"80"`, `"pbxProfileId":"abc"`, `"natBindIp":"127.0.0.1"`, `"registerAuth":true`, `"authPassword":"pw"`, `"tlsCertFile":"cert"`, `"srtp":true`, `"startDn":"1"`, `"wsPath":"//sip"`} {
		check(strings.Replace(flow, `"dn":`, field+`,"dn":`, 1), false)
	}
	check(strings.Replace(flow, `"wsPeerDn":"200"`, `"wsWebRTC":true`, 1), false)
}

func TestWebSocketEndpoint(t *testing.T) {
	for _, tc := range []struct{ data, port, path string }{
		{`"pbxTransport":"WS"`, "80", "/"},
		{`"pbxTransport":"wss","wsPath":"/asterisk/ws"`, "443", "/asterisk/ws"},
		{`"pbxTransport":"WS","pbxPort":"8088","wsPath":"/v1/sip-1.0/"`, "8088", "/v1/sip-1.0/"},
		{`"pbxTransport":"TLS"`, "", ""},
	} {
		graph, err := ParseScenario(`{"nodes":[{"id":"a","type":"phone","data":{"dn":"100",` + tc.data + `}}]}`)
		if err != nil {
			t.Fatal(err)
		}
		cfg := graph.Instances["a"].Config
		if cfg.WSPath != tc.path || cfg.PBXPort != tc.port {
			t.Errorf("%s: got port %q, path %q", tc.data, cfg.PBXPort, cfg.WSPath)
		}
	}
}

func TestWebSocketPathDoesNotAcceptAnAuthorityOrPrivateQuery(t *testing.T) {
	for _, path := range []string{`"//other"`, `"/../ws"`, `"/a/./ws"`, `"ws://other"`, `"/ws?secret=token"`, `"/ws#test"`, `"/a\\b"`, `"/a%0d"`, `"/ws\r\n"`, `"/` + strings.Repeat("a", 1024) + `"`, `true`, `null`} {
		_, err := ParseScenario(`{"nodes":[{"id":"a","type":"trunk","data":{"pbxTransport":"WSS","wsPath":` + path + `}}]}`)
		if err == nil || !strings.Contains(err.Error(), "wsPath") || strings.Contains(err.Error(), "secret") {
			t.Errorf("expected redacted invalid path error for %s, got %v", path, err)
		}
	}
}
