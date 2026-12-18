package domain_test

import (
	"strings"
	"testing"

	"teleflow/internal/core/sales/domain"
)

func TestDecodeReceiptRejectsInvalidOrAmbiguousInput(t *testing.T) {
	const valid = `{"sessionId":"cs_test_order123","buyerName":"Ada Lovelace","buyerEmail":"Ada@example.com","purchaseDate":"2024-02-29","paymentLinkId":"plink_abc","priceId":"price_abc","amountMinor":29900,"currency":"usd"}`
	if _, err := domain.DecodeReceipt(strings.NewReader(valid)); err != nil {
		t.Fatal(err)
	}
	tests := map[string]string{
		"duplicate":         strings.Replace(valid, `"currency":"usd"`, `"currency":"usd","currency":"usd"`, 1),
		"unknown field":     strings.Replace(valid, `"currency":"usd"`, `"currency":"usd","opaque":true`, 1),
		"case mismatch":     strings.Replace(valid, `"currency"`, `"Currency"`, 1),
		"missing field":     strings.Replace(valid, `,"currency":"usd"`, ``, 1),
		"trailing data":     valid + "{}",
		"oversize":          valid + strings.Repeat(" ", 8192),
		"unsafe ID":         strings.Replace(valid, "cs_test_order123", "cs_test_../../order123", 1),
		"unsafe live ID":    strings.Replace(valid, "cs_test_order123", "cs_live_../../order123", 1),
		"unknown mode":      strings.Replace(valid, "cs_test_order123", "cs_other_order123", 1),
		"empty live ID":     strings.Replace(valid, "cs_test_order123", "cs_live_", 1),
		"invalid date":      strings.Replace(valid, "2024-02-29", "2023-02-29", 1),
		"noncanonical name": strings.Replace(valid, "Ada Lovelace", " Ada Lovelace", 1),
		"control in name":   strings.Replace(valid, "Ada Lovelace", `Ada\nLovelace`, 1),
		"malformed UTF-8":   strings.Replace(valid, "Ada Lovelace", "Ada\xff", 1),
		"email list":        strings.Replace(valid, "Ada@example.com", "Ada@example.com, other@example.com", 1),
		"email display":     strings.Replace(valid, "Ada@example.com", "Ada <Ada@example.com>", 1),
		"email null":        strings.Replace(valid, `"Ada@example.com"`, "null", 1),
		"wrong amount":      strings.Replace(valid, "29900", "29901", 1),
	}
	for name, raw := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := domain.DecodeReceipt(strings.NewReader(raw)); err == nil {
				t.Fatal("invalid receipt accepted")
			}
		})
	}
}
