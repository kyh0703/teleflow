package diago

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type wanDialog interface {
	DialogSIP() *sipgo.Dialog
	LocalContact() *sip.ContactHeader
	RemoteContact() *sip.ContactHeader
	reInviteDo(context.Context, *sip.Request) (*sip.Response, error)
}

func (d *DialogClientSession) MigrateWAN(ctx context.Context, advertisement DialogAdvertisement) error {
	return migrateDialogWAN(ctx, d, &d.dialogCallbacks, &d.sessionTimer, &d.closed, advertisement)
}

func (d *DialogServerSession) MigrateWAN(ctx context.Context, advertisement DialogAdvertisement) error {
	return migrateDialogWAN(ctx, d, &d.dialogCallbacks, &d.sessionTimer, &d.closed, advertisement)
}

func migrateDialogWAN(ctx context.Context, d wanDialog, callbacks *dialogCallbacks, timer *dialogSessionTimer, closed *atomic.Uint32, advertisement DialogAdvertisement) error {
	var confirmed *sip.Response
	callbacks.mediaOffer.Lock()
	defer func() { callbacks.finishLocalOffer(confirmed) }()

	dialog := d.DialogSIP()
	open := func() bool { return closed.Load() == 0 && dialog.LoadState() == sip.DialogStateConfirmed }
	if !open() {
		return errors.New("migrate WAN requires an open, confirmed SIP dialog")
	}
	if advertisement.SIPHost == "" || advertisement.MediaIP.To16() == nil || advertisement.Client == nil {
		return errors.New("migrate WAN requires a SIP host, media IP and SIP client")
	}
	local := d.LocalContact()
	med, ok := callbacks.mediaHanshakerLocked().(*DialogMedia)
	if !ok {
		return errors.New("migrate WAN requires established RTP media")
	}

	med.mu.Lock()
	current := med.mediaSession
	if med.closed || current == nil || med.rtpSession == nil {
		med.mu.Unlock()
		return errors.New("migrate WAN requires established RTP media")
	}
	advertisedIP := current.ExternalIP
	if advertisedIP == nil {
		advertisedIP = current.Laddr.IP
	}
	if local.Address.Host == advertisement.SIPHost && advertisedIP.Equal(advertisement.MediaIP) {
		med.mu.Unlock()
		return nil
	}
	if current.SecureRTP == 2 || len(current.DTLSConf.Certificates) != 0 {
		med.mu.Unlock()
		return errors.New("migrate WAN does not support relocating a DTLS-SRTP association")
	}
	pending, err := current.ForkWithExternalIP(advertisement.MediaIP)
	med.mu.Unlock()
	if err != nil {
		return fmt.Errorf("migrate WAN stage secure media: %w", err)
	}

	local.Address.Host = advertisement.SIPHost
	offer := pending.LocalSDP(false)
	req, err := newSDPReInviteRequest(d.RemoteContact(), local, offer)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(dialog.Context(), cancel)
	defer stop()
	if err := ctx.Err(); err != nil {
		return err
	}
	client := callbacks.beforeRequestSend.wrapClient(advertisement.Client)
	res, err := d.reInviteDo(sipgo.WithDialogEndpoint(ctx, local, client), req)
	if err != nil {
		return fmt.Errorf("migrate WAN re-INVITE: %w", err)
	}
	if !HasSDP(res) {
		return errors.New("migrate WAN re-INVITE: missing SDP answer")
	}

	med.mu.Lock()
	if med.closed || !open() {
		med.mu.Unlock()
		return errors.New("dialog closed during WAN migration")
	}
	if err := pending.ApplyAddressChangeAnswer(res.Body()); err != nil {
		med.mu.Unlock()
		return fmt.Errorf("migrate WAN SDP answer: %w", err)
	}
	if err := med.mediaUpdateUnsafe(pending); err != nil {
		med.mu.Unlock()
		return fmt.Errorf("migrate WAN RTP session: %w", err)
	}
	dialog.SetLocalEndpoint(local, client)
	callbacks.setRemoteContact(res.Contact())
	timer.rememberSDP(offer, res.Body())
	confirmed = res
	onMediaUpdate := med.onMediaUpdate
	med.mu.Unlock()
	if onMediaUpdate != nil {
		onMediaUpdate(med)
	}
	return nil
}

func newReInviteAckRequest(target sip.Uri, seq uint32) *sip.Request {
	ack := sip.NewRequest(sip.ACK, target)
	ack.AppendHeader(&sip.CSeqHeader{SeqNo: seq, MethodName: sip.ACK})
	return ack
}

func newSDPReInviteRequest(remote, local *sip.ContactHeader, offer []byte) (*sip.Request, error) {
	if remote == nil {
		return nil, errors.New("re-INVITE: no remote Contact")
	}
	req := sip.NewRequest(sip.INVITE, remote.Address)
	if local != nil {
		req.AppendHeader(local)
	}
	req.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	req.SetBody(offer)
	return req, nil
}
