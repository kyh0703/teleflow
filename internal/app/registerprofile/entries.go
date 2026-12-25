package registerprofile

import (
	"math"
	"slices"
	"strings"
	"unicode"

	"teleflow/internal/core/execution/domain"
)

const (
	maxAccounts      = 10000
	maxRanges        = 64
	maxRangeDNs      = 10000
	maxNameBytes     = 128
	maxDNBytes       = 64
	maxAuthIDBytes   = 255
	maxPasswordBytes = 255
)

type entries struct {
	Interval int            `json:"interval"`
	Default  *DefaultInput  `json:"default,omitempty"`
	Accounts []AccountInput `json:"accounts"`
	Ranges   []RangeInput   `json:"ranges"`
}

func normalizeName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || strings.ContainsFunc(name, unicode.IsControl) {
		return "", ErrInvalid
	}
	return name, nil
}

func nameKey(name string) string {
	return strings.ToLower(strings.ToUpper(name))
}

func validInterval(interval int) bool {
	return interval >= 0 && uint64(interval) <= math.MaxUint32
}

func validAuthID(id string) bool {
	return !strings.ContainsAny(id, "\\\"") && !strings.ContainsFunc(id, unicode.IsControl)
}

func validPassword(password string) bool {
	return !strings.ContainsFunc(password, unicode.IsControl)
}

func normalizeEntries(fallback *DefaultInput, accounts []AccountInput, ranges []RangeInput) (entries, int, error) {
	if len(accounts) > maxAccounts || len(ranges) > maxRanges {
		return entries{}, 0, ErrInvalid
	}
	next := entries{Accounts: make([]AccountInput, len(accounts)), Ranges: make([]RangeInput, len(ranges))}
	if fallback != nil {
		next.Default = &DefaultInput{AuthID: strings.TrimSpace(fallback.AuthID), Password: fallback.Password}
	}
	dnCount := len(accounts)
	for i, span := range ranges {
		span.StartDN, span.EndDN = strings.TrimSpace(span.StartDN), strings.TrimSpace(span.EndDN)
		size, ok := rangeSize(span.StartDN, span.EndDN)
		if !ok || next.overlaps(span, i) {
			return entries{}, 0, ErrInvalid
		}
		next.Ranges[i] = span
		dnCount += size
	}
	seen := make(map[string]struct{}, len(accounts))
	for i, account := range accounts {
		dn := strings.TrimSpace(account.DN)
		if _, duplicate := seen[dn]; duplicate || dn == "" || next.rangeFor(dn) >= 0 {
			return entries{}, 0, ErrInvalid
		}
		seen[dn] = struct{}{}
		next.Accounts[i] = AccountInput{DN: dn, AuthID: strings.TrimSpace(account.AuthID), Password: account.Password}
	}
	return next, dnCount, nil
}

func rangeSize(start, end string) (int, bool) {
	if start == "" || len(start) != len(end) || !isDigits(start) || !isDigits(end) || end < start {
		return 0, false
	}
	span := 0
	for i := range len(start) {
		span = span*10 + int(end[i]) - int(start[i])
		if span >= maxRangeDNs {
			return 0, false
		}
	}
	return span + 1, true
}

func isDigits(value string) bool {
	for i := range len(value) {
		if value[i] < '0' || value[i] > '9' {
			return false
		}
	}
	return true
}

func (e entries) wellFormed() bool {
	if e.Default != nil && (!validAuthID(e.Default.AuthID) || !validPassword(e.Default.Password)) {
		return false
	}
	for _, account := range e.Accounts {
		if account.DN == "*" || strings.ContainsFunc(account.DN, unicode.IsControl) || !validAuthID(account.AuthID) || !validPassword(account.Password) {
			return false
		}
	}
	for _, span := range e.Ranges {
		if !validPassword(span.Password) {
			return false
		}
	}
	return true
}

