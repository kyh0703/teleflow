package sales

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
)

var errReceiptDirectory = errors.New("receipts directory must be an existing private directory")

func openReceipts(path string) (*os.Root, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0o077 != 0 {
		return nil, errReceiptDirectory
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, errReceiptDirectory
	}
	opened, err := root.Stat(".")
	if err != nil || !os.SameFile(info, opened) || opened.Mode().Perm()&0o077 != 0 {
		_ = root.Close()
		return nil, errReceiptDirectory
	}
	return root, nil
}

func existingReceipt(root *os.Root, session, link, price string) (bool, error) {
	name := session + ".json"
	info, err := root.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
		return false, errors.New("existing receipt is not a private regular file")
	}
	file, err := root.Open(name)
	if err != nil {
		return false, err
	}
	defer file.Close()
	receipt, err := DecodeReceipt(file)
	if err != nil {
		return false, err
	}
	if receipt.SessionID != session || receipt.PaymentLinkID != link || receipt.PriceID != price {
		return false, errors.New("existing receipt does not match checkout configuration")
	}
	return true, syncReceipts(root)
}

func saveReceipt(root *os.Root, receipt Receipt) error {
	published, err := publishReceipt(root, receipt)
	if err != nil {
		return err
	}
	if published {
		return syncReceipts(root)
	}
	found, err := existingReceipt(root, receipt.SessionID, receipt.PaymentLinkID, receipt.PriceID)
	if err != nil {
		return err
	}
	if !found {
		return errors.New("receipt disappeared before it was acknowledged")
	}
	return nil
}

func publishReceipt(root *os.Root, receipt Receipt) (published bool, err error) {
	tmp := ".receipt-" + rand.Text()
	file, err := root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return false, err
	}
	defer func() {
		err = errors.Join(err, root.Remove(tmp))
	}()

	writeErr := json.NewEncoder(file).Encode(receipt)
	if writeErr == nil {
		writeErr = file.Sync()
	}
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return false, err
	}
	if err := root.Link(tmp, receipt.SessionID+".json"); err != nil {
		if errors.Is(err, os.ErrExist) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

func syncReceipts(root *os.Root) error {
	dir, err := root.Open(".")
	if err != nil {
		return err
	}
	return errors.Join(dir.Sync(), dir.Close())
}
