package diago

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

type phoneCommand struct {
	action, value string
	result        chan error
}

type phoneLine struct {
	ex           *Executor
	id           string
	ctx          context.Context
	commands     chan phoneCommand
	done         chan struct{}
	phase        string
	peer         string
	sipID        string
	invite       *outboundInviteResult
	server       *diago.DialogServerSession
	callDone     <-chan struct{}
	stopAudio    func()
	resumeMic    func()
	stopPlayback context.CancelFunc
	played       <-chan error
}

func (e *Engine) startPhoneLines(ctx context.Context, ex *Executor, graph *ExecutionGraph) {
	lines := make(map[string]*phoneLine, len(graph.Instances))
	for id := range graph.Instances {
		lines[id] = &phoneLine{
			ex: ex, id: id, ctx: ctx, phase: "ready",
			commands: make(chan phoneCommand), done: make(chan struct{}),
		}
	}
	e.mu.Lock()
	e.phones = lines
	e.mu.Unlock()
	for _, line := range lines {
		e.emitPhoneState(line.id, "ready", "", "", nil)
		e.wg.Go(line.run)
	}
}

func (e *Engine) emitPhoneState(id, phase, peer, sipID string, err error) {
	if e.emitter == nil {
		return
	}
	var message string
	if err != nil {
		message = redactSIPSecrets(err.Error())
	}
	e.emitter.Emit("scenario:phone-state", map[string]any{
		"instanceId": id, "phase": phase, "peer": peer, "sipCallId": sipID, "error": message,
	})
}

func (e *Engine) PhoneCommand(instanceID, action, value string) error {
	e.mu.Lock()
	line := e.phones[instanceID]
	running := e.terminal == terminalStateRunning
	e.mu.Unlock()
	if !running || line == nil {
		return errors.New("phone line is not running")
	}
	cmd := phoneCommand{action: action, value: value, result: make(chan error, 1)}
	select {
	case <-line.done:
		return errors.New("phone line is not running")
	case <-line.ctx.Done():
		return line.ctx.Err()
	case line.commands <- cmd:
	}
	select {
	case <-line.ctx.Done():
		return line.ctx.Err()
	case err := <-cmd.result:
		return err
	}
}

func (p *phoneLine) run() {
	defer close(p.done)
	inst, err := p.ex.im.GetInstance(p.id)
	if err != nil {
		p.ex.engine.emitPhoneState(p.id, "error", "", "", err)
		return
	}
	defer p.shutdown()
	for p.ctx.Err() == nil {
		select {
		case <-p.ctx.Done():
			return
		case incoming := <-inst.incomingCh:
			p.incoming(inst, incoming.dialog)
		case <-p.callDone:
			if p.invite != nil {
				p.dialResult()
			} else {
				p.finish(nil)
			}
		case err := <-p.played:
			p.stopPlayback()
			p.stopPlayback, p.played = nil, nil
			if err != nil {
				p.ex.engine.emitPhoneState(p.id, p.phase, p.peer, p.sipID, err)
			}
		case cmd := <-p.commands:
			cmd.result <- p.command(cmd.action, cmd.value)
		}
	}
}

func (p *phoneLine) transition(phase string) {
	p.phase = phase
	p.ex.engine.emitPhoneState(p.id, phase, p.peer, p.sipID, nil)
}

