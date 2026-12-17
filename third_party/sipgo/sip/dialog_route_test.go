package sip

import "testing"

func TestApplyDialogRouteOverridesClonedContactDestination(t *testing.T) {
	var contact, proxy Uri
	if err := ParseUri("sip:callee@192.0.2.30:5060", &contact); err != nil {
		t.Fatal(err)
	}
	if err := ParseUri("sip:192.0.2.20:5070;lr", &proxy); err != nil {
		t.Fatal(err)
	}
	req := NewRequest(INVITE, contact).Clone()
	ApplyDialogRoute(req, []*RouteHeader{{Address: proxy}})
	if got := req.Destination(); got != "192.0.2.20:5070" {
		t.Errorf("loose-routed re-INVITE next hop = %s, want the proxy", got)
	}
	if req.Recipient.String() != contact.String() || req.Route().Address.String() != proxy.String() {
		t.Fatal("loose routing must retain the peer Contact as Request-URI and add the proxy Route")
	}
}
