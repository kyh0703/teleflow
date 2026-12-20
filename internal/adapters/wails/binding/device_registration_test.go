package binding

import (
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/adapters/sip/diago"
)

func TestDeviceRegistrationDrainsWithoutScenarioService(t *testing.T) {
	pbx, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer pbx.Close()
	if err := pbx.SetDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	engine := NewEngineBinding(nil)
	engine.ctx = t.Context()
	defer CloseDeviceRegistrations(engine)
	request := diago.DeviceRequest{
		Profile:  diago.PBXProbeProfile{Host: "127.0.0.1", Port: pbx.LocalAddr().(*net.UDPAddr).Port, Transport: "UDP"},
		DeviceID: "gw01", Interval: 300,
	}
	if err := engine.StartDeviceRegistration("hq", request); err != nil {
		t.Fatal(err)
	}
	respond := func(removing bool) string {
		t.Helper()
		var packet [4096]byte
		n, addr, err := pbx.ReadFromUDP(packet[:])
		if err != nil {
			t.Fatal(err)
		}
		msg, err := sip.ParseMessage(packet[:n])
		if err != nil {
			t.Fatal(err)
		}
		req, ok := msg.(*sip.Request)
		if !ok || req.Method != sip.REGISTER || req.To().Address.User != request.DeviceID || req.Contact() == nil || req.Contact().Address.Wildcard {
			t.Fatal("expected a device-specific REGISTER")
		}
		expires, found := req.Contact().Params.Get("expires")
		if !found && req.GetHeader("Expires") != nil {
			expires = req.GetHeader("Expires").Value()
		}
		if (expires == "0") != removing {
			t.Fatalf("removing=%v, expires=%q", removing, expires)
		}
		response := sip.NewResponseFromRequest(req, 200, "OK", nil)
		if _, err := pbx.WriteToUDP([]byte(response.String()), addr); err != nil {
			t.Fatal(err)
		}
		return req.Contact().Address.String()
	}
	contact := respond(false)
	tick := time.NewTicker(5 * time.Millisecond)
	defer tick.Stop()
	deadline := time.After(2 * time.Second)
	for engine.DeviceRegistrations()["hq"].Phase != "registered" {
		select {
		case <-deadline:
			t.Fatalf("not registered: %s", engine.DeviceRegistrations()["hq"].Error)
		case <-tick.C:
		}
	}
	done := make(chan struct{})
	go func() {
		CloseDeviceRegistrations(engine)
		close(done)
	}()
	if removed := respond(true); removed != contact {
		t.Fatalf("removed %s instead of %s", removed, contact)
	}
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("workspace shutdown did not drain registrations")
	}
	if err := engine.StartDeviceRegistration("hq", request); err == nil {
		t.Fatal("closed workspace accepted another registration")
	}
}
