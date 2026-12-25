package compiler

import (
	"fmt"
	"strings"
)

func validateRegistrationFields(node FlowNode) error {
	if raw, present := node.Data["registerAuth"]; present {
		enabled, ok := raw.(bool)
		if !ok {
			return fmt.Errorf("registerAuth must be a boolean")
		}
		if enabled && !isPoolNodeType(normalizeStartSourceNodeType(node.Type)) {
			_, hasAuthID := node.Data["authId"]
			_, hasAuthPassword := node.Data["authPassword"]
			if hasAuthID != hasAuthPassword {
				return fmt.Errorf("SIP Digest credentials must include authId and authPassword")
			}
		}
	}
	for _, key := range []string{"authId", "authPassword"} {
		if raw, present := node.Data[key]; present {
			if _, ok := raw.(string); !ok {
				return fmt.Errorf("%s must be a string", key)
			}
		}
	}
	policy, present := node.Data["registrationPolicy"]
	if present {
		if node.Type != "phone" || node.Data["register"] == false {
			return fmt.Errorf("registrationPolicy requires a registered phone")
		}
		if text, ok := policy.(string); !ok || text == "" {
			return fmt.Errorf("registrationPolicy must be a nonempty string")
		}
	}
	for key, value := range node.Data {
		switch key {
		case "poolRole", "startPaused":
			if node.Type != "phonePool" {
				return fmt.Errorf("%s requires a phonePool", key)
			}
		case "monitorEnabled", "monitorIntervalSeconds", "monitorFailureLimit", "sessionRefreshMethod", "sessionRefreshIntervalSeconds":
			if key == "sessionRefreshMethod" && (node.Type == "command" || node.Type == "event") {
				continue
			}
			if register, specified := node.Data["register"]; node.Type != "phone" || specified && register != true {
				return fmt.Errorf("%s requires a registered phone", key)
			}
			continue
		case "secondaryHost", "secondaryPort", "secondaryRegisterIntervalSeconds", "manualFailback":
			if !present || policy == "single" {
				return fmt.Errorf("%s requires a redundant registrationPolicy", key)
			}
		default:
			if strings.HasPrefix(key, "secondary") {
				return fmt.Errorf("secondary registration must share the primary transport, credentials and network settings")
			}
			if !present {
				continue
			}
		}
		switch key {
		case "secondaryHost", "pbxHost", "pbxPort", "pbxTransport", "authId", "authPassword", "tlsServerName", "tlsCertFile", "tlsKeyFile", "tlsCaFile", "localIp":
			if _, ok := value.(string); !ok {
				return fmt.Errorf("%s must be a string", key)
			}
		case "manualFailback", "register", "registerAuth", "srtp", "useCustomLocalEndpoint":
			if _, ok := value.(bool); !ok {
				return fmt.Errorf("%s must be a boolean", key)
			}
		case "secondaryPort", "secondaryRegisterIntervalSeconds", "registerIntervalSeconds":
			if n, ok := value.(float64); !ok || n <= 0 || n != float64(int(n)) {
				return fmt.Errorf("%s must be a positive integer", key)
			}
		}
	}
	return nil
}
