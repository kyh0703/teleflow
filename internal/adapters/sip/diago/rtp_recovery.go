package diago

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

const (
	rtpRecoveryPoll      = 100 * time.Millisecond
	rtpRecoveryGap       = 800 * time.Millisecond
	rtpRecoveryRecentRTP = 3 * time.Second
	rtpRecoverySIPBudget = 3 * time.Second
)

var errRTPPlaybackGap = errors.New("inbound RTP interrupted during playback")

type rtpPlaybackGap struct {
	txPackets uint64
	txSince   time.Time
}

func (g *rtpPlaybackGap) stalled(now, lastAudio time.Time, txPackets uint64) bool {
	advanced := txPackets > g.txPackets
	g.txPackets = txPackets
	if !advanced || lastAudio.IsZero() || now.Sub(lastAudio) > rtpRecoveryRecentRTP {
		g.txSince = time.Time{}
		return false
	}
	if g.txSince.IsZero() {
		g.txSince = now
	}
	return now.Sub(g.txSince) >= rtpRecoveryGap && now.Sub(lastAudio) >= rtpRecoveryGap
}

func (ss *SessionStore) claimRTPRecovery(key logicalSessionKey, dialog diago.DialogSession) bool {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	if ss.dialogs[key] != dialog {
		return false
	}
	if _, used := ss.rtpRecovery[key]; used {
		return false
	}
	if ss.rtpRecovery == nil {
		ss.rtpRecovery = make(map[logicalSessionKey]struct{})
	}
	ss.rtpRecovery[key] = struct{}{}
	return true
}

func (ex *Executor) watchRTPPlayback(ctx context.Context, stop context.CancelCauseFunc, raw *sipgo.Dialog, dialog diago.DialogSession, instanceID, callID string, session *media.RTPSession) <-chan struct{} {
	done := make(chan struct{})
	gap := rtpPlaybackGap{txPackets: session.WriteStats().PacketsCount}
	go func() {
		defer close(done)
		ticker := time.NewTicker(rtpRecoveryPoll)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if raw.LoadState() != sip.DialogStateConfirmed || ctx.Err() != nil {
					return
				}
				if gap.stalled(time.Now(), session.LastG711RTP(), session.WriteStats().PacketsCount) {
					if ex.sessions.claimRTPRecovery(sessionKey(instanceID, callID), dialog) {
						stop(errRTPPlaybackGap)
					}
					return
				}
			}
		}
	}()
	return done
}

func (ex *Executor) renegotiateRTP(ctx context.Context, instanceID string, node *GraphNode, dialog diago.DialogSession) error {
	holder, ok := dialog.(interface {
		Hold(context.Context) error
		Unhold(context.Context) error
	})
	if !ok {
		return errors.New("RTP recovery requires in-dialog hold and retrieve")
	}
	ctx, cancel := context.WithTimeout(ctx, rtpRecoverySIPBudget)
	defer cancel()
	stopOnEnd := context.AfterFunc(dialog.DialogSIP().Context(), cancel)
	defer stopOnEnd()

	ex.emitNodeActionLog(node, instanceID, "Inbound RTP interrupted during playback; renegotiating media", "info")
	if err := holder.Hold(ctx); err != nil {
		return fmt.Errorf("RTP recovery hold: %w", err)
	}
	if err := holder.Unhold(ctx); err != nil {
		return fmt.Errorf("RTP recovery retrieve: %w", err)
	}
	return nil
}
