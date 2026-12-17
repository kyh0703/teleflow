package sipcheck

type RoutingHeaderEvidence struct {
	Direction string   `json:"direction"`
	Field     string   `json:"field"`
	Operator  string   `json:"operator"`
	Expected  string   `json:"expected,omitempty"`
	Observed  []string `json:"observed,omitempty"`
	Compared  []string `json:"compared,omitempty"`
	Status    string   `json:"status"`
	Passed    bool     `json:"passed"`
}
