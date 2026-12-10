package diago

import (
	"net"
	"net/netip"
	"strconv"
	"strings"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

type registerSocketTrace struct {
	*sip.Request
	localSocket string
}

func registerLocalSocket(tx sip.ClientTransaction) string {
	if client, ok := tx.(*sip.ClientTx); ok {
		if conn := client.Connection(); conn != nil {
			if addr, ok := conn.LocalAddr().(*net.UDPAddr); ok {
				endpoint := addr.AddrPort()
				if endpoint.IsValid() && endpoint.Port() != 0 {
					return netip.AddrPortFrom(endpoint.Addr().Unmap(), endpoint.Port()).String()
				}
			}
		}
	}
	return ""
}

func captureNATRegister(direction string, msg sip.Message, localSocket string) *ports.NATRegisterTrace {
	if cseq := msg.CSeq(); cseq == nil || cseq.MethodName != sip.REGISTER {
		return nil
	}
	via := msg.Via()
	if via == nil || !strings.EqualFold(via.Transport, "UDP") {
		return nil
	}
	switch m := msg.(type) {
	case *sip.Request:
		if direction != "sent" || m.Method != sip.REGISTER {
			return nil
		}
		contact, removing := natRegisterContact(m)
		return &ports.NATRegisterTrace{Contact: contact, SentBy: sipNATEndpoint(via.Host, via.Port), LocalSocket: localSocket, Removing: removing}
	case *sip.Response:
		if direction != "received" {
			return nil
		}
		trace := &ports.NATRegisterTrace{}
		rport, _ := natHeaderParam(via.Params, "rport")
		if host, received := natHeaderParam(via.Params, "received"); received {
			if port, err := strconv.ParseUint(rport, 10, 16); err == nil {
				trace.Mapped = sipNATEndpoint(host, int(port))
			}
		}
		return trace
	default:
		return nil
	}
}

func natRegisterContact(req *sip.Request) (string, bool) {
	var uri string
	if contact := req.Contact(); contact != nil {
		address := contact.Address
		if address.Wildcard {
			return "*", true
		}
		if strings.EqualFold(address.Scheme, "sip") || strings.EqualFold(address.Scheme, "sips") {
			safe := sip.Uri{Scheme: address.Scheme, User: address.User, Host: address.Host, Port: address.Port}
			if transport, ok := natHeaderParam(address.UriParams, "transport"); ok {
				safe.UriParams = sip.HeaderParams{{K: "transport", V: transport}}
			}
			uri = safe.String()
		}
		if expiry, ok := natHeaderParam(contact.Params, "expires"); ok {
			return uri, natExpiryZero(expiry)
		}
	}
	expires := req.GetHeader("Expires")
	return uri, expires != nil && natExpiryZero(expires.Value())
}

func natExpiryZero(value string) bool {
	seconds, err := strconv.ParseUint(strings.TrimSpace(value), 10, 32)
	return err == nil && seconds == 0
}

func natHeaderParam(params sip.HeaderParams, name string) (string, bool) {
	for _, param := range params {
		if strings.EqualFold(param.K, name) {
			return param.V, true
		}
	}
	return "", false
}

func sipNATEndpoint(host string, port int) string {
	address, err := netip.ParseAddr(host)
	if err != nil || port <= 0 || port > 65535 {
		return ""
	}
	return netip.AddrPortFrom(address.Unmap(), uint16(port)).String()
}
