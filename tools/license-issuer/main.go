package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"regexp"
	"strconv"

	"teleflow/internal/core/license"
)

const usage = `Usage: license-issuer <command> [flags]

  keygen --private PATH --public PATH
  issue --private PATH --name NAME --purchase-date YYYY-MM-DD --release-date YYYY-MM-DD --out PATH
  issue-paid --private PATH --receipt PATH --release-date YYYY-MM-DD --out-dir DIR
    Issues a sandbox license from a trusted seller-owned test Checkout receipt, never a customer-supplied file.
  issue-live-paid --private PATH --receipt PATH --release-date YYYY-MM-DD --out-dir DIR --confirm-checked
    Issues a production license from a trusted seller-owned live Checkout receipt, never a customer-supplied file.
    Confirm only after rechecking the payment, refunds, and disputes in the Stripe Dashboard.
  renew --private PATH --license PATH --renewal-date YYYY-MM-DD --out PATH
  build-flags --public PATH --release-date YYYY-MM-DD [--sandbox | --license-server HTTPS_ORIGIN]`

const maxKeyFileSize = 1024

var keyEncoding = base64.RawURLEncoding.Strict()

func main() {
	if err := runCommand(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func runCommand(args []string, stdout io.Writer) error {
	if len(args) == 0 {
		return errors.New(usage)
	}
	if len(args) == 1 && (args[0] == "--help" || args[0] == "-h") {
		_, err := fmt.Fprintln(stdout, usage)
		return err
	}

	command := args[0]
	livePaid := command == "issue-live-paid"
	flags := flag.NewFlagSet(command, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	var private, public, name, purchaseDate, releaseDate, original, renewalDate, out string
	var receipt, outDir, server string
	var sandbox, confirmChecked bool
	switch command {
	case "keygen":
		flags.StringVar(&private, "private", "", "")
		flags.StringVar(&public, "public", "", "")
	case "issue":
		flags.StringVar(&private, "private", "", "")
		flags.StringVar(&name, "name", "", "")
		flags.StringVar(&purchaseDate, "purchase-date", "", "")
		flags.StringVar(&releaseDate, "release-date", "", "")
		flags.StringVar(&out, "out", "", "")
	case "issue-paid", "issue-live-paid":
		flags.StringVar(&private, "private", "", "")
		flags.StringVar(&receipt, "receipt", "", "")
		flags.StringVar(&releaseDate, "release-date", "", "")
		flags.StringVar(&outDir, "out-dir", "", "")
		if livePaid {
			flags.BoolVar(&confirmChecked, "confirm-checked", false, "")
		}
	case "renew":
		flags.StringVar(&private, "private", "", "")
		flags.StringVar(&original, "license", "", "")
		flags.StringVar(&renewalDate, "renewal-date", "", "")
		flags.StringVar(&out, "out", "", "")
	case "build-flags":
		flags.StringVar(&public, "public", "", "")
		flags.StringVar(&releaseDate, "release-date", "", "")
		flags.BoolVar(&sandbox, "sandbox", false, "")
		flags.StringVar(&server, "license-server", "", "")
	default:
		return errors.New(usage)
	}
	if err := flags.Parse(args[1:]); errors.Is(err, flag.ErrHelp) {
		_, err := fmt.Fprintln(stdout, usage)
		return err
	} else if err != nil || flags.NArg() != 0 {
		return errors.New(usage)
	}
	var missing string
	flags.VisitAll(func(f *flag.Flag) {
		if f.Name != "license-server" && f.Value.String() == "" && missing == "" {
			missing = f.Name
		}
	})
	if missing != "" {
		return fmt.Errorf("missing required flag --%s\n%s", missing, usage)
	}
	if livePaid && !confirmChecked {
		return errors.New("--confirm-checked is required after rechecking payment, refunds, and disputes in the Stripe Dashboard")
	}

	if command == "keygen" {
		return keygen(private, public)
	}
	if command == "build-flags" {
		return buildFlags(stdout, public, releaseDate, sandbox, server)
	}

	key, err := readPrivateKey(private)
	if err != nil {
		return err
	}
	defer clear(key)
	if command == "issue-paid" || livePaid {
		return issuePaid(key, receipt, releaseDate, outDir, livePaid)
	}
	var data []byte
	if command == "issue" {
		data, err = license.Issue(key, name, purchaseDate, releaseDate)
	} else {
		raw, readErr := readBounded(original, license.MaxFileSize)
		if readErr != nil {
			return fmt.Errorf("read original license: %w", readErr)
		}
		data, err = license.Renew(raw, key, renewalDate)
	}
	if err != nil {
		return err
	}
	if err := writeNew(out, data, 0600); err != nil {
		return fmt.Errorf("write license output: %w", err)
	}
	return nil
}

func keygen(private, public string) error {
	pub, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		return fmt.Errorf("generate signing key: %w", err)
	}
	defer clear(key)
	privateDER, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return fmt.Errorf("encode private key: %w", err)
	}
	defer clear(privateDER)
	publicDER, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		return fmt.Errorf("encode public key: %w", err)
	}
	privateData := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: privateDER})
	defer clear(privateData)
	if err := writeNew(private, privateData, 0600); err != nil {
		return fmt.Errorf("write private key: %w", err)
	}
	if err := writeNew(public, pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: publicDER}), 0644); err != nil {
		return errors.Join(fmt.Errorf("write public key: %w", err), removeNew(private))
	}
	return nil
}

