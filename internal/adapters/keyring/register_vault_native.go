//go:build !server

package keyring

func registerScope() string {
	return "desktop"
}
