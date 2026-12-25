package templates

import (
	"fmt"
	"math"
	"strings"
	"unicode"

	"teleflow/internal/core/execution/domain"
)

func buildRegisteredPBX(r Request, soakSeconds int) (flowGraph, error) {
	if r.WSPeerDN != "" || r.WSWebRTC || r.LocalPort != 0 || r.CallerNumber != "" || r.PrimaryExtension != "" ||
		r.PrimaryRegisterAuth || r.CPS != 0 || r.Concurrency != 0 || r.TotalCalls != 0 ||
		r.Digit != "" || r.DTMFMode != "" || r.RingSeconds != nil || r.SessionExpires != 0 || r.SessionMinSE != 0 || r.SkipSessionRefresh {
		return flowGraph{}, fmt.Errorf("registered PBX calls require a single phone without handset, trunk, pool or other template settings")
	}
	for _, value := range [...]string{r.PBXInstanceID, r.PBXHost, r.Transport, r.Extension, r.TargetNumber, r.AuthID, r.AuthPassword,
		r.NATBindIP, r.NATSIPIP, r.NATSIPPort, r.NATMediaIP} {
		if strings.ContainsFunc(value, unicode.IsControl) || strings.ContainsAny(value, "\u2028\u2029") {
			return flowGraph{}, fmt.Errorf("PBX settings and credentials cannot contain control characters or line breaks")
		}
	}
	r.PBXInstanceID = strings.TrimSpace(r.PBXInstanceID)
	if r.PBXInstanceID == "" {
		return flowGraph{}, fmt.Errorf("pbxInstanceId must identify a saved PBX profile")
	}
	if err := validatePBXConnection(&r); err != nil {
		return flowGraph{}, err
	}
	if r.RegisterIntervalSeconds == 0 {
		r.RegisterIntervalSeconds = 300
	} else if r.RegisterIntervalSeconds < 0 || int64(r.RegisterIntervalSeconds) > math.MaxUint32 {
		return flowGraph{}, fmt.Errorf("registerIntervalSeconds must be between 1 and %d", int64(math.MaxUint32))
	}
	settings := phoneCallSettings{durationSeconds: 30, waitForPeerHangup: r.WaitForPeerHangup, measureRTP: r.MeasureRTP == nil || *r.MeasureRTP}
	settings.builtinAudio = r.BuiltinAudio
	if r.RecordAudio && !settings.measureRTP {
		return flowGraph{}, fmt.Errorf("recordAudio requires measureRtp")
	}
	settings.recordAudio = r.RecordAudio
	if r.AudioPath != "" {
		if settings.builtinAudio != "" {
			return flowGraph{}, fmt.Errorf("choose either builtinAudio or audioPath")
		}
		path, err := localTestAudioFile(r.AudioPath)
		if err != nil {
			return flowGraph{}, err
		}
		settings.audioPath = path
	}
	if r.CallDurationSeconds != nil {
		if r.WaitForPeerHangup {
			return flowGraph{}, fmt.Errorf("waitForPeerHangup cannot be combined with callDurationSeconds")
		}
		settings.durationSeconds = *r.CallDurationSeconds
		if settings.durationSeconds < 1 || settings.durationSeconds > 86400 {
			return flowGraph{}, fmt.Errorf("callDurationSeconds must be between 1 and 86400")
		}
	}
	settings.warnRTP = settings.measureRTP
	if r.WarnRTP != nil {
		settings.warnRTP = *r.WarnRTP
	}
	if settings.warnRTP && !settings.measureRTP {
		return flowGraph{}, fmt.Errorf("warnRtp requires measureRtp")
	}
	r.Extension = strings.TrimSpace(r.Extension)
	if !digitsOnly.MatchString(r.Extension) {
		return flowGraph{}, fmt.Errorf("extension must contain only digits")
	}
	if r.Kind == PBXOutgoing {
		if err := validateDialTarget(&r); err != nil {
			return flowGraph{}, err
		}
	} else if r.TargetNumber != "" {
		return flowGraph{}, fmt.Errorf("targetNumber is only supported on outgoing PBX calls")
	}
	if strings.ContainsAny(r.AuthID, "\"\\") {
		return flowGraph{}, fmt.Errorf("invalid SIP Digest authId")
	}
	r.AuthID = strings.TrimSpace(r.AuthID)
	if (r.AuthID == "") != (r.AuthPassword == "") {
		return flowGraph{}, fmt.Errorf("authId and authPassword must be provided together")
	}

	controls := domain.SipInstanceConfig{
		MonitorIntervalSeconds:        r.MonitorIntervalSeconds,
		MonitorFailureLimit:           r.MonitorFailureLimit,
		SessionRefreshMethod:          r.SessionRefreshMethod,
		SessionRefreshIntervalSeconds: r.SessionRefreshIntervalSeconds,
	}
	if err := controls.NormalizePhoneControls(); err != nil {
		return flowGraph{}, err
	}
	phone := registeredPhone("pbx-phone", "PBX phone", "#14b8a6", r, r.Extension, r.RegisterAuth || r.AuthID != "")
	if r.AuthID != "" {
		phone.Data["authId"] = r.AuthID
		phone.Data["authPassword"] = r.AuthPassword
	}
	phone.Data["pbxInstanceId"] = r.PBXInstanceID
	phone.Data["serverId"] = r.PBXInstanceID
	phone.Data["registerIntervalSeconds"] = r.RegisterIntervalSeconds
	phone.Data["monitorEnabled"] = r.MonitorEnabled
	phone.Data["monitorIntervalSeconds"] = controls.MonitorIntervalSeconds
	phone.Data["monitorFailureLimit"] = controls.MonitorFailureLimit
	phone.Data["sessionRefreshMethod"] = controls.SessionRefreshMethod
	phone.Data["sessionRefreshIntervalSeconds"] = controls.SessionRefreshIntervalSeconds
	if r.RegistrationPolicy != "" {
		phone.Data["registrationPolicy"] = r.RegistrationPolicy
	}
	if r.SecondaryHost != "" {
		phone.Data["secondaryHost"] = r.SecondaryHost
	}
	if r.SecondaryPort != 0 {
		phone.Data["secondaryPort"] = r.SecondaryPort
	}
	if r.SecondaryRegisterIntervalSeconds != 0 {
		phone.Data["secondaryRegisterIntervalSeconds"] = r.SecondaryRegisterIntervalSeconds
	}
	if r.ManualFailback {
		phone.Data["manualFailback"] = true
	}
	if r.NATBindIP != "" {
		phone.Data["natBindIp"] = r.NATBindIP
	}
	if r.NATSIPIP != "" {
		phone.Data["natSipIp"] = r.NATSIPIP
	}
	if r.NATSIPPort != "" {
		phone.Data["natSipPort"] = r.NATSIPPort
	}
	if r.NATMediaIP != "" {
		phone.Data["natMediaIp"] = r.NATMediaIP
	}
	if r.NATSymmetricRTP {
		phone.Data["natSymmetricRtp"] = true
	}
	if soakSeconds > 0 {
		if r.Kind == PBXOutgoing {
			return soakCall(phone, r.TargetNumber, soakSeconds, true), nil
		}
		var graph flowGraph
		graph.addChain(0, phone, event("hold-1", domain.SIPEventTimeout, "Maintain registration", soakSeconds*1000, nil))
		return graph, nil
	}
	return singlePhoneCall(phone, r.Kind, r.TargetNumber, settings), nil
}