func readPrivateKey(path string) (ed25519.PrivateKey, error) {
	der, err := readKeyPEM(path, "PRIVATE KEY")
	if err != nil {
		return nil, fmt.Errorf("read private key: %w", err)
	}
	defer clear(der)
	parsed, err := x509.ParsePKCS8PrivateKey(der)
	key, ok := parsed.(ed25519.PrivateKey)
	if err != nil || !ok {
		return nil, errors.New("invalid Ed25519 PKCS#8 private key")
	}
	return key, nil
}

func buildFlags(stdout io.Writer, publicPath, releaseDate string, sandbox bool, server string) error {
	der, err := readKeyPEM(publicPath, "PUBLIC KEY")
	if err != nil {
		return fmt.Errorf("read public key: %w", err)
	}
	parsed, err := x509.ParsePKIXPublicKey(der)
	key, ok := parsed.(ed25519.PublicKey)
	if err != nil || !ok {
		return errors.New("invalid Ed25519 PKIX public key")
	}
	publicKey := keyEncoding.EncodeToString(key)
	if err := license.ValidateBuildMetadata(publicKey, releaseDate); err != nil {
		return err
	}
	flags := fmt.Sprintf("-X teleflow/internal/version.LicensePublicKey=%s -X teleflow/internal/version.ReleaseDate=%s", publicKey, releaseDate)
	if server != "" {
		match := regexp.MustCompile(`^https://[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(?::([0-9]{1,5}))?$`).FindStringSubmatch(server)
		if sandbox || match == nil {
			return errors.New("use an HTTPS origin without path for a production license server")
		}
		if match[2] != "" {
			if port, err := strconv.ParseUint(match[2], 10, 16); err != nil || port == 0 {
				return errors.New("invalid license server port")
			}
		}
		flags += " -X teleflow/internal/version.LicenseServerURL=" + server
	}
	if sandbox {
		flags += " -X teleflow/internal/version.LicenseMode=sandbox"
	}
	_, err = fmt.Fprintln(stdout, flags)
	return err
}

func readKeyPEM(path, label string) ([]byte, error) {
	data, err := readBounded(path, maxKeyFileSize)
	if err != nil {
		return nil, err
	}
	defer clear(data)
	keyText := bytes.TrimSpace(data)
	if !bytes.HasPrefix(keyText, []byte("-----BEGIN "+label+"-----")) {
		return nil, fmt.Errorf("expected a %s PEM file", label)
	}
	block, rest := pem.Decode(keyText)
	if block == nil || block.Type != label || len(block.Headers) != 0 || len(bytes.TrimSpace(rest)) != 0 {
		if block != nil {
			clear(block.Bytes)
		}
		return nil, fmt.Errorf("expected exactly one %s PEM block", label)
	}
	return block.Bytes, nil
}

func readBounded(path string, maxSize int) ([]byte, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, withoutPath(err)
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("expected a regular file")
	}
	if info.Size() > int64(maxSize) {
		return nil, errors.New("file exceeds maximum size")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, withoutPath(err)
	}
	data, err := io.ReadAll(io.LimitReader(f, int64(maxSize)+1))
	if err := errors.Join(withoutPath(err), withoutPath(f.Close())); err != nil {
		return nil, err
	}
	if len(data) > maxSize {
		return nil, errors.New("file exceeds maximum size")
	}
	return data, nil
}

func writeNew(path string, data []byte, mode fs.FileMode) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return withoutPath(err)
	}
	_, err = f.Write(data)
	if err := errors.Join(withoutPath(err), withoutPath(f.Close())); err != nil {
		return errors.Join(err, removeNew(path))
	}
	return nil
}

func removeNew(path string) error {
	if err := os.Remove(path); err != nil {
		return fmt.Errorf("remove incomplete output: %w", withoutPath(err))
	}
	return nil
}

func withoutPath(err error) error {
	if pathErr, ok := err.(*fs.PathError); ok {
		return pathErr.Err
	}
	return err
}