func (p *phoneLine) command(action, value string) error {
	if err := p.ctx.Err(); err != nil {
		return err
	}
	if action == "dial" || action == "transfer" {
		value = strings.TrimSpace(value)
		if value == "" || strings.Trim(value, "0123456789+*#") != "" {
			return errors.New("phone destination must be a dialed number")
		}
	}
	switch p.phase {
	case "ready":
		if action == "dial" {
			return p.dial(value)
		}
	case "dialing":
		if action == "hangup" {
			err := p.ex.executeCancel(p.ctx, p.id, &GraphNode{})
			<-p.invite.done
			if p.invite.err == nil {
				return p.release(p.ctx)
			}
			p.finish(err)
			return err
		}
	case "incoming":
		switch action {
		case "answer":
			return p.answer()
		case "reject", "hangup":
			return p.reject(p.ctx)
		}
	case "connected", "held":
		ctx, cancel := context.WithTimeout(p.ctx, 5*time.Second)
		defer cancel()
		switch action {
		case "hangup":
			return p.release(ctx)
		case "transfer":
			p.stopPlaying()
			if _, err := p.ex.sendBlindRefer(ctx, p.id, &GraphNode{Number: value}); err != nil {
				return err
			}
			return p.release(p.ctx)
		case "hold":
			if p.phase == "connected" {
				p.stopPlaying()
				resume := p.ex.pausePhoneMicrophone(p.id)
				if err := p.ex.executeHold(ctx, p.id, &GraphNode{}); err != nil {
					resume()
					return err
				}
				p.resumeMic = resume
				p.transition("held")
				return nil
			}
		case "resume":
			if p.phase == "held" {
				if err := p.ex.executeRetrieve(ctx, p.id, &GraphNode{}); err != nil {
					return err
				}
				p.resumeMic()
				p.resumeMic = nil
				p.transition("connected")
				return nil
			}
		case "play":
			if p.phase == "connected" {
				return p.play(value)
			}
		case "stopAudio":
			p.stopPlaying()
			return nil
		}
	}
	return fmt.Errorf("phone action %q unavailable while %s", action, p.phase)
}

func (p *phoneLine) callNode() *GraphNode {
	return &GraphNode{Data: map[string]any{"recordAudio": ports.PhoneRecording(p.ctx, p.id)}}
}

func (p *phoneLine) dial(number string) error {
	node := p.callNode()
	node.Number = number
	err := p.ex.executeMakeCall(p.ctx, p.id, node)
	p.peer = number
	p.invite = p.ex.sessions.outboundInvite(p.id, defaultCallID)
	if p.invite != nil {
		p.sipID, p.callDone = p.invite.sipID, p.invite.done
	}
	if err != nil {
		if p.invite != nil {
			<-p.invite.done
		}
		p.finish(err)
		return err
	}
	p.transition("dialing")
	return nil
}

func (p *phoneLine) dialResult() {
	err := p.invite.err
	p.invite = nil
	p.ex.sessions.clearOutboundInvite(p.id, defaultCallID)
	if err != nil {
		p.finish(err)
		return
	}
	p.connected()
}

func (p *phoneLine) incoming(inst *ManagedInstance, dialog *diago.DialogServerSession) {
	if dialog.Context().Err() != nil {
		return
	}
	if p.phase != "ready" {
		stop := abortPhoneResponse(p.ctx, dialog, 3*time.Second)
		defer stop()
		if err := dialog.Respond(sip.StatusBusyHere, "Busy Here", nil); err != nil {
			dialog.Abort(err)
		}
		return
	}
	if timer, enabled := inst.terminalTimer("uas"); enabled {
		stop := abortPhoneResponse(p.ctx, dialog, 3*time.Second)
		accepted, err := dialog.EnableSessionTimer(inst.serveCtx, timer)
		stop()
		if err != nil {
			dialog.Abort(err)
			p.ex.engine.emitPhoneState(p.id, "error", dialog.FromUser(), dialogSIPCallID(dialog), err)
			return
		}
		if !accepted {
			return
		}
	}
	p.server = dialog
	p.peer, p.sipID = dialog.FromUser(), dialogSIPCallID(dialog)
	p.callDone = dialog.Context().Done()
	p.ex.sessions.StoreDialog(p.id, defaultCallID, dialog)
	if err := p.ex.executeRinging(p.ctx, p.id, &GraphNode{}); err != nil {
		p.finish(err)
		return
	}
	p.transition("incoming")
}

func abortPhoneResponse(ctx context.Context, dialog *diago.DialogServerSession, timeout time.Duration) func() {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	done := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		dialog.Abort(ctx.Err())
		close(done)
	})
	return func() {
		if !stop() {
			<-done
		}
		cancel()
	}
}

