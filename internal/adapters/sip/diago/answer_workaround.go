package diago

import (
	"reflect"
	"unsafe"

	"github.com/emiago/diago"
)

type inboundAnswerExecutor interface {
	answerWithRemoteOffer(opts diago.AnswerOptions) error
	answerWithoutRemoteOffer(opts diago.AnswerOptions) error
}

type dialogServerSessionAnswerExecutor struct {
	session *diago.DialogServerSession
}

func (e dialogServerSessionAnswerExecutor) answerWithRemoteOffer(opts diago.AnswerOptions) error {
	return e.session.AnswerOptions(opts)
}

func (e dialogServerSessionAnswerExecutor) answerWithoutRemoteOffer(opts diago.AnswerOptions) error {
	applyDialogServerSessionAnswerCallbacks(e.session, opts)
	return e.session.AnswerLate()
}

func executeInboundAnswer(executor inboundAnswerExecutor, hasRemoteOffer bool, opts diago.AnswerOptions) error {
	if hasRemoteOffer {
		return executor.answerWithRemoteOffer(opts)
	}
	return executor.answerWithoutRemoteOffer(opts)
}

// diago v0.27.0 exposes AnswerLate without callback options, so late-offer answers
// need a minimal callback install step to preserve existing re-INVITE/REFER handling.
func applyDialogServerSessionAnswerCallbacks(session *diago.DialogServerSession, opts diago.AnswerOptions) {
	if session == nil {
		return
	}

	sessionValue := reflect.ValueOf(session)
	if sessionValue.Kind() != reflect.Pointer || sessionValue.IsNil() {
		return
	}

	sessionElem := sessionValue.Elem()
	if !sessionElem.IsValid() {
		return
	}

	dialogMediaField := sessionElem.FieldByName("DialogMedia")
	if dialogMediaField.IsValid() {
		setUnsafeFuncField(dialogMediaField.FieldByName("onMediaUpdate"), opts.OnMediaUpdate)
	}
	setUnsafeFuncField(sessionElem.FieldByName("onReferDialog"), opts.OnRefer)
}

func setUnsafeFuncField(field reflect.Value, fn any) {
	if !field.IsValid() || field.Kind() != reflect.Func || !field.CanAddr() {
		return
	}

	value := reflect.Zero(field.Type())
	if fn != nil {
		fnValue := reflect.ValueOf(fn)
		if !fnValue.Type().AssignableTo(field.Type()) {
			return
		}
		value = fnValue
	}

	reflect.NewAt(field.Type(), unsafe.Pointer(field.UnsafeAddr())).Elem().Set(value)
}
