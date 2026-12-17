package diago

import (
	"context"
	"errors"
	"time"
)

func selectRegistrationDN(config *SipInstanceConfig, dn string) error {
	config.DN = dn
	if config.DNAccounts == nil {
		return nil
	}
	account, ok := config.DNAccounts[dn]
	if !ok {
		return errors.New("no SIP account for the selected pool DN")
	}
	config.AuthID = account.AuthID
	config.AuthPassword = account.Password
	return nil
}

func (im *InstanceManager) waitForRegistrationSlot(ctx context.Context, inst *ManagedInstance) error {
	if inst.Config.RegisterCPS == 0 {
		return ctx.Err()
	}
	im.mu.Lock()
	if inst.registerSlot == nil {
		inst.registerSlot = time.NewTimer(0)
	}
	slot := inst.registerSlot
	im.mu.Unlock()

	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-slot.C:
		slot.Reset(time.Second / time.Duration(inst.Config.RegisterCPS))
		return ctx.Err()
	}
}
