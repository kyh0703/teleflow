package diago

type DeviceRequest struct {
	Profile    PBXProbeProfile `json:"profile"`
	DeviceID   string          `json:"deviceId"`
	AuthID     string          `json:"authId"`
	Password   string          `json:"password"`
	Interval   int             `json:"interval"`
	NATSIPIP   string          `json:"natSipIp,omitempty"`
	NATSIPPort string          `json:"natSipPort,omitempty"`
}

type DeviceStatus struct {
	Phase    string      `json:"phase"`
	DeviceID string      `json:"deviceId"`
	Interval int         `json:"interval"`
	Code     int         `json:"code"`
	Error    string      `json:"error"`
	Logs     []DeviceLog `json:"logs"`
}

type DeviceLog struct {
	Time      string `json:"time"`
	Direction string `json:"direction"`
	Code      int    `json:"code"`
	Message   string `json:"message"`
}
