package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/diago/media/sdp"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"
)

type sipFaultPeer struct {
	port    int
	results <-chan sipFaultPeerResult
}

type sipFaultPeerResult struct {
	CallID      string
	Destination string
	Received    int
	Echoed      int
	Dropped     int
	Err         error
}

func startSIPFaultPeer(t *testing.T, ctx context.Context, planned int) *sipFaultPeer {
	t.Helper()
	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatalf("create SIP fault peer UA: %v", err)
	}
	peerCtx, cancel := context.WithCancel(ctx)
	results := make(chan sipFaultPeerResult, planned)
	uaClosed := make(chan error, 1)
	context.AfterFunc(peerCtx, func() { uaClosed <- ua.Close() })

	var mu sync.Mutex
	var handlers sync.WaitGroup
	seen := make(map[string]struct{}, planned)
	peer := diago.NewDiago(ua,
		diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1"}),
		diago.WithServerRequestMiddleware(func(next sipgo.RequestHandler) sipgo.RequestHandler {
			return func(req *sip.Request, tx sip.ServerTransaction) {
				if req.IsInvite() {
					mu.Lock()
					if peerCtx.Err() != nil {
						mu.Unlock()
						return
					}
					handlers.Add(1)
					mu.Unlock()
					defer handlers.Done()
				}
				next(req, tx)
			}
		}),
	)
	t.Cleanup(func() {
		cancel()
		mu.Lock()
		mu.Unlock()
		drained := make(chan struct{})
		go func() {
			handlers.Wait()
			close(results)
			close(drained)
		}()
		timer := time.NewTimer(3 * time.Second)
		defer timer.Stop()
		select {
		case err := <-uaClosed:
			if err != nil && !errors.Is(err, net.ErrClosed) {
				t.Errorf("close SIP fault peer UA: %v", err)
			}
		case <-timer.C:
			t.Error("SIP fault peer UA did not close")
			return
		}
		select {
		case <-drained:
		case <-timer.C:
			t.Error("SIP fault peer INVITE handlers did not drain")
		}
	})
	if err := peer.ServeBackground(peerCtx, func(dialog *diago.DialogServerSession) {
		result := sipFaultPeerResult{
			CallID:      dialog.InviteRequest.CallID().Value(),
			Destination: dialog.InviteRequest.Recipient.User,
		}
		mu.Lock()
		_, duplicate := seen[result.CallID]
		seen[result.CallID] = struct{}{}
		mu.Unlock()
		if duplicate {
			return
		}

		result.Err = runSIPFaultPeerCall(peerCtx, dialog, &result)
		select {
		case results <- result:
		default:
			select {
			case results <- result:
			case <-peerCtx.Done():
			}
		}
	}); err != nil {
		t.Fatalf("start SIP fault peer: %v", err)
	}
	return &sipFaultPeer{port: boundSIPInfoContact(t, peer, "udp").Port, results: results}
}

func runSIPFaultPeerCall(ctx context.Context, dialog *diago.DialogServerSession, result *sipFaultPeerResult) error {
	dialogCtx := dialog.Context()
	switch result.Destination {
	case "701", "704":
	case "702":
		timer := time.NewTimer(250 * time.Millisecond)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-dialogCtx.Done():
			return nil
		case <-ctx.Done():
			return nil
		}
	case "703":
		if err := dialog.Ringing(); err != nil {
			return fmt.Errorf("ring INVITE before CANCEL: %w", err)
		}
		select {
		case <-dialogCtx.Done():
		case <-ctx.Done():
		}
		cause := context.Cause(dialogCtx)
		if errors.Is(cause, sip.ErrTransactionCanceled) {
			return nil
		}
		if cause == nil {
			cause = context.Cause(ctx)
		}
		return fmt.Errorf("INVITE ended without wire CANCEL: %w", cause)
	default:
		return errors.Join(fmt.Errorf("unsupported SIP fault destination %q", result.Destination),
			dialog.Respond(sip.StatusNotFound, "Not Found", nil))
	}
	if ctx.Err() != nil || dialogCtx.Err() != nil {
		return nil
	}
	return echoSIPFaultPeerRTP(ctx, dialog, result)
}

func echoSIPFaultPeerRTP(ctx context.Context, dialog *diago.DialogServerSession, result *sipFaultPeerResult) (err error) {
	loopback := net.IPv4(127, 0, 0, 1)
	session := &media.MediaSession{
		Codecs: []media.Codec{media.CodecAudioUlaw},
		Laddr:  net.UDPAddr{IP: loopback},
		Mode:   sdp.ModeSendrecv,
	}
	if err := session.Init(); err != nil {
		return fmt.Errorf("bind SIP fault peer RTP: %w", err)
	}
	dialogCtx := dialog.Context()
	closeMedia := sync.OnceValue(session.Close)
	stopPeer := context.AfterFunc(ctx, func() { closeMedia() })
	stopDialog := context.AfterFunc(dialogCtx, func() { closeMedia() })
	defer func() {
		stopPeer()
		stopDialog()
		if closeErr := closeMedia(); closeErr != nil {
			err = errors.Join(err, fmt.Errorf("close SIP fault peer RTP: %w", closeErr))
		}
	}()

	if err := session.RemoteSDP(dialog.InviteRequest.Body(), false); err != nil {
		return fmt.Errorf("negotiate SIP fault peer PCMU: %w", err)
	}
	if !session.Raddr.IP.Equal(loopback) || session.Raddr.Port == 0 {
		return fmt.Errorf("SIP fault peer needs a loopback RTP destination, got %s", &session.Raddr)
	}
	if err := dialog.RespondSDP(session.LocalSDP(true)); err != nil {
		if errors.Is(context.Cause(dialogCtx), sip.ErrTransactionCanceled) ||
			(ctx.Err() != nil && (errors.Is(err, sip.ErrTransactionTerminated) || errors.Is(err, net.ErrClosed))) {
			return nil
		}
		return fmt.Errorf("answer SIP fault peer INVITE: %w", err)
	}

	buf := make([]byte, media.RTPBufSize)
	var packet rtp.Packet
	payloadType := session.CommonCodecs()[0].PayloadType
	dropRTP := result.Destination == "704"
	stopped := func(err error) bool {
		return errors.Is(err, net.ErrClosed) && (dialogCtx.Err() != nil || ctx.Err() != nil)
	}
	for {
		n, err := session.ReadRTP(buf, &packet)
		if err != nil {
			if stopped(err) {
				return nil
			}
			return fmt.Errorf("read SIP fault peer RTP: %w", err)
		}
		if n == 0 || packet.PayloadType != payloadType || len(packet.Payload) == 0 {
			continue
		}
		from, ok := session.ReadRTPFromAddr.(*net.UDPAddr)
		if !ok || from.Port != session.Raddr.Port || !from.IP.Equal(loopback) {
			continue
		}
		result.Received++
		if dropRTP && result.Received%5 == 4 {
			result.Dropped++
			continue
		}
		packet.SSRC ^= 1 << 31
		if err := session.WriteRTP(&packet); err != nil {
			if stopped(err) {
				return nil
			}
			return fmt.Errorf("echo SIP fault peer RTP: %w", err)
		}
		result.Echoed++
	}
}
