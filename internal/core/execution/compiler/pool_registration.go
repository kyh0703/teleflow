package compiler

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode"

	"teleflow/internal/core/execution/domain"
)

func configurePoolRegistration(config *SipInstanceConfig, nodeType string, data map[string]any) error {
	rawAccounts, accounts := data["dnAccounts"]
	rawRate, rate := data["registerCps"]
	rawLimit, limited := data["registerFailureLimit"]
	if nodeType != "phonePool" || !config.Register {
		if accounts || rate {
			return errors.New("dnAccounts and registerCps require a registered phonePool")
		}
		if limited {
			return errors.New("registerFailureLimit requires a registered phonePool")
		}
		return nil
	}
	if raw, present := data["register"]; present && (accounts || rate || limited || config.RegisterAuth) && raw != true {
		return errors.New("pool registration requires register to be true")
	}
	if limited {
		limit, ok := rawLimit.(float64)
		if !ok || limit < 1 || limit > 1000 || limit != math.Trunc(limit) {
			return errors.New("registerFailureLimit must be an integer between 1 and 1000")
		}
		config.RegisterFailureLimit = int(limit)
	}
	if rate {
		cps, ok := rawRate.(float64)
		if !ok || cps < 1 || cps > 1000 || cps != math.Trunc(cps) {
			return errors.New("registerCps must be an integer between 1 and 1000")
		}
		config.RegisterCPS = int(cps)
	}
	if raw, present := data["registerAuth"]; present {
		if _, ok := raw.(bool); !ok {
			return errors.New("registerAuth must be a boolean")
		}
	}
	if !accounts {
		if config.RegisterAuth {
			if _, inline := data["authPassword"]; !inline {
				config.RequiresRegisterProfile = true
				config.RegisterAuth = false
			} else if !validPoolPassword(config.AuthPassword) {
				return errors.New("pool authentication requires a nonempty authPassword without control characters")
			}
			config.AuthID = ""
		}
		return nil
	}
	if data["registerAuth"] == false {
		return errors.New("dnAccounts cannot be used with registerAuth disabled")
	}
	startDN := strings.TrimSpace(getStringField(data, "startDn", ""))
	endDN := strings.TrimSpace(getStringField(data, "endDn", ""))
	if err := validateDNRange(startDN, endDN); err != nil {
		return err
	}
	start, _ := strconv.Atoi(startDN)
	end, _ := strconv.Atoi(endDN)
	rows, ok := rawAccounts.([]any)
	if !ok || len(rows) == 0 || end-start != len(rows)-1 {
		return errors.New("dnAccounts must contain one account per pool DN")
	}
	config.DNAccounts = make(map[string]domain.DNAccount, len(rows))
	for i, raw := range rows {
		row, _ := raw.(map[string]any)
		dn, _ := row["dn"].(string)
		id, _ := row["authId"].(string)
		password, _ := row["password"].(string)
		n, err := strconv.Atoi(dn)
		if err != nil || !isDigitsOnly(dn) || n < start || n > end || len(dn) < len(startDN) || len(dn) > len(startDN) && dn[0] == '0' {
			return fmt.Errorf("dnAccounts[%d].dn must match an exact pool DN", i)
		}
		if _, duplicate := config.DNAccounts[dn]; duplicate {
			return fmt.Errorf("dnAccounts[%d] duplicates a pool DN", i)
		}
		if len(row) != 3 || strings.TrimSpace(id) == "" || strings.ContainsAny(id, "\"\\") || strings.ContainsFunc(id, unicode.IsControl) || !validPoolPassword(password) {
			return fmt.Errorf("dnAccounts[%d] requires valid dn, authId and password fields", i)
		}
		config.DNAccounts[dn] = domain.DNAccount{AuthID: strings.TrimSpace(id), Password: password}
	}
	config.RegisterAuth = true
	config.AuthID = ""
	config.AuthPassword = ""
	return nil
}

func validPoolPassword(value string) bool {
	return strings.TrimSpace(value) != "" && !strings.ContainsFunc(value, unicode.IsControl)
}
