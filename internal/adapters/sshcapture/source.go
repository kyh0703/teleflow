package sshcapture

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"teleflow/internal/app/livecapture"
)

var errTsharkUnavailable = errors.New("remote tshark is unavailable; install tshark on the capture server")

type Source struct{}

func (s Source) Run(ctx context.Context, cfg livecapture.Config, ready func(), record func(string)) error {
	if err := s.Validate(cfg); err != nil {
		return err
	}
	runCtx, cancel := context.WithTimeout(ctx, time.Duration(cfg.Duration+15)*time.Second)
	defer cancel()
	cmd := exec.CommandContext(runCtx, "ssh",
		"-F", "none", "-T", "-a", "-x",
		"-o", "BatchMode=yes", "-o", "PreferredAuthentications=publickey",
		"-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no",
		"-o", "ClearAllForwardings=yes", "-o", "ConnectTimeout=8",
		"-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=2",
		"-p", strconv.Itoa(cfg.Port), "-l", cfg.User, "--", cfg.Host, remoteCommand(cfg))
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return errors.New("could not open SSH control channel")
	}
	cmd.Cancel = stdin.Close
	cmd.WaitDelay = 2 * time.Second
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return errors.New("could not open SSH capture channel")
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return errors.New("could not open SSH diagnostic channel")
	}
	if err := cmd.Start(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("OpenSSH client is unavailable; install ssh and check PATH")
	}

	started := false
	markReady := sync.OnceFunc(func() {
		if runCtx.Err() == nil {
			started = true
			ready()
		}
	})
	diagnostics := make(chan error)
	go func() {
		banner := "Capturing on '" + cfg.Interface + "'"
		namedInterface := ": " + cfg.Interface + "'"
		scanner := bufio.NewScanner(stderr)
		var failure error
		for scanner.Scan() {
			line := scanner.Text()
			if line == banner || strings.HasPrefix(line, "Capturing on '") && strings.HasSuffix(line, namedInterface) {
				markReady()
			} else if failure == nil {
				failure = diagnose(line)
			}
		}
		if scanner.Err() != nil {
			cancel()
		}
		diagnostics <- failure
	}()

	rows := bufio.NewScanner(stdout)
	firstRow := true
	for rows.Scan() {
		line := rows.Bytes()
		if len(line) == 0 || line[0] < '0' || line[0] > '9' || bytes.Count(line, []byte{'\t'}) != livecapture.FieldCount-1 {
			continue
		}
		if firstRow {
			epoch, _, _ := bytes.Cut(line, []byte{'\t'})
			if _, err := strconv.ParseFloat(string(epoch), 64); err != nil {
				continue
			}
			firstRow = false
			markReady()
		}
		if runCtx.Err() == nil {
			record(rows.Text())
		}
	}
	if rows.Err() != nil {
		cancel()
	}
	failure := <-diagnostics
	err = cmd.Wait()
	switch {
	case ctx.Err() != nil:
		return ctx.Err()
	case failure != nil:
		return failure
	case runCtx.Err() == context.DeadlineExceeded:
		return errors.New("SSH capture timed out")
	case runCtx.Err() != nil:
		return errors.New("failed to read the SSH capture stream")
	case cmd.ProcessState.ExitCode() == 127:
		return errTsharkUnavailable
	case cmd.ProcessState.ExitCode() == 255:
		return errors.New("SSH connection failed; check the host, port and network")
	case err != nil || !started:
		return errors.New("remote tshark capture failed; check the interface and capture settings")
	}
	return nil
}

