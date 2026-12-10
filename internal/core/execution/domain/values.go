package domain

import (
	"encoding/csv"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

const MaxValuesBytes = 1 << 20

type ValuesTable struct {
	Columns     []string
	Rows        [][]string
	EachRowOnce bool
}

var placeholderPattern = regexp.MustCompile(`\{\{\s*([^{}]*?)\s*\}\}`)

func ParseValuesCSV(content string) (*ValuesTable, error) {
	if len(content) > MaxValuesBytes {
		return nil, errors.New("the file is larger than 1 MB")
	}
	reader := csv.NewReader(strings.NewReader(strings.TrimPrefix(content, "\ufeff")))
	header, err := reader.Read()
	if err != nil {
		return nil, errors.New("the first line must name the columns")
	}
	table := &ValuesTable{Columns: make([]string, len(header))}
	for i, raw := range header {
		name := strings.ToLower(strings.TrimSpace(raw))
		switch {
		case name == "":
			return nil, fmt.Errorf("column %d has no name", i+1)
		case strings.ContainsFunc(name, func(r rune) bool {
			return !unicode.IsLetter(r) && !unicode.IsDigit(r) && !strings.ContainsRune(" _-.", r)
		}):
			return nil, fmt.Errorf("column %q may only use letters, digits, spaces, _, - and .", name)
		case slices.Contains(table.Columns[:i], name):
			return nil, fmt.Errorf("column %q appears twice", name)
		}
		table.Columns[i] = name
	}
	table.Rows, err = reader.ReadAll()
	if err != nil {
		return nil, err
	}
	switch {
	case len(table.Rows) == 0:
		return nil, errors.New("the file has no rows")
	case len(table.Rows) > MaxStartPoolCalls:
		return nil, fmt.Errorf("the file has more than %d rows", MaxStartPoolCalls)
	}
	return table, nil
}

func (t *ValuesTable) Row(call int) map[string]string {
	row := t.Rows[call%len(t.Rows)]
	round := call / len(t.Rows)
	values := make(map[string]string, len(t.Columns))
	for i, column := range t.Columns {
		values[column] = countedValue(row[i], round)
	}
	return values
}

func countedValue(value string, round int) string {
	start, step, found := strings.Cut(value, "+")
	if !found || !allDigits(start) || !allDigits(step) {
		return value
	}
	first, err := strconv.ParseInt(start, 10, 64)
	if err != nil {
		return value
	}
	increment, err := strconv.ParseInt(step, 10, 64)
	if err != nil || (round > 0 && increment > (math.MaxInt64-first)/int64(round)) {
		return value
	}
	return fmt.Sprintf("%0*d", len(start), first+increment*int64(round))
}

func allDigits(value string) bool {
	return value != "" && strings.IndexFunc(value, func(r rune) bool { return r < '0' || r > '9' }) < 0
}

func PlaceholderNames(value string) []string {
	var names []string
	for _, match := range placeholderPattern.FindAllStringSubmatch(value, -1) {
		if name := strings.ToLower(match[1]); !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	return names
}

func ExpandPlaceholders(value string, values map[string]string) string {
	if !strings.Contains(value, "{{") {
		return value
	}
	return placeholderPattern.ReplaceAllStringFunc(value, func(match string) string {
		name := strings.ToLower(placeholderPattern.FindStringSubmatch(match)[1])
		if replacement, ok := values[name]; ok {
			return replacement
		}
		return match
	})
}
