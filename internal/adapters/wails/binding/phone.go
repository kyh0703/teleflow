package binding

import "teleflow/internal/app/scenario/templates"

func (e *EngineBinding) StartPhone(lines []templates.Request) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.StartPhone(lines)
}
func (e *EngineBinding) StopPhone() error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.StopPhone()
}
func (e *EngineBinding) SelectPhoneRegistrar(instanceID string, secondary bool) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.SelectPhoneRegistrar(instanceID, secondary)
}
func (e *EngineBinding) PhoneCommand(instanceID, action, value string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.PhoneCommand(instanceID, action, value)
}
func (e *EngineBinding) PhonePCM(instanceID, sipCallID, pcm string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.PhonePCM(instanceID, sipCallID, pcm)
}
func (e *EngineBinding) PhoneMicrophone(instanceID, sipCallID string, microphone, speaker bool) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.PhoneMicrophone(instanceID, sipCallID, microphone, speaker)
}
