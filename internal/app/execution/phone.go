package execution

import (
	"errors"
	"fmt"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
)

type phoneSet struct {
	lines     map[string]domain.SipInstanceConfig
	recording map[string]bool
}

func (s *Service) StartPhone(requests []templates.Request) error {
	if len(requests) == 0 || len(requests) > 16 {
		return errors.New("provide 1 to 16 phone lines")
	}
	phones := &phoneSet{lines: make(map[string]domain.SipInstanceConfig, len(requests)), recording: make(map[string]bool, len(requests))}
	for i, r := range requests {
		r.Kind, r.Name = templates.PBXIncoming, "Softphone"
		if r.AudioPath != "" || r.BuiltinAudio != "" {
			return errors.New("choose audio after connecting")
		}
		scenario, err := templates.BuildPhone(r)
		if err != nil {
			return fmt.Errorf("line %d: %w", i+1, err)
		}
		graph, err := compiler.ParseScenario(scenario.FlowData)
		if err != nil {
			return fmt.Errorf("line %d: %w", i+1, err)
		}
		for _, chain := range graph.Instances {
			c := chain.Config
			if _, exists := phones.lines[c.DN]; exists {
				return errors.New("duplicate extension")
			}
			c.ID, c.Label = c.DN, c.DN
			c.Codecs = []string{"PCMU", "PCMA"}
			phones.lines[c.ID] = c
			phones.recording[c.ID] = r.RecordAudio
		}
	}
	return s.start("operator-phone", nil, nil, nil, phones, nil)
}
func (s *Service) SelectPhoneRegistrar(instanceID string, secondary bool) error {
	s.mu.Lock()
	runner, ok := s.runner.(interface {
		SelectPhoneRegistrar(string, bool) error
	})
	available := s.drained != nil && s.starting == nil && s.stopping == nil && !s.closing && s.test == nil && s.suite == nil
	s.mu.Unlock()
	if !ok || !available {
		return errors.New("registrar selection requires an active phone or interactive scenario")
	}
	return runner.SelectPhoneRegistrar(instanceID, secondary)
}

func (s *Service) StopPhone() error {
	s.mu.Lock()
	if !s.phoneActive {
		s.mu.Unlock()
		return errors.New("no active phone session")
	}
	stop := s.stopRunnerLocked()
	s.mu.Unlock()
	<-stop.done
	return stop.err
}

type phoneController interface {
	PhoneCommand(instanceID, action, value string) error
	PhonePCM(instanceID, sipCallID, pcm string) error
	PhoneMicrophone(instanceID, sipCallID string, microphone, speaker bool) error
}

func (s *Service) phone() (phoneController, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.runner.(phoneController)
	if !ok || !s.phoneActive || s.stopping != nil || s.closing {
		return nil, errors.New("no active phone session")
	}
	return p, nil
}
func (s *Service) PhoneCommand(instanceID, action, value string) error {
	p, err := s.phone()
	if err != nil {
		return err
	}
	return p.PhoneCommand(instanceID, action, value)
}
func (s *Service) PhonePCM(instanceID, sipCallID, pcm string) error {
	p, err := s.phone()
	if err != nil {
		return err
	}
	return p.PhonePCM(instanceID, sipCallID, pcm)
}
func (s *Service) PhoneMicrophone(instanceID, sipCallID string, microphone, speaker bool) error {
	p, err := s.phone()
	if err != nil {
		return err
	}
	return p.PhoneMicrophone(instanceID, sipCallID, microphone, speaker)
}
