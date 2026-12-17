package diago

import (
	"encoding/base64"
	"errors"
	"fmt"
	"mime"
	"regexp"
	"strconv"
	"strings"

	"github.com/emiago/sipgo/sip"
	"github.com/pion/sdp/v3"
)

var sensitiveSIPLine = regexp.MustCompile(`(?im)^((?:a=crypto|a=ice-pwd|(?:www|proxy)-authenticate|(?:proxy-)?(?:authorization|authentication-info))[ \t]*:)[^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*`)
var sipURICredentials = regexp.MustCompile(`(?i)(sips?:[^:@<>\s]+:)[^@\s<>]+(@)|([?&](?:proxy-)?authorization=)[^&\s<>]+`)
var inlineSDESKey = regexp.MustCompile(`(?i)inline:[^\s"'<>]+`)

func redactSIPSecrets(value string) string {
	if sensitiveSIPLine.MatchString(value) {
		value = sensitiveSIPLine.ReplaceAllString(value, "${1}[redacted]")
	}
	if sipURICredentials.MatchString(value) {
		value = sipURICredentials.ReplaceAllString(value, "${1}${3}[redacted]${2}")
	}
	if inlineSDESKey.MatchString(value) {
		value = inlineSDESKey.ReplaceAllString(value, "inline:[redacted]")
	}
	return value
}

func requireSDESSRTP(msg interface {
	ContentType() *sip.ContentTypeHeader
	Body() []byte
}) error {
	contentType := msg.ContentType()
	if contentType == nil {
		return errors.New("SRTP required: missing application/sdp audio negotiation")
	}
	if kind, _, err := mime.ParseMediaType(contentType.Value()); err != nil || kind != "application/sdp" {
		return errors.New("SRTP required: expected application/sdp")
	}
	var description sdp.SessionDescription
	if err := description.Unmarshal(msg.Body()); err != nil {
		return errors.New("SRTP required: invalid SDP")
	}
	for _, attribute := range description.Attributes {
		if strings.EqualFold(attribute.Key, "crypto") {
			return errors.New("SRTP required: SDES crypto attributes must be scoped to the audio media section")
		}
	}
	if len(description.MediaDescriptions) != 1 {
		return errors.New("SRTP required: expected exactly one SDP media description for audio")
	}
	audio := description.MediaDescriptions[0]
	if audio.MediaName.Media != "audio" || audio.MediaName.Port.Value <= 0 || strings.Join(audio.MediaName.Protos, "/") != "RTP/SAVP" {
		return errors.New("SRTP required: expected active RTP/SAVP audio; plaintext RTP is disabled")
	}
	supported := false
	for _, attribute := range audio.Attributes {
		if attribute.Key != "crypto" {
			continue
		}
		tag, rest, ok := strings.Cut(attribute.Value, " ")
		serial, tagErr := strconv.Atoi(tag)
		suite, key, parsed := strings.Cut(rest, " ")
		if !ok || !parsed || tagErr != nil || serial <= 0 || suite == "" || key == "" {
			return errors.New("SRTP required: malformed SDES audio attribute")
		}
		if suite != "AES_CM_128_HMAC_SHA1_80" || supported {
			continue
		}
		encoded, inline := strings.CutPrefix(key, "inline:")
		if !inline || len(encoded) != 40 {
			return errors.New("SRTP required: invalid AES_CM_128_HMAC_SHA1_80 inline key")
		}
		var decoded [30]byte
		if n, err := base64.StdEncoding.Strict().Decode(decoded[:], []byte(encoded)); err != nil || n != len(decoded) {
			return errors.New("SRTP required: invalid AES_CM_128_HMAC_SHA1_80 inline key")
		}
		supported = true
	}
	if !supported {
		return errors.New("SRTP required: missing SDES AES_CM_128_HMAC_SHA1_80 for audio")
	}
	return nil
}

func (inst *ManagedInstance) validateSecureSIPRequest(req *sip.Request) error {
	transport := normalizeTransport(inst.Config.PBXTransport)
	if (secureSIPTransport(transport) || transport == "ws") && !strings.EqualFold(req.Transport(), transport) {
		return fmt.Errorf("%s required", strings.ToUpper(transport))
	}
	if !inst.Config.SRTP {
		return nil
	}
	switch req.Method {
	case sip.INVITE, sip.UPDATE, sip.ACK:
		if len(req.Body()) != 0 {
			return requireSDESSRTP(req)
		}
		if req.Method == sip.ACK {
			if dialog := inst.matchRequestDialog(req); dialog != nil && len(dialog.InviteRequest.Body()) == 0 && dialog.LoadState() != sip.DialogStateConfirmed {
				return errors.New("SRTP required: missing late audio answer")
			}
		}
	}
	return nil
}

func requireSecureInviteAnswer(next func(*sip.Response) error) func(*sip.Response) error {
	return func(response *sip.Response) error {
		if response.StatusCode >= 200 && response.StatusCode < 300 ||
			(response.StatusCode < 200 && len(response.Body()) != 0) {
			if err := requireSDESSRTP(response); err != nil {
				return fmt.Errorf("SIP %d: %w", response.StatusCode, err)
			}
		}
		if next != nil {
			return next(response)
		}
		return nil
	}
}
