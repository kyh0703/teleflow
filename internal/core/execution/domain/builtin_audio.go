package domain

import "errors"

func ParseBuiltinAudio(command SIPCommandType, raw any) (string, error) {
	if command != SIPCommandPlayAudio && command != SIPCommandRinging {
		return "", errors.New("builtinAudio requires PlayAudio or Ringing")
	}
	id, _ := raw.(string)
	switch id {
	case "hello-ko", "count-ko", "hello-en":
		return id, nil
	default:
		return "", errors.New("builtinAudio must be hello-ko, count-ko, or hello-en")
	}
}
