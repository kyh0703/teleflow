package license

import (
	"bytes"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"time"
)

func Issue(key ed25519.PrivateKey, name, purchaseDate, purchasedRelease string) ([]byte, error) {
	return issue(key, name, purchaseDate, purchasedRelease, format)
}

func IssueSandbox(key ed25519.PrivateKey, name, purchaseDate, purchasedRelease string) ([]byte, error) {
	return issue(key, name, purchaseDate, purchasedRelease, sandboxFormat)
}

func issue(key ed25519.PrivateKey, name, purchaseDate, purchasedRelease, envelope string) ([]byte, error) {
	if len(key) != ed25519.PrivateKeySize {
		return nil, errors.New("invalid license signing key")
	}
	if !validName(name) {
		return nil, errors.New("invalid licensee name: expected 1–256 bytes of printable text")
	}
	purchase, ok := date(purchaseDate)
	if !ok || purchase.Year() == 9999 {
		return nil, errors.New("invalid purchase date: expected UTC YYYY-MM-DD with room for one year of updates")
	}
	if _, ok := date(purchasedRelease); !ok || purchasedRelease > purchaseDate {
		return nil, errors.New("invalid purchased release date: expected UTC YYYY-MM-DD on or before purchase")
	}
	return sign(claims{
		Name:             name,
		PurchasedRelease: purchasedRelease,
		LastPayment:      purchaseDate,
		Windows:          []window{{From: purchaseDate, Until: anniversary(purchase)}},
	}, key, envelope)
}

func Renew(raw []byte, key ed25519.PrivateKey, renewalDate string) ([]byte, error) {
	if len(key) != ed25519.PrivateKeySize {
		return nil, errors.New("invalid license signing key")
	}
	envelope := format
	if bytes.HasPrefix(raw, []byte(sandboxFormat)) {
		envelope = sandboxFormat
	}
	seat, err := authenticate(raw, key.Public().(ed25519.PublicKey), envelope)
	if err != nil {
		return nil, err
	}
	renewal, ok := date(renewalDate)
	if !ok || renewalDate < seat.LastPayment {
		return nil, errors.New("invalid renewal date: expected UTC YYYY-MM-DD on or after the last payment")
	}
	last := &seat.Windows[len(seat.Windows)-1]
	if renewalDate <= last.Until {
		end, _ := date(last.Until)
		if end.Year() == 9999 {
			return nil, errors.New("invalid renewal date: not enough room for one year of updates")
		}
		last.Until = anniversary(end)
	} else {
		if renewal.Year() == 9999 {
			return nil, errors.New("invalid renewal date: not enough room for one year of updates")
		}
		seat.Windows = append(seat.Windows, window{From: renewalDate, Until: anniversary(renewal)})
	}
	seat.LastPayment = renewalDate
	return sign(seat, key, envelope)
}

func anniversary(start time.Time) string {
	year, month, day := start.Date()
	if month == time.February && day == 29 {
		return time.Date(year+1, month, 28, 0, 0, 0, 0, time.UTC).Format(time.DateOnly)
	}
	return start.AddDate(1, 0, 0).Format(time.DateOnly)
}

func sign(seat claims, key ed25519.PrivateKey, envelope string) ([]byte, error) {
	payload, err := json.Marshal(seat)
	if err != nil {
		return nil, errors.New("could not encode license claims")
	}
	size := len(envelope) + encoding.EncodedLen(len(payload)) + 1 + encoding.EncodedLen(ed25519.SignatureSize) + 1
	if size > MaxFileSize {
		return nil, errors.New("license exceeds maximum file size")
	}
	raw := append(make([]byte, 0, size), envelope...)
	raw = encoding.AppendEncode(raw, payload)
	sig := ed25519.Sign(key, raw)
	raw = append(raw, '.')
	raw = encoding.AppendEncode(raw, sig)
	return append(raw, '\n'), nil
}
