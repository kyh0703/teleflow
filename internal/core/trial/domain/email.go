package domain

import (
	"regexp"
	"strings"
)

const trialAtom = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+"

var trialMailbox = regexp.MustCompile(`^` + trialAtom + `(\.` + trialAtom + `)*@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$`)

func NormalizeEmail(email string) (string, bool) {
	email = strings.Trim(email, " ")
	if len(email) > 254 || strings.IndexByte(email, '@') > 64 || !trialMailbox.MatchString(email) {
		return "", false
	}
	return strings.ToLower(email), true
}
