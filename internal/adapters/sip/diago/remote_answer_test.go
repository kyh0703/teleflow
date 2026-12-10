package diago

import (
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
)

func TestRemoteAnswerHeaderParameters(t *testing.T) {
	for _, tc := range []struct {
		name, header, value string
		delay               time.Duration
		present, invalid    bool
	}{
		{name: "call info list", header: "Call-Info", value: "<sip:pbx>;answer-after=1, <sip:backup>", delay: time.Second, present: true},
		{name: "uri parameter is not answer request", header: "Call-Info", value: "<sip:pbx;answer-after=0>"},
		{name: "case insensitive", header: "Call-Info", value: "<sip:pbx>;AnSwEr-AfTeR=2", delay: 2 * time.Second, present: true},
		{name: "negative", header: "Call-Info", value: "<sip:pbx>;answer-after=-1", invalid: true},
		{name: "fractional", header: "Call-Info", value: "<sip:pbx>;answer-after=0.5", invalid: true},
		{name: "overflow", header: "Call-Info", value: "<sip:pbx>;answer-after=99999999999999999999", invalid: true},
		{name: "alert autoanswer", header: "Alert-Info", value: "<sip:pbx>;info=alert-autoanswer", present: true},
		{name: "manual answer", header: "Answer-Mode", value: "Manual"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			invite := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", User: "200", Host: "localhost"})
			invite.AppendHeader(sip.NewHeader(tc.header, tc.value))
			delay, present, err := inviteAutoAnswerDelay(invite)
			if (err != nil) != tc.invalid || present != tc.present || delay != tc.delay {
				t.Fatalf("delay %v, present %t, err %v; want %v, %t, invalid %t", delay, present, err, tc.delay, tc.present, tc.invalid)
			}
		})
	}
}
