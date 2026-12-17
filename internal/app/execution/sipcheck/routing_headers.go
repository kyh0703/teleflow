package sipcheck

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"teleflow/internal/core/execution/ports"
)

var routingAssertionSyntax = regexp.MustCompile(`(?i)^(TX|RX)\s+(REQUEST-URI|FROM|P-ASSERTED-IDENTITY|PRIVACY|HISTORY-INFO|DIVERSION)\s+(=|HAS|FIRST|PRESENT|ABSENT|SAME)(?:\s+([^\s;]+))?$`)

type routingAssertion struct {
	inbound                   bool
	field, operator, expected string
}

func parseRoutingAssertions(raw string) ([]routingAssertion, error) {
	if strings.Count(raw, ";") >= 16 {
		return nil, errors.New("LINK WHERE allows at most 16 header assertions")
	}
	var result []routingAssertion
	for text := range strings.SplitSeq(raw, ";") {
		parts := routingAssertionSyntax.FindStringSubmatch(strings.TrimSpace(text))
		if parts == nil {
			return nil, fmt.Errorf("LINK WHERE assertion %d: use TX or RX, a supported field, and =, HAS, FIRST, PRESENT, ABSENT, or SAME", len(result)+1)
		}
		a := routingAssertion{inbound: strings.EqualFold(parts[1], "RX"), field: strings.ToUpper(parts[2]), operator: strings.ToUpper(parts[3]), expected: parts[4]}
		switch a.operator {
		case "=", "HAS", "FIRST":
			if a.expected == "" || len(a.expected) > 256 || strings.ContainsFunc(a.expected, func(r rune) bool { return r < '!' || r > '~' || r == '"' }) {
				return nil, fmt.Errorf("LINK WHERE %s requires one unquoted user or token", a.operator)
			}
			if a.operator == "FIRST" && a.field != "HISTORY-INFO" && a.field != "DIVERSION" {
				return nil, errors.New("LINK WHERE FIRST is only valid for HISTORY-INFO or DIVERSION")
			}
			if a.field == "PRIVACY" {
				a.expected = strings.ToLower(a.expected)
			}
		case "PRESENT", "ABSENT", "SAME":
			if a.expected != "" {
				return nil, fmt.Errorf("LINK WHERE %s does not take a value", a.operator)
			}
			if a.operator == "SAME" && !a.inbound {
				return nil, errors.New("LINK WHERE SAME is only valid on RX and compares with the paired TX INVITE")
			}
		}
		result = append(result, a)
	}
	return result, nil
}

func RequiresRoutingHeaderChecks(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(e Expectation) bool { return e.link != nil && len(e.link.routing) != 0 })
}

func (a routingAssertion) String() string {
	direction := "TX"
	if a.inbound {
		direction = "RX"
	}
	text := direction + " " + a.field + " " + a.operator
	if a.expected != "" {
		text += " " + a.expected
	}
	return text
}

func (a routingAssertion) evaluate(origin, arrival map[string]ports.RoutingHeaderValue) RoutingHeaderEvidence {
	actual := origin
	e := RoutingHeaderEvidence{Direction: "sent", Field: a.field, Operator: a.operator, Expected: a.expected}
	if a.inbound {
		e.Direction, actual = "received", arrival
	}
	if actual == nil {
		e.Status = "unavailable"
		return e
	}
	value, exists := actual[a.field]
	if !exists {
		if a.operator == "ABSENT" {
			e.Status, e.Passed = "matched", true
		} else {
			e.Status = "missing"
		}
		return e
	}
	if value.Malformed || len(value.Values) == 0 {
		e.Status = "malformed"
		return e
	}
	e.Observed = value.Values
	var matches bool
	switch a.operator {
	case "PRESENT":
		matches = true
	case "ABSENT":
		e.Status = "unexpected"
		return e
	case "=":
		matches = !slices.ContainsFunc(value.Values, func(v string) bool { return v != a.expected })
	case "HAS":
		matches = slices.Contains(value.Values, a.expected)
	case "FIRST":
		matches = value.Values[0] == a.expected
	case "SAME":
		if origin == nil {
			e.Status = "unavailable"
			return e
		}
		source, present := origin[a.field]
		if !present {
			e.Status = "missing"
			return e
		}
		if source.Malformed || len(source.Values) == 0 {
			e.Status = "malformed"
			return e
		}
		e.Compared = source.Values
		if a.field == "PRIVACY" {
			matches = sameRoutingTokens(source.Values, value.Values)
		} else {
			matches = slices.Equal(source.Values, value.Values)
		}
	}
	e.Status, e.Passed = "mismatch", matches
	if matches {
		e.Status = "matched"
	}
	return e
}

func sameRoutingTokens(a, b []string) bool {
	return !slices.ContainsFunc(a, func(value string) bool { return !slices.Contains(b, value) }) &&
		!slices.ContainsFunc(b, func(value string) bool { return !slices.Contains(a, value) })
}

func routingFailure(a routingAssertion, evidence RoutingHeaderEvidence, origin, arrival linkInvite) CallFailure {
	leg := origin
	if a.inbound {
		leg = arrival
	}
	failure := CallFailure{CallID: leg.callID, Instance: leg.displayName(), Step: a.String(), Observed: strings.Join(evidence.Observed, ", ")}
	switch evidence.Status {
	case "unavailable":
		failure.Reason = "Header evidence was unavailable or more than one INVITE attempt could apply"
	case "missing":
		if a.operator == "SAME" && len(evidence.Observed) > 0 {
			failure.Reason = "Header is missing from the paired outbound INVITE"
		} else {
			failure.Reason = "Expected field is missing from the INVITE"
		}
	case "malformed":
		failure.Reason = "Cannot verify a malformed SIP field"
	case "unexpected":
		failure.Reason = "Field was present but should have been absent"
	default:
		failure.Reason = "SIP routing value did not match the expectation"
	}
	return failure
}
