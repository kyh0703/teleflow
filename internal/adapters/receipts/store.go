package receipts

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"

	"teleflow/internal/core/sales/domain"
	"teleflow/internal/core/sales/ports"
)

var errReceiptDirectory = errors.New("receipts directory must be an existing private directory")

type Store struct {
	root *os.Root
}

func Open(path string) (*Store, error) {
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
	return &Store{root: root}, nil
}

func (s *Store) Close() error { return s.root.Close() }

func (s *Store) Has(ctx context.Context, sessionID, paymentLinkID, priceID string) (bool, error) {
	name := sessionID + ".json"
	info, err := s.root.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
		return false, errors.New("existing receipt is not a private regular file")
	}
	file, err := s.root.Open(name)
	if err != nil {
		return false, err
	}
	defer file.Close()
	receipt, err := domain.DecodeReceipt(file)
	if err != nil {
		return false, err
	}
	if receipt.SessionID != sessionID || receipt.PaymentLinkID != paymentLinkID || receipt.PriceID != priceID {
		return false, errors.New("existing receipt does not match checkout configuration")
	}
	return true, s.sync()
}

func (s *Store) Save(ctx context.Context, receipt domain.Receipt) error {
	published, err := s.publish(receipt)
	if err != nil {
		return err
	}
	if published {
		return s.sync()
	}
	found, err := s.Has(ctx, receipt.SessionID, receipt.PaymentLinkID, receipt.PriceID)
	if err != nil {
		return err
	}
	if !found {
		return errors.New("receipt disappeared before it was acknowledged")
	}
	return nil
}

func (s *Store) publish(receipt domain.Receipt) (published bool, err error) {
	tmp := ".receipt-" + rand.Text()
	file, err := s.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return false, err
	}
	defer func() {
		err = errors.Join(err, s.root.Remove(tmp))
	}()
	writeErr := json.NewEncoder(file).Encode(receipt)
	if writeErr == nil {
		writeErr = file.Sync()
	}
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return false, err
	}
	if err := s.root.Link(tmp, receipt.SessionID+".json"); err != nil {
		if errors.Is(err, os.ErrExist) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

func (s *Store) sync() error {
	dir, err := s.root.Open(".")
	if err != nil {
		return err
	}
	return errors.Join(dir.Sync(), dir.Close())
}

var _ ports.ReceiptStore = (*Store)(nil)
