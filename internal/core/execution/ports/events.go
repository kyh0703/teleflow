package ports

type EventEmitter interface {
	Emit(eventName string, data map[string]interface{})
}
