package domain

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/mail"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	MaxReceiptSize = 8192
	ProAmountMinor = 29900
	ProCurrency    = "usd"
)

var errReceiptJSON = errors.New("invalid receipt JSON")

type Receipt struct {
	SessionID     string `json:"sessionId"`
	BuyerName     string `json:"buyerName"`
	BuyerEmail    string `json:"buyerEmail"`
	PurchaseDate  string `json:"purchaseDate"`
	PaymentLinkID string `json:"paymentLinkId"`
	PriceID       string `json:"priceId"`
	AmountMinor   int64  `json:"amountMinor"`
	Currency      string `json:"currency"`
}

func (r Receipt) IsLive() bool { return StripeSessionID(r.SessionID, true) }

func (r Receipt) Validate() error {
	switch {
	case !StripeSessionID(r.SessionID, false) && !r.IsLive():
		return errors.New("receipt must identify a test or live Checkout Session")
	case !StripeID(r.PaymentLinkID, "plink_"):
		return errors.New("receipt must identify a Payment Link")
	case !StripeID(r.PriceID, "price_"):
		return errors.New("receipt must identify a price")
	case r.AmountMinor != ProAmountMinor || r.Currency != ProCurrency:
		return errors.New("receipt must record a USD 299.00 subtotal")
	case !ValidPurchaseDate(r.PurchaseDate):
		return errors.New("receipt purchase date must be UTC YYYY-MM-DD")
	case !validName(r.BuyerName):
		return errors.New("receipt buyer name is invalid")
	case !validEmail(r.BuyerEmail):
		return errors.New("receipt buyer email is invalid")
	default:
		return nil
	}
}

func DecodeReceipt(input io.Reader) (Receipt, error) {
	raw, err := io.ReadAll(io.LimitReader(input, MaxReceiptSize+1))
	if err != nil {
		return Receipt{}, errors.New("could not read receipt")
	}
	if len(raw) > MaxReceiptSize || !utf8.Valid(raw) {
		return Receipt{}, errReceiptJSON
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	if start, err := dec.Token(); err != nil || start != json.Delim('{') {
		return Receipt{}, errReceiptJSON
	}
	var receipt Receipt
	seen := make(map[string]bool, 8)
	for dec.More() {
		token, err := dec.Token()
		key, ok := token.(string)
		if err != nil || !ok || seen[key] {
			return Receipt{}, errReceiptJSON
		}
		seen[key] = true
		var field any
		switch key {
		case "sessionId":
			field = &receipt.SessionID
		case "buyerName":
			field = &receipt.BuyerName
		case "buyerEmail":
			field = &receipt.BuyerEmail
		case "purchaseDate":
			field = &receipt.PurchaseDate
		case "paymentLinkId":
			field = &receipt.PaymentLinkID
		case "priceId":
			field = &receipt.PriceID
		case "amountMinor":
			field = &receipt.AmountMinor
		case "currency":
			field = &receipt.Currency
		default:
			return Receipt{}, errReceiptJSON
		}
		if err := dec.Decode(field); err != nil {
			return Receipt{}, errReceiptJSON
		}
	}
	if end, err := dec.Token(); err != nil || end != json.Delim('}') {
		return Receipt{}, errReceiptJSON
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return Receipt{}, errReceiptJSON
	}
	if err := receipt.Validate(); err != nil {
		return Receipt{}, err
	}
	return receipt, nil
}

func NormalizeEmail(email string) string {
	email = strings.TrimSpace(email)
	at := strings.LastIndexByte(email, '@')
	if at < 0 {
		return email
	}
	return email[:at+1] + strings.ToLower(email[at+1:])
}

func ValidPurchaseDate(value string) bool {
	if len(value) != len(time.DateOnly) {
		return false
	}
	date, err := time.Parse(time.DateOnly, value)
	return err == nil && date.Year() > 0 && date.Year() <= 9998
}

func StripeSessionID(value string, live bool) bool {
	if live {
		return StripeID(value, "cs_live_")
	}
	return StripeID(value, "cs_test_")
}

func StripeID(value, prefix string) bool {
	return len(value) <= 255 && StripeToken(value, prefix)
}

func StripeToken(value, prefix string) bool {
	suffix, ok := strings.CutPrefix(value, prefix)
	if !ok || suffix == "" {
		return false
	}
	for i := range len(suffix) {
		c := suffix[i]
		if !(c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

func validName(name string) bool {
	return name != "" && len(name) <= 256 && name == strings.TrimSpace(name) &&
		strings.IndexFunc(name, func(r rune) bool { return !unicode.IsPrint(r) || r == utf8.RuneError }) == -1
}

func validEmail(email string) bool {
	if len(email) > 254 || strings.ContainsRune(email, utf8.RuneError) {
		return false
	}
	address, err := mail.ParseAddress(email)
	if err != nil || address.Address != email || address.Name != "" {
		return false
	}
	at := strings.LastIndexByte(email, '@')
	if at <= 0 || at > 64 {
		return false
	}
	domainName := email[at+1:]
	if !strings.Contains(domainName, ".") {
		return false
	}
	for label := range strings.SplitSeq(domainName, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for i := range len(label) {
			c := label[i]
			if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
				return false
			}
		}
	}
	return true
}
