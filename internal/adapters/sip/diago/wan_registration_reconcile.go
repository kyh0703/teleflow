package diago

import (
	"context"
	"errors"
	"fmt"
	"net/netip"
	"strconv"
	"strings"

	"github.com/emiago/sipgo/sip"
)

var errRegisterOutcomeUnknown = errors.New("REGISTER outcome unknown")

func registerSendFailure(err error) error {
	if errors.Is(err, sip.ErrTransactionTransport) {
		return registerNoFinalResponse(err)
	}
	return err
}

func registerNoFinalResponse(err error) error {
	if err == nil {
		return errRegisterOutcomeUnknown
	}
	return fmt.Errorf("%w: %w", errRegisterOutcomeUnknown, err)
}

func (t *managedRegisterTransaction) reconcileWANRegistration(ctx context.Context, next *sip.Request, old *sip.ContactHeader, uncertain error) error {
	query := cloneRegisterRequestForRetry(next)
	query.RemoveHeader("Contact")
	query.RemoveHeader("Expires")
	queryCtx, cancel := context.WithTimeout(ctx, registerRefreshAttemptTimeout)
	defer cancel()
	res, err := t.exchangeRegister(queryCtx, query)
	if err != nil {
		return fmt.Errorf("%w; could not read current bindings: %w", uncertain, err)
	}

	var haveOld, haveNew bool
	newContact := next.Contact().Address
	for _, header := range res.GetHeaders("contact") {
		contact, ok := header.(*sip.ContactHeader)
		if !ok {
			return fmt.Errorf("%w; registrar returned an invalid Contact", uncertain)
		}
		isOld := sameWANRegisterBinding(contact.Address, old.Address)
		isNew := sameWANRegisterBinding(contact.Address, newContact)
		if !isOld && !isNew {
			continue
		}
		if expires, ok := contact.Params.Get("expires"); ok {
			seconds, err := strconv.ParseUint(expires, 10, 32)
			if err != nil {
				return fmt.Errorf("%w; registrar returned an invalid Contact expiry", uncertain)
			}
			if seconds == 0 {
				continue
			}
		}
		haveOld = haveOld || isOld
		haveNew = haveNew || isNew
	}
	if haveNew && (!haveOld || sameWANRegisterBinding(old.Address, newContact)) {
		return nil
	}
	if haveOld && !haveNew {
		return errors.New("registrar kept the previous Contact after WAN IP update")
	}
	return fmt.Errorf("%w; registrar did not confirm the binding replacement", uncertain)
}

func sameWANRegisterBinding(a, b sip.Uri) bool {
	if a.Wildcard || b.Wildcard || a.User != b.User || a.Port != b.Port || !strings.EqualFold(a.Scheme, b.Scheme) {
		return false
	}
	addrA, errA := netip.ParseAddr(strings.Trim(a.Host, "[]"))
	addrB, errB := netip.ParseAddr(strings.Trim(b.Host, "[]"))
	return errA == nil && errB == nil && addrA.Unmap() == addrB.Unmap() &&
		strings.EqualFold(wanRegisterTransport(a), wanRegisterTransport(b))
}

func wanRegisterTransport(uri sip.Uri) string {
	transport, _ := uri.UriParams.Get("transport")
	if uri.IsEncrypted() && strings.EqualFold(transport, "ws") {
		return "wss"
	}
	if uri.IsEncrypted() && (transport == "" || strings.EqualFold(transport, "tcp")) {
		return "tls"
	}
	if transport == "" {
		return "udp"
	}
	return transport
}
