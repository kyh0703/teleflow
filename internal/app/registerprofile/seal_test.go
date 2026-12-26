package registerprofile

import (
	"bytes"
	"reflect"
	"testing"
)

func TestRegisterOverlayOpensEntriesSealedWithTheRemovedInterval(t *testing.T) {
	key := bytes.Repeat([]byte{7}, sealingKeyBytes)
	aead, binding, err := sealer(key, "workspace", "profile", "revision")
	if err != nil {
		t.Fatal(err)
	}
	sealed := aead.Seal(nil, nil, []byte(`{"interval":120,"default":{"authId":"alice","password":"pw-default"},"accounts":[{"dn":"0200","authId":"","password":"pw-0200"}],"ranges":[{"startDn":"1000","endDn":"1099","password":"pw-range"}]}`), binding)
	opened, err := openEntries(key, "workspace", Record{ID: "profile", Revision: "revision", Sealed: sealed})
	if err != nil {
		t.Fatalf("row sealed before the interval was removed no longer opens: %v", err)
	}
	want := entries{
		Default:  &DefaultInput{AuthID: "alice", Password: "pw-default"},
		Accounts: []AccountInput{{DN: "0200", Password: "pw-0200"}},
		Ranges:   []RangeInput{{StartDN: "1000", EndDN: "1099", Password: "pw-range"}},
	}
	if !reflect.DeepEqual(opened, want) {
		t.Fatalf("opened = %+v, want %+v", opened, want)
	}
}
