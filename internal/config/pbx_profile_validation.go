package config

import (
	"encoding/json"
	"errors"
	"io"
	"net/netip"
	"strconv"
	"strings"
	"unicode/utf8"

	"teleflow/internal/core/execution/domain"
)

var errInvalidPBXProfiles = errors.New("invalid PBX profiles")

func validatePBXProfiles(profiles string) error {
	if len(profiles) > maxPBXProfilesBytes || !utf8.ValidString(profiles) {
		return errInvalidPBXProfiles
	}
	dec := json.NewDecoder(strings.NewReader(profiles))
	if token, err := dec.Token(); err != nil || token != json.Delim('[') {
		return errInvalidPBXProfiles
	}
	ids := make(map[string]bool)
	fields := make(map[string]string)
	for dec.More() {
		clear(fields)
		if !readPBXFields(dec, fields) || ids[fields["id"]] || !validPBXSettings(fields) {
			return errInvalidPBXProfiles
		}
		ids[fields["id"]] = true
	}
	if token, err := dec.Token(); err != nil || token != json.Delim(']') {
		return errInvalidPBXProfiles
	}
	if _, err := dec.Token(); err != io.EOF {
		return errInvalidPBXProfiles
	}
	return nil
}

func readPBXFields(dec *json.Decoder, fields map[string]string) bool {
	if token, err := dec.Token(); err != nil || token != json.Delim('{') {
		return false
	}
	for dec.More() {
		key, err := dec.Token()
		name, ok := key.(string)
		if err != nil || !ok {
			return false
		}
		if _, duplicate := fields[name]; duplicate {
			return false
		}
		value, err := dec.Token()
		if err != nil {
			return false
		}
		switch name {
		case "manualFailback", "srtp", "natSymmetricRtp", "monitorEnabled":
			flag, ok := value.(bool)
			if !ok {
				return false
			}
			fields[name] = strconv.FormatBool(flag)
		case "id", "name", "host", "port", "transport", "wsPath", "registerInterval", "registrationPolicy", "secondaryId",
			"tlsServerName", "tlsCaFile", "tlsCertFile", "tlsKeyFile", "natBindIp", "natSipIp", "natSipPort", "natMediaIp":
			text, ok := value.(string)
			if !ok || strings.Contains(text, "-----BEGIN ") {
				return false
			}
			fields[name] = text
		default:
			return false
		}
	}
	token, err := dec.Token()
	return err == nil && token == json.Delim('}')
}

func validPBXSettings(fields map[string]string) bool {
	_, hasName := fields["name"]
	port, hasPort := fields["port"]
	if !hasName || !hasPort || strings.TrimSpace(fields["id"]) == "" || !domain.ValidPBXHost(strings.TrimSpace(fields["host"])) {
		return false
	}
	if port = strings.TrimSpace(port); port != "" && !positivePBXNumber(port, 16) {
		return false
	}
	if !positivePBXNumber(strings.TrimSpace(fields["registerInterval"]), 32) {
		return false
	}
	if policy, ok := fields["registrationPolicy"]; ok {
		switch policy {
		case "single", "standby", "dual", "active-active":
		default:
			return false
		}
	}
	for _, key := range [...]string{"natBindIp", "natSipIp", "natMediaIp"} {
		if value := strings.TrimSpace(fields[key]); value != "" {
			ip, err := netip.ParseAddr(value)
			if err != nil || ip.Zone() != "" || !(ip.Unmap().IsGlobalUnicast() || ip.Unmap().IsLoopback()) {
				return false
			}
		}
	}
	if value := strings.TrimSpace(fields["natSipPort"]); value != "" {
		if strings.TrimSpace(fields["natSipIp"]) == "" || !positivePBXNumber(strings.TrimPrefix(value, "+"), 16) {
			return false
		}
	}
	switch fields["transport"] {
	case "UDP", "TCP", "TLS", "WS", "WSS":
	default:
		return false
	}
	endpoint := domain.SipInstanceConfig{
		PBXTransport:  fields["transport"],
		WSPath:        fields["wsPath"],
		TLSServerName: strings.TrimSpace(fields["tlsServerName"]),
		TLSCAFile:     fields["tlsCaFile"],
		TLSCertFile:   fields["tlsCertFile"],
		TLSKeyFile:    fields["tlsKeyFile"],
		SRTP:          fields["srtp"] == "true",
	}
	_, err := endpoint.NormalizePBXTransport()
	return err == nil
}

func positivePBXNumber(text string, bits int) bool {
	n, err := strconv.ParseUint(text, 10, bits)
	return err == nil && n != 0
}
