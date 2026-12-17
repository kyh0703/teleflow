package main

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"os"
	"strings"
	"time"
)

type mailConfig struct {
	addr, host, from, user, password string
	local                            bool
}

func mailConfigFromEnv() (mailConfig, error) {
	c := mailConfig{addr: os.Getenv("TELEFLOW_SMTP_ADDR"), from: os.Getenv("TELEFLOW_SMTP_FROM"), user: os.Getenv("TELEFLOW_SMTP_USER"), password: os.Getenv("TELEFLOW_SMTP_PASSWORD")}
	host, port, err := net.SplitHostPort(c.addr)
	if err != nil || host == "" || port == "" || strings.ContainsAny(host, "\r\n") {
		return c, errors.New("set TELEFLOW_SMTP_ADDR to host:port (STARTTLS)")
	}
	addr, err := mail.ParseAddress(c.from)
	if err != nil || addr.Address != c.from || strings.ContainsAny(c.from, "\r\n") {
		return c, errors.New("set TELEFLOW_SMTP_FROM to a mailbox address")
	}
	if (c.user == "") != (c.password == "") {
		return c, errors.New("SMTP credentials require both user and password")
	}
	c.host = host
	c.local = net.ParseIP(host).IsLoopback() && c.user == ""
	return c, nil
}

func (c mailConfig) send(ctx context.Context, recipient, code string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", c.addr)
	if err != nil {
		return err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	client, err := smtp.NewClient(conn, c.host)
	if err != nil {
		return err
	}
	if !c.local {
		if err := client.StartTLS(&tls.Config{ServerName: c.host, MinVersion: tls.VersionTLS12}); err != nil {
			return err
		}
	}
	if c.user != "" {
		if err := client.Auth(smtp.PlainAuth("", c.user, c.password, c.host)); err != nil {
			return err
		}
	}
	if err := client.Mail(c.from); err != nil {
		return err
	}
	if err := client.Rcpt(recipient); err != nil {
		return err
	}
	data, err := client.Data()
	if err != nil {
		return err
	}
	subject := mime.BEncoding.Encode("UTF-8", "TeleFlow Pro 7일 체험 코드")
	_, err = fmt.Fprintf(data, "From: TeleFlow <%s>\r\nTo: <%s>\r\nDate: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\nTeleFlow 설정 > 일반 > 라이선스에 아래 코드를 입력하세요.\r\n\r\n%s\r\n\r\n이 코드는 30분 안에 한 번만 쓸 수 있습니다. 최초 활성화부터 7일 동안 이용할 수 있으며, 코드를 다시 받아도 만료일은 바뀌지 않습니다.\r\n직접 요청하지 않았다면 이 메일을 무시하세요. 코드를 다른 사람에게 보내지 마세요.\r\n", c.from, recipient, time.Now().UTC().Format(time.RFC1123Z), subject, code)
	if err != nil {
		return err
	}
	if err = data.Close(); err != nil {
		return err
	}
	client.Quit()
	return nil
}
