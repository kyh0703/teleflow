package ports

import (
	"encoding/json"
	"testing"
)

func TestRegisterApprovalContextRoundTrip(t *testing.T) {
	approval := &RegisterApproval{WorkspaceID: "workspace", FlowSHA256: "digest", ProfileID: "profile", Revision: "revision"}
	if got := RegisterApprovalFromContext(WithRegisterApproval(t.Context(), approval)); got != approval {
		t.Fatalf("approval context returned %p, want %p", got, approval)
	}
	if got := RegisterApprovalFromContext(t.Context()); got != nil {
		t.Fatalf("empty context returned approval: %+v", got)
	}
}

func TestRegisterOverlayApprovalNamesOneProfilePerRun(t *testing.T) {
	serialized, err := json.Marshal(RegisterApproval{WorkspaceID: "workspace", FlowSHA256: "digest", ProfileID: "profile", Revision: "revision"})
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"workspaceId":"workspace","flowSha256":"digest","profileId":"profile","revision":"revision"}`
	if string(serialized) != want {
		t.Fatalf("approval JSON = %s, want %s", serialized, want)
	}
	var decoded RegisterApproval
	if err := json.Unmarshal([]byte(want), &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.ProfileID != "profile" || decoded.Revision != "revision" {
		t.Fatalf("decoded approval = %+v", decoded)
	}
}
