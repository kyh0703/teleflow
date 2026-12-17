package license

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"filippo.io/edwards25519"
)

const (
	MaxFileSize   = 64 << 10
	format        = "teleflow-pro-v1."
	sandboxFormat = "teleflow-pro-sandbox-v1."
)

var encoding = base64.RawURLEncoding.Strict()

type claims struct {
	Name             string   `json:"name"`
	PurchasedRelease string   `json:"purchased_release"`
	LastPayment      string   `json:"last_payment"`
	Windows          []window `json:"windows"`
}

type window struct {
	From  string `json:"from"`
	Until string `json:"until"`
}

func Verify(raw []byte, publicKey string, releaseDate string) error {
	return verify(raw, publicKey, releaseDate, format)
}

func VerifySandbox(raw []byte, publicKey string, releaseDate string) error {
	return verify(raw, publicKey, releaseDate, sandboxFormat)
}

func verify(raw []byte, publicKey, releaseDate, envelope string) error {
	key, err := validateBuildMetadata(publicKey, releaseDate)
	if err != nil {
		return err
	}
	seat, err := authenticate(raw, key, envelope)
	if err != nil {
		return err
	}
	if releaseDate == seat.PurchasedRelease {
		return nil
	}
	for _, w := range seat.Windows {
		if releaseDate >= w.From && releaseDate < w.Until {
			return nil
		}
	}
	return errors.New("release date is not covered by the Pro license")
}

func ValidateBuildMetadata(publicKey string, releaseDate string) error {
	_, err := validateBuildMetadata(publicKey, releaseDate)
	return err
}

func validateBuildMetadata(publicKey string, releaseDate string) (ed25519.PublicKey, error) {
	if len(publicKey) != encoding.EncodedLen(ed25519.PublicKeySize) {
		return nil, errors.New("invalid license public key encoding")
	}
	key, err := encoding.DecodeString(publicKey)
	if err != nil || len(key) != ed25519.PublicKeySize {
		return nil, errors.New("invalid license public key encoding")
	}
	point, err := new(edwards25519.Point).SetBytes(key)
	if err != nil || !bytes.Equal(point.Bytes(), key) ||
		point.MultByCofactor(point).Equal(edwards25519.NewIdentityPoint()) == 1 {
		return nil, errors.New("invalid Ed25519 license public key")
	}
	if _, ok := date(releaseDate); !ok {
		return nil, errors.New("invalid build release date: expected UTC YYYY-MM-DD")
	}
	return ed25519.PublicKey(key), nil
}

func authenticate(raw []byte, key ed25519.PublicKey, envelope string) (claims, error) {
	if len(raw) == 0 || len(raw) > MaxFileSize {
		return claims{}, errors.New("invalid license file size")
	}
	raw = bytes.TrimSuffix(raw, []byte("\n"))
	sigStart := bytes.LastIndexByte(raw, '.')
	if !bytes.HasPrefix(raw, []byte(envelope)) || sigStart <= len(envelope) ||
		len(raw)-sigStart-1 != encoding.EncodedLen(ed25519.SignatureSize) || bytes.ContainsAny(raw, "\r\n") {
		return claims{}, errors.New("invalid license file format")
	}
	var sig [ed25519.SignatureSize]byte
	if n, err := encoding.Decode(sig[:], raw[sigStart+1:]); err != nil || n != len(sig) {
		return claims{}, errors.New("invalid license signature encoding")
	}
	if !ed25519.Verify(key, raw[:sigStart], sig[:]) {
		return claims{}, errors.New("invalid license signature")
	}
	encoded := raw[len(envelope):sigStart]
	payload := make([]byte, encoding.DecodedLen(len(encoded)))
	n, err := encoding.Decode(payload, encoded)
	if err != nil {
		return claims{}, errors.New("invalid license payload encoding")
	}
	payload = payload[:n]
	var seat claims
	if err := json.Unmarshal(payload, &seat); err != nil || !seat.valid() {
		return claims{}, errors.New("invalid license claims")
	}
	canonical, err := json.Marshal(seat)
	if err != nil || !bytes.Equal(payload, canonical) {
		return claims{}, errors.New("invalid license claims format")
	}
	return seat, nil
}

func (s claims) valid() bool {
	if !validName(s.Name) || len(s.Windows) == 0 {
		return false
	}
	if _, ok := date(s.PurchasedRelease); !ok || s.PurchasedRelease > s.Windows[0].From {
		return false
	}
	last := s.Windows[len(s.Windows)-1]
	if _, ok := date(s.LastPayment); !ok || s.LastPayment < last.From || s.LastPayment >= last.Until {
		return false
	}
	for i, w := range s.Windows {
		if _, ok := date(w.From); !ok {
			return false
		}
		if _, ok := date(w.Until); !ok || w.From >= w.Until || (i > 0 && s.Windows[i-1].Until >= w.From) {
			return false
		}
	}
	return true
}

func validName(name string) bool {
	return name != "" && len(name) <= 256 && utf8.ValidString(name) && name == strings.TrimSpace(name) &&
		strings.IndexFunc(name, func(r rune) bool { return !unicode.IsPrint(r) }) == -1
}

func date(s string) (time.Time, bool) {
	if len(s) != len(time.DateOnly) {
		return time.Time{}, false
	}
	d, err := time.Parse(time.DateOnly, s)
	return d, err == nil && d.Year() > 0
}