func (p *phoneLine) answer() error {
	stop := abortPhoneResponse(p.ctx, p.server, 30*time.Second)
	err := p.ex.executeAnswer(p.ctx, p.id, p.callNode())
	stop()
	if err != nil {
		p.finish(err)
		return err
	}
	p.connected()
	return nil
}

func (p *phoneLine) reject(ctx context.Context) error {
	stop := abortPhoneResponse(ctx, p.server, 3*time.Second)
	err := p.ex.executeReject(ctx, p.id, &GraphNode{ResponseCode: sip.StatusBusyHere})
	stop()
	p.finish(err)
	return err
}

func (p *phoneLine) connected() {
	dialog, ok := p.ex.sessions.GetDialog(p.id, defaultCallID)
	if !ok || dialog.Context().Err() != nil {
		p.finish(nil)
		return
	}
	p.callDone = dialog.Context().Done()
	p.stopAudio = p.ex.startPhoneAudio(p.ctx, p.id, defaultCallID)
	p.transition("connected")
}

func (p *phoneLine) play(value string) error {
	node := &GraphNode{}
	if builtin, ok := strings.CutPrefix(value, "builtin:"); ok {
		node.BuiltinAudio = builtin
	} else {
		switch strings.ToLower(filepath.Ext(value)) {
		case ".wav", ".mp3", ".pcm":
		default:
			return errors.New("select a WAV, MP3 or PCM audio file")
		}
		info, err := os.Stat(value)
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return errors.New("playback requires a regular file")
		}
		node.FilePath = value
	}
	source, err := openNodeAudio(p.ctx, node)
	if err != nil {
		return err
	}
	p.stopPlaying()
	media := p.ex.sessions.dialogMedia(p.id, defaultCallID)
	ctx, cancel := context.WithCancel(p.ctx)
	played := make(chan error, 1)
	p.stopPlayback, p.played = cancel, played
	resume := p.ex.pausePhoneMicrophone(p.id)
	p.ex.engine.emitActionLog("", p.id, "Playing audio file: "+source.name, "info", WithCallID(defaultCallID))
	go func() {
		_, err := source.play(ctx, media)
		resume()
		played <- errors.Join(err, source.Close())
	}()
	return nil
}

func (p *phoneLine) stopPlaying() {
	if p.stopPlayback != nil {
		p.stopPlayback()
		<-p.played
		p.stopPlayback, p.played = nil, nil
	}
}

func (p *phoneLine) stopMedia() {
	p.stopPlaying()
	if p.stopAudio != nil {
		p.stopAudio()
		p.stopAudio = nil
	}
	if p.resumeMic != nil {
		p.resumeMic()
		p.resumeMic = nil
	}
}

func (p *phoneLine) release(ctx context.Context) error {
	p.stopMedia()
	err := p.ex.executeRelease(ctx, p.id, &GraphNode{})
	p.finish(err)
	return err
}

func (p *phoneLine) finish(err error) {
	p.stopMedia()
	if err != nil && p.server != nil && p.server.Context().Err() == nil {
		p.server.Abort(err)
	}
	if dialog, ok := p.ex.sessions.GetDialog(p.id, defaultCallID); ok {
		err = errors.Join(err, dialog.Close())
	}
	p.ex.sessions.DeleteDialog(p.id, defaultCallID)
	phase := "ended"
	if err != nil {
		phase = "error"
	}
	p.ex.engine.emitPhoneState(p.id, phase, p.peer, p.sipID, err)
	p.phase, p.peer, p.sipID = "ready", "", ""
	p.invite, p.server, p.callDone = nil, nil, nil
}

func (p *phoneLine) shutdown() {
	if p.phase == "ready" {
		return
	}
	if p.invite != nil {
		<-p.invite.done
		if p.invite.err != nil {
			p.finish(nil)
			return
		}
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(p.ctx), 3*time.Second)
	defer cancel()
	if p.phase == "incoming" {
		_ = p.reject(ctx)
	} else {
		_ = p.release(ctx)
	}
}
