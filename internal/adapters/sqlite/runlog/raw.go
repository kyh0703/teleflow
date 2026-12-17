package runlog

import (
	"bytes"
	"compress/flate"
	"fmt"
	"io"
)

type rawEncoder struct {
	buffer bytes.Buffer
	writer *flate.Writer
}

func (c *rawEncoder) encode(body string) ([]byte, error) {
	c.buffer.Reset()
	c.buffer.WriteByte(1)
	if c.writer == nil {
		var err error
		c.writer, err = flate.NewWriter(&c.buffer, flate.BestSpeed)
		if err != nil {
			return nil, err
		}
	} else {
		c.writer.Reset(&c.buffer)
	}
	if _, err := io.WriteString(c.writer, body); err != nil {
		c.writer.Close()
		return nil, err
	}
	if err := c.writer.Close(); err != nil {
		return nil, err
	}
	return c.buffer.Bytes(), nil
}
func decodeRaw(body []byte) (string, error) {
	if len(body) == 0 || body[0] != 1 {
		return "", fmt.Errorf("unsupported raw message codec")
	}
	reader := flate.NewReader(bytes.NewReader(body[1:]))
	defer reader.Close()
	data, err := io.ReadAll(reader)
	return string(data), err
}
