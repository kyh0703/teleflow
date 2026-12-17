package testhistory

type Dashboard struct {
	From        int64             `json:"from"`
	To          int64             `json:"to"`
	Passed      int               `json:"passed"`
	Failed      int               `json:"failed"`
	Stopped     int               `json:"stopped"`
	Attempted   int               `json:"attempted"`
	Answered    int               `json:"answered"`
	SIPProblems int               `json:"sipProblems"`
	WorstP95    *float64          `json:"worstP95"`
	LowestMOS   *float64          `json:"lowestMos"`
	Buckets     []DashboardBucket `json:"buckets"`
	Recent      []RecentRun       `json:"recent"`
	Failures    []RecentRun       `json:"failures"`
}

type DashboardBucket struct {
	Start   int64 `json:"start"`
	Passed  int   `json:"passed"`
	Failed  int   `json:"failed"`
	Stopped int   `json:"stopped"`
}
