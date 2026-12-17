package main

import (
	"reflect"
	"testing"
)

func TestServerOriginPatterns(t *testing.T) {
	for _, tc := range []struct {
		name string
		raw  string
		want []string
	}{
		{name: "unset"},
		{name: "blank", raw: "  ,  "},
		{name: "single", raw: "https://preview.example:19478", want: []string{"https://preview.example:19478"}},
		{name: "list trims and skips empty", raw: " https://a.example ,, https://b.example:443 ", want: []string{"https://a.example", "https://b.example:443"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := serverOriginPatterns(tc.raw); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("serverOriginPatterns(%q) = %#v, want %#v", tc.raw, got, tc.want)
			}
		})
	}
}