func (e entries) withinLimits() bool {
	if e.Default != nil && (len(e.Default.AuthID) > maxAuthIDBytes || len(e.Default.Password) > maxPasswordBytes) {
		return false
	}
	for _, account := range e.Accounts {
		if len(account.DN) > maxDNBytes || len(account.AuthID) > maxAuthIDBytes || len(account.Password) > maxPasswordBytes {
			return false
		}
	}
	for _, span := range e.Ranges {
		if len(span.StartDN) > maxDNBytes || len(span.Password) > maxPasswordBytes {
			return false
		}
	}
	return true
}

func (e entries) overlaps(span RangeInput, count int) bool {
	return slices.ContainsFunc(e.Ranges[:count], func(other RangeInput) bool {
		return len(other.StartDN) == len(span.StartDN) && span.StartDN <= other.EndDN && other.StartDN <= span.EndDN
	})
}

func inRange(span RangeInput, dn string) bool {
	return len(span.StartDN) == len(dn) && isDigits(dn) && span.StartDN <= dn && dn <= span.EndDN
}

func (e entries) rangeFor(dn string) int {
	return slices.IndexFunc(e.Ranges, func(span RangeInput) bool { return inRange(span, dn) })
}

func (e *entries) inherit(stored entries) error {
	if e.Default != nil && e.Default.Password == "" {
		if stored.Default == nil {
			return ErrInvalid
		}
		e.Default.Password = stored.Default.Password
	}
	var passwords map[string]string
	for i := range e.Accounts {
		if e.Accounts[i].Password != "" {
			continue
		}
		if passwords == nil {
			passwords = make(map[string]string, len(stored.Accounts))
			for _, account := range stored.Accounts {
				passwords[account.DN] = account.Password
			}
		}
		password, ok := passwords[e.Accounts[i].DN]
		if !ok {
			return ErrInvalid
		}
		e.Accounts[i].Password = password
	}
	for i := range e.Ranges {
		if e.Ranges[i].Password != "" {
			continue
		}
		kept := slices.IndexFunc(stored.Ranges, func(span RangeInput) bool {
			return span.StartDN == e.Ranges[i].StartDN && span.EndDN == e.Ranges[i].EndDN
		})
		if kept < 0 {
			return ErrInvalid
		}
		e.Ranges[i].Password = stored.Ranges[kept].Password
	}
	return nil
}

func (e entries) equal(other entries) bool {
	if (e.Default == nil) != (other.Default == nil) || e.Default != nil && *e.Default != *other.Default {
		return false
	}
	return e.Interval == other.Interval && slices.Equal(e.Accounts, other.Accounts) && slices.Equal(e.Ranges, other.Ranges)
}

func (e entries) match(dns []string, overlay *domain.RegisterOverlay) error {
	accounts := make(map[string]int, len(e.Accounts))
	for i, account := range e.Accounts {
		accounts[account.DN] = i
	}
	var unmatched map[string]struct{}
	for _, dn := range dns {
		if _, done := overlay.Accounts[dn]; done {
			continue
		}
		if account, ok := e.account(accounts, dn); ok {
			if !validAuthID(account.AuthID) || !validPassword(account.Password) {
				return ErrInvalid
			}
			overlay.Accounts[dn] = account
			continue
		}
		if _, reported := unmatched[dn]; reported {
			continue
		}
		if unmatched == nil {
			unmatched = make(map[string]struct{})
		}
		unmatched[dn] = struct{}{}
		overlay.Unmatched = append(overlay.Unmatched, dn)
	}
	return nil
}

func (e entries) account(accounts map[string]int, dn string) (domain.DNAccount, bool) {
	if dn == "" {
		return domain.DNAccount{}, false
	}
	authID, password := "", ""
	if i, ok := accounts[dn]; ok {
		authID, password = e.Accounts[i].AuthID, e.Accounts[i].Password
	} else if i := e.rangeFor(dn); i >= 0 {
		password = e.Ranges[i].Password
	} else if e.Default != nil {
		authID, password = e.Default.AuthID, e.Default.Password
	} else {
		return domain.DNAccount{}, false
	}
	if authID == "" {
		authID = dn
	}
	return domain.DNAccount{AuthID: authID, Password: password}, true
}