func remoteCommand(cfg livecapture.Config) string {
	bpf := fmt.Sprintf("host %s and (udp port %d or tcp port %d or udp portrange %d-%d)",
		cfg.Address, cfg.SIPPort, cfg.SIPPort, cfg.RTPStart, cfg.RTPEnd)
	display := fmt.Sprintf("((sip.Method or sip.Status-Code) and (udp.port == %d or tcp.port == %d)) or "+
		"(rtp.version == 2 and rtp.ssrc and udp.port in {%d..%d})", cfg.SIPPort, cfg.SIPPort, cfg.RTPStart, cfg.RTPEnd)
	rtp := strconv.Itoa(cfg.RTPStart)
	if cfg.RTPStart != cfg.RTPEnd {
		rtp += "-" + strconv.Itoa(cfg.RTPEnd)
	}
	return fmt.Sprintf(`export LC_ALL=C
interface=%s
separator=$(printf '\b')
capture() {
  tshark -l -n -p -i "$interface" -a duration:%d -f '%s' \
    -d udp.port==%d,sip -d tcp.port==%d,sip -d udp.port==%s,rtp -Y '%s' \
    -T fields -E "separator=$separator" -E quote=n -E occurrence=a -E 'aggregator=|' \
    -e frame.time_epoch -e ip.src -e ipv6.src -e ip.dst -e ipv6.dst \
    -e udp.srcport -e udp.dstport -e tcp.srcport -e tcp.dstport \
    -e sip.Method -e sip.Status-Code -e sip.CSeq.method -e sip.Call-ID -e sip.CSeq.seq \
    -e rtp.ssrc -e rtp.p_type -e rtp.seq -e frame.len -e rtp.timestamp \
    -e sip.from.tag -e sip.to.tag -e sip.Via.branch -e sdp.version -e sdp.connection_info.address \
    -e sdp.media -e sdp.media.format -e sdp.mime.type -e sdp.sample_rate \
    -e sdp.session_attr -e sdp.media_attr -e sdp.invalid -e sdp.unknown -e frame.number \
    </dev/null 3<&- 4>&- 5>&- 6>&- &
`, cfg.Interface, cfg.Duration, bpf, cfg.SIPPort, cfg.SIPPort, rtp, display) + `  pid=$!
  trap 'kill -TERM "$pid" 2>/dev/null' HUP INT TERM
  (IFS= read -r stop <&3; kill -TERM "$pid" 2>/dev/null) &
  watcher=$!
  wait "$pid"
  status=$?
  kill "$watcher" 2>/dev/null
  wait "$watcher" 2>/dev/null
  printf '%d' "$status" >&5
}
diagnostics() {
  while IFS= read -r message || [ -n "$message" ]; do
    case "$message" in
      "Capturing on '$interface'"|"Capturing on '"*": $interface'") printf "Capturing on '%s'\n" "$interface" ;;
      *[Pp]ermission\ denied*|*[Pp]ermission\ to\ capture*|*[Oo]peration\ not\ permitted*) printf 'permission denied\n' ;;
      *"tshark: not found"*|*"tshark: command not found"*) printf 'tshark: not found\n' ;;
    esac
  done
}
project() {
  set -f
  IFS='|'
  while IFS="$separator" read -r epoch src4 src6 dst4 dst6 udpSrc udpDst tcpSrc tcpDst \
      method code cseqMethod callID cseq ssrc payload sequence length timestamp \
      fromTag toTag branch version address media formats mime rates \
      sessionAttrs mediaAttrs invalid unknown frame; do
    case "$frame" in ''|*[!0-9]*) continue ;; esac
    case "$epoch" in ''|*[!0-9.]*) continue ;; esac
    set -- "$epoch" "$src4" "$src6" "$dst4" "$dst6" "$udpSrc" "$udpDst" "$tcpSrc" "$tcpDst" \
      "$method" "$code" "$cseqMethod" "$callID" "$cseq" "$ssrc" "$payload" "$sequence" "$length" "$timestamp" \
      "$fromTag" "$toTag" "$branch" "$version" "$address" "$media" "$formats" "$mime" "$rates"
    case "$*$sessionAttrs$mediaAttrs$invalid$unknown" in *[[:cntrl:]]*) continue ;; esac
    direction=
    if [ "$version" = 0 ] && [ -z "$invalid$unknown" ]; then
      direction=sendrecv
      for attr in $sessionAttrs $mediaAttrs; do
        case "$attr" in sendrecv) continue ;; esac
        case "${attr%%:*}" in
          ''|*[!a-zA-Z0-9._+-]*|[Ss][Ee][Nn][Dd][Oo][Nn][Ll][Yy]|[Rr][Ee][Cc][Vv][Oo][Nn][Ll][Yy]|\
          [Ii][Nn][Aa][Cc][Tt][Ii][Vv][Ee]|[Ss][Ee][Nn][Dd][Rr][Ee][Cc][Vv])
            direction=restricted; break ;;
        esac
      done
    elif [ -n "$version$media$sessionAttrs$mediaAttrs$invalid$unknown" ]; then
      direction=restricted
    fi
    printf '%s\t' "$@"
    printf '%s\n' "$direction"
  done
}
exec 3<&0 4>&1
status=$(
  exec 5>&1
  { capture 2>&1 >&6 | diagnostics >&2; } 6>&1 | project >&4
)
exit "$status"`
}

func diagnose(line string) error {
	line = strings.ToLower(line)
	switch {
	case strings.Contains(line, "no matching host key type"):
		return errors.New("SSH host key algorithms are incompatible; check the server configuration")
	case strings.Contains(line, "host key verification failed"), strings.Contains(line, "host identification has changed"),
		strings.Contains(line, "host key is known"):
		return errors.New("SSH host key verification failed; verify the server in known_hosts")
	case strings.Contains(line, "permission denied ("), strings.Contains(line, "authentication failed"),
		strings.Contains(line, "too many authentication failures"):
		return errors.New("SSH authentication failed; check the user and SSH key or agent")
	case strings.Contains(line, "tshark: not found"), strings.Contains(line, "tshark: command not found"):
		return errTsharkUnavailable
	case strings.Contains(line, "permission denied"), strings.Contains(line, "permission to capture"),
		strings.Contains(line, "operation not permitted"):
		return errors.New("remote capture permission denied; check tshark and dumpcap privileges")
	}
	return nil
}
