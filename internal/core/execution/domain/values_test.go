package domain

import (
	"fmt"
	"strings"
	"testing"
)

func TestParseValuesCSVReadsSpreadsheetCSV(t *testing.T) {
	table, err := ParseValuesCSV("\ufeffCaller, Number ,Display Name\r\n1000,600,\"Smith, Alice\"\r\n1001,,Bob\r\n")
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(table.Columns) != "[caller number display name]" || fmt.Sprint(table.Rows) != "[[1000 600 Smith, Alice] [1001  Bob]]" {
		t.Fatalf("got %q %q", table.Columns, table.Rows)
	}
}

func TestParseValuesCSVRejectsUnusableFiles(t *testing.T) {
	for _, tc := range []struct{ name, csv, want string }{
		{"empty", "", "first line must name the columns"},
		{"header only", "caller\n", "has no rows"},
		{"blank column", "caller,\n1,2\n", "column 2 has no name"},
		{"duplicate column", "user,User\n1,2\n", `column "user" appears twice`},
		{"braces in name", "us{er\n1\n", `column "us{er" may only use letters, digits, spaces, _, - and .`},
		{"ragged row", "caller,number\n1000\n", "line 2"},
		{"too large", "caller\n" + strings.Repeat("1\n", MaxValuesBytes/2+1), "larger than 1 MB"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ParseValuesCSV(tc.csv); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want error containing %q", err, tc.want)
			}
		})
	}
}

func TestParseValuesCSVPreservesHashValues(t *testing.T) {
	table, err := ParseValuesCSV("number,pin\n#31#600,#123#\n600,1234\n")
	if err != nil {
		t.Fatal(err)
	}
	if got := fmt.Sprint(table.Rows); got != "[[#31#600 #123#] [600 1234]]" {
		t.Fatalf("got %q", got)
	}
}

func TestParseValuesCSVRejectsStrayQuotes(t *testing.T) {
	for _, content := range []string{"number\n600\n5\"\n", "number\n600\n\"ab\"cd\n", "number\n600\n \"ab\"\n", "number\n600\n\"ab\" \n"} {
		t.Run(content, func(t *testing.T) {
			if _, err := ParseValuesCSV(content); err == nil || !strings.Contains(err.Error(), "line 3") {
				t.Fatalf("got %v, want a line 3 CSV error", err)
			}
		})
	}
}

func TestParseValuesCSVNormalizesNewlines(t *testing.T) {
	for _, tc := range []struct{ content, want string }{
		{"number\n\"ab\"\r", "ab"},
		{"number\n600\r", "600"},
		{"number\r\n\"ab\r\ncd\"\r\n", "ab\ncd"},
		{"number\n\"a\"\"b\"\n", "a\"b"},
	} {
		table, err := ParseValuesCSV(tc.content)
		if err != nil {
			t.Fatal(err)
		}
		if got := table.Rows[0][0]; got != tc.want {
			t.Fatalf("for %q got %q, want %q", tc.content, got, tc.want)
		}
	}
}

func TestValuesRowsCycleAndCount(t *testing.T) {
	table, err := ParseValuesCSV("caller,number,phone\n5000000+1,0099+1,+14155551234\n7000,555-1234,10+5\n")
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for call := range 5 {
		row := table.Row(call)
		got = append(got, row["caller"]+"/"+row["number"]+"/"+row["phone"])
	}
	want := "[5000000/0099/+14155551234 7000/555-1234/10 5000001/0100/+14155551234 7000/555-1234/15 5000002/0101/+14155551234]"
	if fmt.Sprint(got) != want {
		t.Fatalf("got %v\nwant %s", got, want)
	}
}

func TestExpandPlaceholders(t *testing.T) {
	values := map[string]string{"number": "600", "display name": "Bob"}
	if got := ExpandPlaceholders("9{{ Number }}#{{display name}}", values); got != "9600#Bob" {
		t.Fatalf("got %q", got)
	}
	if got := PlaceholderNames("{{a}}-{{ B }}-{{a}}"); fmt.Sprint(got) != "[a b]" {
		t.Fatalf("got %q", got)
	}
	if got := ExpandPlaceholders("600", values); got != "600" {
		t.Fatalf("plain text changed: %q", got)
	}
}
