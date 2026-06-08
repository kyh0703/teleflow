package engine

import "teleflow/internal/core/execution/compiler"

func getStringField(data map[string]interface{}, key, defaultVal string) string {
	if val, ok := data[key]; ok {
		if str, ok := val.(string); ok {
			return str
		}
	}
	return defaultVal
}

func expandDNRange(startDN, endDN string) ([]string, error) {
	return compiler.ExpandDNRange(startDN, endDN)
}
