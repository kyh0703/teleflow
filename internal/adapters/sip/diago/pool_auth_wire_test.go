package diago

import (
	"context"
	"crypto/md5"
	"errors"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/icholy/digest"

	"teleflow/internal/core/execution/compiler"
)

func TestPoolRegistrationDigestOnWire(t *testing.T) {
	requireUDPNetworking(t)
	const accounts = `"dnAccounts":[{"dn":"0008","authId":"bob","password":" bob-secret "},{"dn":"0007","authId":"alice","password":"alice-secret"}]`
	for _, tc := range []struct {
		name, settings, username, password string
		rejected                           bool
	}{
		{"per DN", accounts, "bob", " bob-secret ", false},
		{"shared", `"authPassword":"shared-secret"`, "0008", "shared-secret", false},
		{"forbidden", accounts, "bob", " bob-secret ", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			peer := newNATLoopbackSocket(t)
			deadline, _ := ctx.Deadline()
			if err := peer.SetReadDeadline(deadline); err != nil {
				t.Fatal(err)
			}
			flow := `{"nodes":[{"id":"pool","type":"phonePool","data":{"register":true,"registerAuth":true,"startDn":"0007","endDn":"0008","cps":1,"maxCall":2,"concurrencyCall":1,` + tc.settings + `}}],"edges":[]}`
			graph, err := compiler.ParseScenario(flow)
			if err != nil {
				t.Fatal(err)
			}
			ex, _ := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port, graph.Instances["pool"].Config)
			if tc.settings == accounts {
				inst, err := ex.im.GetInstance("pool")
				if err != nil {
					t.Fatal(err)
				}
				if _, err := buildOutboundInviteOptionsForDN(ctx, inst, "0009"); err == nil {
					t.Fatal("unlisted DN must not fall back to a different account")
				}
			}
			respond := func(req *sip.Request, addr *net.UDPAddr, status int, challenge string) {
				t.Helper()
				res := sip.NewResponseFromRequest(req, status, sipResponseReasonPhrase(status), nil)
				if challenge != "" {
					res.AppendHeader(sip.NewHeader(challenge, `Digest realm="pool", nonce="retry", algorithm=MD5`))
				}
				if _, err := peer.WriteToUDP([]byte(res.String()), addr); err != nil {
					t.Fatal(err)
				}
			}
			challenge := func(method sip.RequestMethod) (*sip.Request, *net.UDPAddr) {
				t.Helper()
				first, addr := readCorrelationWireRequest(t, peer, method)
				if first.GetHeader("Authorization") != nil || first.GetHeader("Proxy-Authorization") != nil {
					t.Fatal("credential sent before the SIP challenge")
				}
				header := "Authorization"
				if method == sip.INVITE {
					header = "Proxy-Authorization"
					respond(first, addr, 407, "Proxy-Authenticate")
					readCorrelationWireRequest(t, peer, sip.ACK)
				} else {
					respond(first, addr, 401, "WWW-Authenticate")
				}
				retry, addr := readCorrelationWireRequest(t, peer, method)
				if len(retry.GetHeaders("Contact")) != 1 || retry.From().Address.User != "0008" || retry.Contact().Address.User != "0008" || method == sip.REGISTER && retry.To().Address.User != "0008" {
					t.Fatal("Digest account replaced the calling DN in SIP headers")
				}
				cred, err := digest.ParseCredentials(headerValue(retry.GetHeader(header)))
				hash := func(v string) string { return fmt.Sprintf("%x", md5.Sum([]byte(v))) }
				uri := retry.Recipient.String()
				want := hash(hash(tc.username+":pool:"+tc.password) + ":retry:" + hash(string(method)+":"+uri))
				if err != nil || cred.Username != tc.username || cred.URI != uri || cred.Response != want || strings.Contains(retry.String(), tc.password) {
					t.Fatalf("invalid %s Digest retry", method)
				}
				return retry, addr
			}
			registered := make(chan error, 1)
			go func() {
				_, err := ex.im.StartPoolRegistrationTx(ctx, "pool", "0008")
				registered <- err
			}()
			req, addr := challenge(sip.REGISTER)
			if tc.rejected {
				respond(req, addr, 403, "")
				err := <-registered
				var rejection *diago.RegisterResponseError
				if !errors.As(err, &rejection) || rejection.StatusCode() != 403 || strings.Contains(err.Error(), tc.password) {
					t.Fatal("expected a redacted SIP 403 registration failure")
				}
				return
			}
			respond(req, addr, 200, "")
			if err := <-registered; err != nil {
				t.Fatal(err)
			}
			if err := ex.executeMakeCall(ctx, "pool", &GraphNode{Number: "700", Data: map[string]any{"sourceDn": "0008"}}); err != nil {
				t.Fatal(err)
			}
			invite, addr := challenge(sip.INVITE)
			respond(invite, addr, 486, "")
			readCorrelationWireRequest(t, peer, sip.ACK)
			err = ex.executeConnected(ctx, "pool", &GraphNode{}, time.Second)
			var busy *sipgo.ErrDialogResponse
			if !errors.As(err, &busy) || busy.Res.StatusCode != 486 {
				t.Fatalf("expected final busy response, got %v", err)
			}
			cleaned := make(chan struct{})
			defer func() { <-cleaned }()
			go func() {
				defer close(cleaned)
				registered <- ex.im.Cleanup()
			}()
			last, addr := challenge(sip.REGISTER)
			if last.CallID().Value() != req.CallID().Value() || headerValue(last.GetHeader("Expires")) != "0" {
				t.Fatal("unregistration lost binding identity or expiry")
			}
			respond(last, addr, 200, "")
			if err := <-registered; err != nil {
				t.Fatal(err)
			}
		})
	}
}
