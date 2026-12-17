package main

import (
	"crypto/ed25519"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"teleflow/internal/app/license"
	"teleflow/internal/app/sales"
)

func issuePaid(key ed25519.PrivateKey, receiptPath, releaseDate, outDir string, live bool) error {
	receipt, err := readPaidReceipt(receiptPath)
	if err != nil {
		return fmt.Errorf("read paid receipt: %w", err)
	}
	issue := license.IssueSandbox
	role := "test"
	if live {
		issue = license.Issue
		role = "live"
	}
	if receipt.IsLive() != live {
		return fmt.Errorf("this command requires a %s Checkout receipt", role)
	}
	data, err := issue(key, receipt.BuyerName, receipt.PurchaseDate, releaseDate)
	if err != nil {
		return err
	}
	if err := writeNew(filepath.Join(outDir, receipt.SessionID+".tfl"), data, 0600); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("paid license already exists in issue archive: %w", err)
		}
		return fmt.Errorf("write paid license to issue archive: %w", err)
	}
	return nil
}

func readPaidReceipt(path string) (sales.Receipt, error) {
	info, err := os.Stat(path)
	if err != nil {
		return sales.Receipt{}, withoutPath(err)
	}
	if !info.Mode().IsRegular() {
		return sales.Receipt{}, errors.New("expected a regular file")
	}
	if info.Size() > sales.MaxReceiptSize {
		return sales.Receipt{}, errors.New("file exceeds maximum size")
	}
	file, err := os.Open(path)
	if err != nil {
		return sales.Receipt{}, withoutPath(err)
	}
	receipt, decodeErr := sales.DecodeReceipt(file)
	closeErr := withoutPath(file.Close())
	if decodeErr != nil {
		return sales.Receipt{}, errors.New("invalid Checkout receipt JSON or fields")
	}
	return receipt, closeErr
}
