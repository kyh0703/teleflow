set -euo pipefail
umask 077

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

mode=outgoing
rebind=false
locked=false
auto=false
tls_disconnect=false
tls_register_retry=false
wan_change=false
wan_direction=incoming
proxy_ip_change=false
sip_udp_port=5060
sip_tls_port=5061
proxy_user=65534
strict_lock_line=0
usage="Usage: $0 [--incoming|--incoming-ip-change|--outgoing-ip-change|--proxy-ip-change|--incoming-rebind-auto|--rebind|--rebind-locked|--rebind-auto|--tls-disconnect|--tls-register-retry]"
(( $# <= 1 )) || fail "$usage"
case "${1:-}" in
  "") ;;
  --incoming) mode=incoming ;;
  --incoming-ip-change) mode=incoming; wan_change=true ;;
  --outgoing-ip-change) mode=incoming; wan_change=true; wan_direction=outgoing ;;
  --proxy-ip-change) mode=incoming; wan_change=true; wan_direction=outgoing; proxy_ip_change=true ;;
  --incoming-rebind-auto) mode=incoming; rebind=true; locked=true; auto=true ;;
  --rebind) rebind=true ;;
  --rebind-locked) rebind=true; locked=true ;;
  --rebind-auto) rebind=true; locked=true; auto=true ;;
  --tls-disconnect) mode=incoming; tls_disconnect=true ;;
  --tls-register-retry) mode=incoming; tls_disconnect=true; tls_register_retry=true ;;
  *) fail "$usage" ;;
esac
test_name=TestAsteriskEchoAcrossLinuxNAT
if [[ $proxy_ip_change == true ]]; then
  test_name=TestAsteriskProxyNATWANIPChange
  sip_udp_port=5070
  sip_tls_port=5071
elif [[ $wan_change == true ]]; then
  test_name=TestAsteriskIncomingNATWANIPChange
  if [[ $wan_direction == outgoing ]]; then test_name=TestAsteriskOutgoingNATWANIPChange; fi
elif [[ $mode == incoming ]]; then
  test_name=TestAsteriskIncomingAcrossLinuxNAT
elif [[ $rebind == true ]]; then
  test_name=TestAsteriskEchoRebindAcrossLinuxNAT
fi
for tool in docker go jq openssl; do
  command -v "$tool" >/dev/null || fail "$tool is required for the Linux SIP NAT test"
done
cd -- "$(dirname -- "$0")/../../.."
engine=$(docker info --format '{{.OSType}}/{{.Architecture}}')
case "$engine" in
  linux/amd64|linux/x86_64) arch=amd64 ;;
  linux/arm64|linux/aarch64) arch=arm64 ;;
  *) fail 'A Linux Docker engine on amd64 or arm64 is required' ;;
esac

create_resource() (
  trap '' HUP INT TERM
  local kind=$1
  shift
  docker "$kind" create --label "$run_label" "$@"
)

create_network() {
  local name=$1 reserve_wan=${2:-false} attempt prefix result
  local -a options
  for ((attempt=0; attempt<24; attempt++)); do
    case $((attempt % 3)) in
      0) prefix=10.$((RANDOM % 256)).$((RANDOM % 256)) ;;
      1) prefix=172.$((16 + RANDOM % 16)).$((RANDOM % 256)) ;;
      2) prefix=192.168.$((RANDOM % 256)) ;;
    esac
    options=(--driver bridge --internal --ipv6=false --subnet "$prefix.0/28")
    if [[ $reserve_wan == true ]]; then
      options+=(--aux-address "nat-wan-next=$prefix.6")
    fi
    if result=$(create_resource network "${options[@]}" "$name" 2>"$tmp/network-error"); then
      printf '%s %s\n' "$result" "$prefix"
      return
    fi
    result=$(<"$tmp/network-error")
    [[ $result == *'Pool overlaps'* ]] || fail "$result"
  done
  fail 'Could not allocate a nonoverlapping private Docker subnet'
}

wait_for_pbx() {
  local deadline=$((SECONDS + 20)) logs running
  while ((SECONDS < deadline)); do
    logs=$(docker logs --tail 20 "$pbx" 2>&1) || fail 'Could not read Asterisk readiness'
    if grep -Fxq NAT_PBX_READY <<< "$logs"; then
      return
    fi
    running=$(docker inspect --format '{{.State.Running}}' "$pbx") || fail 'Could not inspect Asterisk readiness'
    [[ $running == true ]] || fail 'Asterisk exited before NAT_PBX_READY'
    sleep 0.2
  done
  fail 'Asterisk did not reach NAT_PBX_READY within 20 seconds'
}

wait_for_proxy() {
  local deadline=$((SECONDS + 10)) running
  while ((SECONDS < deadline)); do
    if docker exec "$proxy" timeout --kill-after=1s 1s kamcmd -s unix:/tmp/teleflow-nat-proxy.sock \
      core.uptime >/dev/null 2>&1; then
      return
    fi
    running=$(docker inspect --format '{{.State.Running}}' "$proxy") || fail 'Could not inspect Kamailio readiness'
    [[ $running == true ]] || fail 'Kamailio exited before its NAT proxy was ready'
    sleep 0.2
  done
  fail 'Kamailio NAT proxy was not ready within 10 seconds'
}

caller_failed() {
  grep -E "^[[:space:]]*--- FAIL: $test_name(/(udp|tls))? \(" "$tmp/caller.log" >&2 || true
  grep -E '^[[:space:]]+[[:alnum:]_]+\.go:[0-9]+: (echo received [0-9]+/[0-9]+ frames \(maximum missing: [0-9]+\)|echo frame [0-9]+ does not match the played PCMU audio \(expected frame [0-9]+\))$' "$tmp/caller.log" >&2 || true
  grep -Eo '^[[:space:]]+[[:alnum:]_]+\.go:[0-9]+: (REGISTER did not advertise|REGISTER through NAT|waiting for PBX INVITE through DNAT|PBX INVITE did not target|PBX INVITE did not offer|answer inbound call|waiting for remote ACK|BYE inbound call|missing inbound call wire event|unregister and close NAT receiver)' "$tmp/caller.log" >&2 || true
  if [[ $auto == true ]]; then
    grep -Eo '^[[:space:]]+[[:alnum:]_]+\.go:[0-9]+: (automatic NAT rebind PlayAudio|CSeq [0-9]+ (did not complete re-INVITE/200/ACK|changed dialog identity)|expected exactly two consecutive re-INVITEs during automatic NAT rebind recovery|automatic NAT rebind replaced the caller RTP socket|missing automatic NAT rebind playback RTP quality sample|automatic NAT rebind playback RTP quality sample does not belong to the original dialog|automatic NAT rebind playback captured [0-9]+ non-silent G\.711 frames \([0-9]+ RTP packets\); want at least [0-9]+|independent automatic recovery probe( matched [0-9]+/[0-9]+ frames)?|unexpected INVITE during automatic NAT rebind recovery)' "$tmp/caller.log" >&2 || true
  fi
  if [[ $tls_disconnect == true ]]; then
    grep -E '^[[:space:]]+[[:alnum:]_]+\.go:[0-9]+: TLS disconnect REGISTER refresh: (SIP [1-6][0-9]{2}|connection refused|connection reset|timed out)$' "$tmp/caller.log" >&2 || true
    grep -Eo '^[[:space:]]+[[:alnum:]_]+\.go:[0-9]+: TLS disconnect (marker|active echo|active BYE|REGISTER refresh|new incoming)' "$tmp/caller.log" >&2 || true
  fi
  if [[ $wan_change == true ]]; then
    grep -Eo '^[[:space:]]+[[:alnum:]_]+\.go:[0-9]+: (WAN IP change (baseline|unchanged|stale|updated|markers|command|result|proxy|active (media(: negotiated SDP still does not advertise the new WAN address)?|re-INVITE|echo|BYE))|CSeq [0-9]+ (did not complete re-INVITE/200/ACK|changed dialog identity))' "$tmp/caller.log" >&2 || true
    grep -Eo 'WAN IP change command: .*: (context deadline exceeded|INVITE failed with response: SIP/2.0 [1-6][0-9]{2}|Invite failed with response: SIP/2.0 [1-6][0-9]{2})' "$tmp/caller.log" |
      sed -E 's/^WAN IP change command: .*: (context deadline exceeded|INVITE failed with response: SIP\/2.0 [1-6][0-9]{2}|Invite failed with response: SIP\/2.0 [1-6][0-9]{2})$/WAN IP change command: \1/' >&2 || true
    grep -Eo 'WAN IP change proxy fresh incoming: source_port=[0-9]+ source_host_ok=(true|false) destination_port=[0-9]+ destination_host_ok=(true|false) user_ok=(true|false) transport_ok=(true|false)' "$tmp/caller.log" >&2 || true
  fi
  if [[ $proxy_ip_change == true ]]; then proxy_diagnostics; fi
  fail 'TeleFlow NAT echo failed; raw caller logs are suppressed to protect SIP and media secrets'
}

start_caller() {
  : >"$tmp/caller.log"
  docker exec "$client" timeout --kill-after=2s "$((test_timeout + 5))s" /tmp/sip.test \
    -test.v "-test.timeout=${test_timeout}s" -test.run "$1" >"$tmp/caller.log" 2>&1 &
  caller_pid=$!
}

wait_for_caller_marker() {
  local pattern=$1 seconds=$2 stage=$3 marker
  local deadline=$((SECONDS + seconds))
  while ((SECONDS < deadline)); do
    if marker=$(grep -E -- "$pattern" "$tmp/caller.log"); then
      printf '%s\n' "$marker"
      return
    fi
    kill -0 "$caller_pid" 2>/dev/null || caller_failed
    sleep 0.1
  done
  if [[ $proxy_ip_change == true ]]; then proxy_diagnostics; fi
  fail "TeleFlow did not reach $stage within $seconds seconds"
}

proxy_diagnostics() {
  docker logs "$proxy" 2>&1 | awk '
    NF >= 5 && $(NF-4) == "SIP_PROXY_ROUTE" { print "Kamailio routed", $(NF-3), "CSeq", $(NF-1), "from", $NF }
    NF >= 4 && $(NF-3) == "SIP_PROXY_REPLY" { print "Kamailio received", $(NF-2), $(NF-1), "from", $NF }
  ' | tail -n 20 >&2 || true
}

wait_for_rebind() {
  local transport=$1 marker
  local ready="^SIP_NAT_REBIND_READY $transport ([1-9][0-9]{0,4}) (100[0-9]{2})$"
  marker=$(wait_for_caller_marker "^SIP_NAT_REBIND_READY $transport " 24 "$transport NAT rebind readiness") || return
  [[ $marker =~ $ready ]] && (( BASH_REMATCH[1] <= 65535 )) ||
    fail "Invalid $transport NAT rebind readiness"
  printf '%s\t%s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
}

originate_caller() {
  local transport=$1 call=${2:-NAT}
  docker exec "$pbx" timeout --kill-after=1s 8s bash "$pbx_script" --originate "$transport" \
    >"$tmp/originate.log" 2>&1 || fail "Asterisk could not originate the $transport $call call"
}

pbx_tls_socket_state() {
  docker exec "$socket_sidecar" timeout --kill-after=1s 4s bash -euo pipefail -c '
    pbx_ip=$1 wan_ip=$2 action=$3 register_port=$5 downstream_port=$6
    socket_fail() {
      printf "%s\n" "$1" >&2
      exit 1
    }
    socket_rows() {
      local local_port=$1 peer_port=$2
      shift 2
      ss -4HntO "$@" src "$pbx_ip:$local_port" and dst "$wan_ip:$peer_port" 2>/dev/null ||
        socket_fail "ss failed for the TLS socket at ports $local_port -> $peer_port"
    }
    reset_socket() {
      local local_port=$1 peer_port=$2 flow=$3 rows
      rows=$(socket_rows "$local_port" "$peer_port" -K state established)
      [[ -n $rows ]] || socket_fail "Kernel ss -K did not close the $flow TLS socket"
      rows=$(socket_rows "$local_port" "$peer_port" state all)
      [[ -z $rows ]] || socket_fail "The $flow TLS socket remained after ss -K"
    }
    rows=$(socket_rows "$downstream_port" "$register_port" -e state established)
    [[ -n $rows ]] || socket_fail "No established REGISTER TLS socket on port $downstream_port"
    [[ $rows =~ [[:space:]]sk:([[:xdigit:]]+)([[:space:]]|$) ]] ||
      socket_fail "Could not identify the REGISTER TLS socket"
    register_cookie=${BASH_REMATCH[1]}
    if [[ $action == fresh ]]; then
      [[ $register_cookie != "$4" ]] || socket_fail "The REGISTER TLS socket was not replaced"
      exit 0
    fi
    if [[ $action == cut-outgoing ]]; then
      reset_socket "$downstream_port" "$register_port" outgoing
      exit 0
    fi
    incoming_port=$4
    rows=$(socket_rows "$incoming_port" 26061 state established)
    [[ -n $rows ]] || socket_fail "No established Asterisk incoming TLS socket at the ready port"
    reset_socket "$downstream_port" "$register_port" REGISTER
    reset_socket "$incoming_port" 26061 incoming
    printf "%s\n" "$register_cookie"
  ' teleflow-nat "$pbx_ip" "$wan_ip" "$1" "$2" "${3:-25061}" "${4:-5061}" ||
    fail 'Could not verify TLS sockets in the PBX Docker network namespace'
}

disconnect_caller() {
  local marker incoming_port register_cookie
  local ready='^SIP_TLS_DROP_READY ([1-9][0-9]{0,4})$'
  marker=$(wait_for_caller_marker '^SIP_TLS_DROP_READY([[:space:]]|$)' 15 'TLS disconnect readiness')
  [[ $marker =~ $ready ]] && (( BASH_REMATCH[1] <= 65535 )) ||
    fail 'Invalid TLS disconnect readiness port'
  incoming_port=${BASH_REMATCH[1]}
  register_cookie=$(pbx_tls_socket_state cut "$incoming_port")
  if [[ $tls_register_retry == true ]]; then
    local -a router_iptables=(docker exec "$router" timeout --kill-after=1s 5s iptables -w 2)
    local -a register_fault=(-s "$client_ip" -d "$pbx_ip" -p tcp --syn --dport 5061
      -m statistic --mode nth --every 65536 --packet 0 -m comment --comment teleflow-nat-register-retry
      -j REJECT --reject-with tcp-reset)
    "${router_iptables[@]}" -I FORWARD 1 "${register_fault[@]}" ||
      fail 'Could not install the REGISTER TLS SYN fault in the NAT router'
    local -a old_register_flow=(-f ipv4 -p tcp --orig-src "$client_ip" --orig-dst "$pbx_ip"
      --dport 5061 --reply-dst "$wan_ip")
    local old_register_mapping
    old_register_mapping=$(docker exec "$router" timeout --kill-after=1s 3s conntrack -L "${old_register_flow[@]}") ||
      fail 'Could not inspect the reset REGISTER TLS NAT mapping'
    if [[ -n $old_register_mapping ]]; then
      docker exec "$router" timeout --kill-after=1s 3s conntrack -D "${old_register_flow[@]}" >/dev/null ||
        fail 'Could not free the old REGISTER TLS NAT mapping after socket reset'
    fi
  fi
  printf 'SIP_NAT_TLS_CUT {"register":{"local":"%s:5061","peer":"%s:25061","before":1,"after":0},"incoming":{"local":"%s:%s","peer":"%s:26061","before":1,"after":0}}\n' \
    "$pbx_ip" "$wan_ip" "$pbx_ip" "$incoming_port" "$wan_ip"
  docker exec --user 65534:65534 "$client" timeout --kill-after=1s 2s touch /tmp/teleflow-sip-tls-disconnected ||
    fail 'Could not notify the caller of the TLS signaling socket resets'
  wait_for_caller_marker '^SIP_TLS_READY_NEW_CALL$' 20 'TLS new incoming call readiness' >/dev/null
  if [[ $tls_register_retry == true ]]; then
    local rejected_syns
    rejected_syns=$("${router_iptables[@]}" -n -v -x -L FORWARD |
      awk '$3 == "REJECT" && /\/\* teleflow-nat-register-retry \*\// { print $1 }') ||
      fail 'Could not read the NAT router REGISTER TLS fault counter'
    [[ $rejected_syns == 1 ]] || fail "Expected one rejected REGISTER TLS SYN; observed ${rejected_syns:-no counter}"
    "${router_iptables[@]}" -D FORWARD "${register_fault[@]}" ||
      fail 'Could not remove the REGISTER TLS SYN fault from the NAT router'
    printf 'SIP_NAT_REGISTER_FAULT {"rejectedSyns":%s}\n' "$rejected_syns"
  fi
  pbx_tls_socket_state fresh "$register_cookie"
  printf 'SIP_NAT_TLS_REGISTER_REESTABLISHED {"local":"%s:5061","peer":"%s:25061"}\n' "$pbx_ip" "$wan_ip"
  originate_caller tls 'new incoming NAT'
}

verify_mapping() {
  local transport=$1 kind=$2 proto=$3 listen_port=$4 destination_port=$5 first=${6:-0} last=${7:-0}
  local require_reply=${8:-true} ports source_port mapped_port replied reply_field
  ports=$(awk -v proto="$proto" -v client="$client_ip" -v pbx="$pbx_ip" -v wan="$wan_ip" \
    -v kind="$kind" -v localport="$listen_port" -v remoteport="$destination_port" -v first="$first" -v last="$last" \
    -v require_reply="$require_reply" '
    $1 != proto { next }
    {
      tuple = 0
      for (i = 1; i + 3 <= NF; i++) {
        if ($i !~ /^src=/ || $(i+1) !~ /^dst=/ || $(i+2) !~ /^sport=[0-9]+$/ || $(i+3) !~ /^dport=[0-9]+$/) continue
        src[++tuple] = substr($i, 5)
        dst[tuple] = substr($(i+1), 5)
        sport[tuple] = substr($(i+2), 7) + 0
        dport[tuple] = substr($(i+3), 7) + 0
        i += 3
      }
      if (tuple != 2) next
      if (kind == "incoming-sip") {
        if (src[1] != pbx || dst[1] != wan || dport[1] != remoteport) next
        mapped = sport[2]
        wrong_reply = src[2] != client || dst[2] != pbx || mapped != localport || dport[2] != sport[1]
      } else {
        if (src[1] != client || dst[1] != pbx || dport[1] != remoteport || (localport && sport[1] != localport)) next
        mapped = dport[2]
        wrong_reply = src[2] != pbx || dst[2] != wan || sport[2] != remoteport ||
          mapped < first || mapped > last || (kind != "rtp-before" && kind != "rtp-after" && mapped == sport[1])
      }
      replied = ! /\[UNREPLIED\]/
      if (wrong_reply || (require_reply == "true" && !replied)) {
        invalid = 1
        next
      }
      printf "%d %d %s\n", sport[1], mapped, replied ? "true" : "false"
      found = 1
    }
    END { if (!found || invalid) exit 1 }
  ' "$tmp/conntrack") || {
    if [[ $kind == incoming-sip ]]; then
      fail "Missing or mismatched $transport SIP DNAT from $wan_ip:$destination_port to $client_ip:$listen_port"
    fi
    fail "Missing or mismatched $transport $kind SNAT to $wan_ip:$first-$last"
  }
  while read -r source_port mapped_port replied; do
    if [[ $kind == incoming-sip ]]; then
      printf 'SIP_NAT_MAPPING {"transport":"%s","flow":"sip","direction":"incoming","protocol":"%s","original":"%s:%s","mapped":"%s:%s","destination":"%s:%s"}\n' \
        "$transport" "$proto" "$pbx_ip" "$source_port" "$client_ip" "$mapped_port" "$wan_ip" "$destination_port"
    else
      reply_field=
      if [[ $kind == rtp-before || $kind == rtp-after ]]; then
        reply_field=",\"replied\":$replied"
      fi
      printf 'SIP_NAT_MAPPING {"transport":"%s","flow":"%s","protocol":"%s","original":"%s:%s","mapped":"%s:%s","destination":"%s:%s"%s}\n' \
        "$transport" "$kind" "$proto" "$client_ip" "$source_port" "$wan_ip" "$mapped_port" "$pbx_ip" "$destination_port" "$reply_field"
    fi
  done <<< "$ports"
}

require_strict_rtp_lock() {
  local transport=$1 before=$2 phase=$3 locked_source
  locked_source=$(sed -n 's/^SIP_NAT_MAPPING //p' <<< "$before" | jq -er '.mapped')
  strict_lock_line=$(docker exec "$pbx" timeout --kill-after=1s 3s bash -euc '
    for log in /tmp/asterisk-nat.*/asterisk.log /tmp/asterisk-nat-incoming/asterisk.log; do
      [[ -f $log ]] && grep -Fn -- "Strict RTP learning complete - Locking on source address $1" "$log" && exit 0
    done
    exit 1
  ' teleflow-nat "$locked_source" | awk -F: -v seen="$strict_lock_line" '
    $1 > seen && !found { print $1; found = 1 }
    END { if (!found) exit 1 }
  ') || fail "Asterisk did not confirm the $transport Strict RTP lock before $phase"
  printf 'SIP_NAT_LOCK {"transport":"%s","mapped":"%s"}\n' "$transport" "$locked_source"
}

rebind_caller() {
  local transport=$1 new_wan_port=$2 ready local_rtp remote_rtp before
  ready=$(wait_for_rebind "$transport")
  IFS=$'\t' read -r local_rtp remote_rtp <<< "$ready"
  docker exec "$router" timeout --kill-after=1s 2s conntrack -L -f ipv4 -p udp \
    --orig-src "$client_ip" --orig-dst "$pbx_ip" --sport "$local_rtp" --dport "$remote_rtp" >"$tmp/conntrack" ||
    fail "Could not inspect the $transport pre-rebind RTP flow"
  before=$(verify_mapping "$transport" rtp-before udp "$local_rtp" "$remote_rtp" 31000 31099)
  printf '%s\n' "$before"
  if [[ $locked == true ]]; then
    require_strict_rtp_lock "$transport" "$before" rebinding
  fi
  docker exec "$router" timeout --kill-after=1s 3s bash -euo pipefail -c '
    wan_ip=$1 client_ip=$2 pbx_ip=$3 local_rtp=$4 remote_rtp=$5 new_wan_port=$6
    wan_addr=$(ip -4 -o addr show to "$wan_ip/32")
    read -r _ wan_if _ <<< "$wan_addr"
    [[ -n $wan_if ]]
    iptables -w 2 -t nat -I POSTROUTING 1 -o "$wan_if" -s "$client_ip" -d "$pbx_ip" \
      -p udp --sport "$local_rtp" --dport 10000:10099 -j SNAT --to-source "$wan_ip:$new_wan_port"
    conntrack -D -p udp --orig-src "$client_ip" --orig-dst "$pbx_ip" --sport "$local_rtp" --dport "$remote_rtp"
  ' teleflow-nat "$wan_ip" "$client_ip" "$pbx_ip" "$local_rtp" "$remote_rtp" "$new_wan_port" >/dev/null ||
    fail "Could not rebind the $transport RTP flow"
  printf '%s\t%s\n' "$ready" "$new_wan_port" >"$tmp/rebind-$transport"
  docker exec --user 65534:65534 "$client" timeout --kill-after=1s 2s touch "/tmp/teleflow-nat-rebind-$transport" ||
    fail "Could not notify the caller of the $transport RTP rebind"
}

switch_wan_address() {
  local next_ip=$1
  docker exec "$router" timeout --kill-after=1s 8s bash -euo pipefail -c '
    old_ip=$1 next_ip=$2 client_ip=$3 pbx_ip=$4
    wan_addr=$(ip -4 -o addr show to "$old_ip/32")
    read -r _ wan_if family cidr _ <<< "$wan_addr"
    next_addr=$(ip -4 -o addr show to "$next_ip/32")
    [[ $family == inet && $cidr == "$old_ip/28" && -z $next_addr ]]

    rules=$(iptables-save -c)
    updated=${rules//" --to-source $old_ip:"/" --to-source $next_ip:"}
    updated=${updated//" -d $old_ip/32 "/" -d $next_ip/32 "}
    updated=${updated//" --ctorigdst $old_ip "/" --ctorigdst $next_ip "}
    updated=${updated//" --ctorigdst $old_ip/32 "/" --ctorigdst $next_ip/32 "}
    [[ $updated != "$rules" && $updated != *" $old_ip "* &&
      $updated != *" $old_ip:"* && $updated != *" $old_ip/32 "* ]]

    ip -4 addr del "$cidr" dev "$wan_if"
    ip -4 addr add "$next_ip/28" brd + dev "$wan_if"
    iptables-restore -c -w 2 <<< "$updated"
    old_addr=$(ip -4 -o addr show to "$old_ip/32")
    next_addr=$(ip -4 -o addr show dev "$wan_if" to "$next_ip/32")
    read -r _ _ family cidr _ <<< "$next_addr"
    [[ -z $old_addr && $family == inet && $cidr == "$next_ip/28" ]]

    remove_flows() {
      local rows
      rows=$(conntrack -L -f ipv4 "$@")
      if [[ -n $rows ]]; then
        conntrack -D -f ipv4 "$@" >/dev/null
      fi
      rows=$(conntrack -L -f ipv4 "$@")
      [[ -z $rows ]]
    }
    remove_flows --orig-src "$client_ip" --orig-dst "$pbx_ip" --reply-dst "$old_ip"
    remove_flows --orig-src "$pbx_ip" --orig-dst "$old_ip" --reply-src "$client_ip"
  ' teleflow-nat "$wan_ip" "$next_ip" "$client_ip" "$pbx_ip" >"$tmp/wan-switch.log" 2>&1 ||
    fail "Could not move the NAT router WAN IPv4 address from $wan_ip to $next_ip"
  wan_ip=$next_ip
}

snapshot_wan_conntrack() {
  docker exec "$router" timeout --kill-after=1s 5s bash -euc '
    conntrack -L -f ipv4 --orig-src "$1" --orig-dst "$2"
    conntrack -L -f ipv4 --orig-src "$2" --orig-dst "$3"
  ' teleflow-nat "$client_ip" "$pbx_ip" "$wan_ip" >"$tmp/conntrack" 2>"$tmp/conntrack-error" ||
    fail "Could not inspect the NAT conntrack at WAN address $wan_ip"
}

require_wan_aor_contact() {
  local endpoint=$1 contact=$2 scheme=$3
  docker exec "$pbx" timeout --kill-after=1s 3s asterisk -C /tmp/asterisk-nat-incoming/asterisk.conf \
    -rx "pjsip show aor $endpoint" 2>"$tmp/aor-error" |
    awk -v aor="$endpoint/" -v expected="$endpoint/$scheme:$endpoint@$contact" '
      $1 == "Contact:" && index($2, aor) == 1 {
        split($2, uri, /[;?]/)
        count++
        if (uri[1] == expected) matched++
      }
      END { if (count != 1 || matched != 1) exit 1 }
    ' || fail "Expected exactly one Asterisk AoR $endpoint Contact at $contact"
}

signal_wan_caller() {
  local stage=$1 transport=$2
  docker exec --user 65534:65534 "$client" timeout --kill-after=1s 2s \
    touch "/tmp/teleflow-nat-wan-$stage-$transport" ||
    fail "Could not notify the $transport caller of the WAN $stage stage"
}

probe_stale_wan_contact() {
  local transport=$1 proto=$2 port=$3 packets deadline origin=Asterisk
  local -a pbx_iptables=(docker exec "$socket_sidecar" timeout --kill-after=1s 3s iptables -w 2)
  local -a rule=(-s "$pbx_ip" -d "$old_wan_ip" -p "$proto" --dport "$port")
  if [[ $proto == tcp ]]; then rule+=(--syn); fi
  if [[ $proxy_ip_change == true ]]; then
    rule+=(-m owner --uid-owner "$proxy_user")
    origin=Kamailio
  fi
  rule+=(-m comment --comment teleflow-nat-stale-contact)
  "${pbx_iptables[@]}" -I OUTPUT "${rule[@]}" 2>"$tmp/stale-counter.log" ||
    fail "Could not observe the stale $transport attempt in the Asterisk network namespace"
  originate_caller "$transport" stale-WAN
  signal_wan_caller stale-probed "$transport"
  deadline=$((SECONDS + 3))
  while ((SECONDS < deadline)); do
    packets=$("${pbx_iptables[@]}" -n -v -x -L OUTPUT 2>"$tmp/stale-counter.log" |
      awk '/\/\* teleflow-nat-stale-contact \*\// { print $1 }') ||
      fail "Could not read the stale $transport packet counter"
    if [[ $packets =~ ^[1-9][0-9]*$ ]]; then break; fi
    sleep 0.1
  done
  [[ $packets =~ ^[1-9][0-9]*$ ]] ||
    fail "$origin did not send $transport traffic to the stale WAN Contact"
  "${pbx_iptables[@]}" -D OUTPUT "${rule[@]}" 2>"$tmp/stale-counter.log" ||
    fail "Could not remove the stale $transport packet counter"
  printf 'SIP_NAT_WAN_STALE_PROBE {"transport":"%s","destination":"%s:%s","packets":%s}\n' \
    "$transport" "$old_wan_ip" "$port" "$packets"
}

verify_proxy_dialog() {
  local transport=$1 marker call_id cseq bye
  local expected="^SIP_NAT_PROXY_DIALOG $transport ([^[:space:]]+) ([1-9][0-9]{0,9})$"
  marker=$(grep -E '^SIP_NAT_PROXY_DIALOG([[:space:]]|$)' "$tmp/caller.log") ||
    fail "Missing $transport active-dialog proxy witness"
  [[ $marker =~ $expected ]] || fail "Invalid or duplicate $transport active-dialog proxy witness"
  call_id=${BASH_REMATCH[1]} cseq=${BASH_REMATCH[2]}
  bye=$(docker logs "$proxy" 2>&1 | awk -v call="$call_id" -v cseq="$cseq" -v source="$wan_ip" '
    NF >= 5 && $(NF-4) == "SIP_PROXY_ROUTE" && $(NF-2) == call && $NF == source && $(NF-1) ~ /^[1-9][0-9]*$/ {
      method = $(NF-3)
      seq = $(NF-1) + 0
      if (method == "INVITE" && seq == cseq) invite = 1
      if (method == "ACK" && invite && seq == cseq) ack = 1
      if (method == "BYE" && ack && seq > cseq && !bye) bye = seq
    }
    END { if (bye) printf "%.0f\n", bye; else exit 1 }
  ') || fail "Kamailio did not loose-route $transport re-INVITE, ACK, and a later BYE for the same dialog from the new WAN IP"
  printf 'SIP_NAT_PROXY_RESULT {"transport":"%s","wanIp":"%s","reinviteCseq":%s,"ackCseq":%s,"byeCseq":%s}\n' \
    "$transport" "$wan_ip" "$cseq" "$cseq" "$bye"
}

run_wan_caller() {
  local transport=$1 proto=udp endpoint=1000 scheme=sip listener=15060 public_port=26060
  local reg_local=15060 reg_pbx=$sip_udp_port reg_first=25060 reg_last=25060
  local marker registration before local_rtp pbx_rtp incoming_source tls_register_port result ports
  local active_local_rtp active_pbx_rtp
  if [[ $transport == tls ]]; then
    proto=tcp endpoint=9900 scheme=sips listener=15061 public_port=26061
    reg_local=0 reg_pbx=$sip_tls_port reg_first=25061 reg_last=${tls_snat##*-}
  fi
  local -a register_mapping=("$transport" register "$proto" "$reg_local" "$reg_pbx" "$reg_first" "$reg_last")
  local -a incoming_mapping=("$transport" incoming-sip "$proto" "$listener" "$public_port")
  local ready="^SIP_NAT_WAN_READY $transport ([1-9][0-9]{0,4}) (100[0-9]{2}) ([0-9]{1,5})$"

  start_caller "^$test_name$/^$transport$"
  if [[ $wan_direction == incoming ]]; then
    wait_for_caller_marker "^SIP_NAT_AWAITING $transport$" 15 "$transport baseline incoming readiness" >/dev/null
    originate_caller "$transport" baseline-WAN
  fi
  marker=$(wait_for_caller_marker "^SIP_NAT_WAN_READY $transport " 15 "$transport WAN change readiness")
  [[ $marker =~ $ready ]] && (( BASH_REMATCH[1] <= 65535 && BASH_REMATCH[3] <= 65535 )) ||
    fail "Invalid $transport WAN change readiness"
  local_rtp=${BASH_REMATCH[1]} pbx_rtp=${BASH_REMATCH[2]} incoming_source=${BASH_REMATCH[3]}
  if [[ $wan_direction == incoming ]]; then
    (( incoming_source > 0 )) || fail "Missing $transport baseline inbound SIP source port"
  fi
  snapshot_wan_conntrack
  registration=$(verify_mapping "${register_mapping[@]}")
  printf '%s\n' "$registration"
  if [[ $wan_direction == incoming ]]; then verify_mapping "${incoming_mapping[@]}"; fi
  before=$(verify_mapping "$transport" rtp-before udp "$local_rtp" "$pbx_rtp" 31000 31099)
  printf '%s\n' "$before"
  require_strict_rtp_lock "$transport" "$before" 'the WAN IP change'
  if [[ $transport == tls ]]; then
    ports=$(sed -n 's/^SIP_NAT_MAPPING //p' <<< "$registration" |
      jq -esr 'if length > 0 then map(.mapped | split(":")[1]) | unique[] else empty end') ||
      fail 'Could not identify the baseline TLS peer ports'
    if [[ $wan_direction == incoming ]]; then
      [[ $ports != *$'\n'* ]] || fail 'Expected one baseline REGISTER TLS connection'
      pbx_tls_socket_state cut "$incoming_source" "$ports" >/dev/null
    else
      while read -r tls_register_port; do
        pbx_tls_socket_state cut-outgoing 0 "$tls_register_port" "$reg_pbx" >/dev/null
      done <<< "$ports"
    fi
  fi
  switch_wan_address "$new_wan_ip"
  printf 'SIP_NAT_WAN_MOVE {"transport":"%s","oldWanIp":"%s","newWanIp":"%s","prefixLength":28}\n' \
    "$transport" "$old_wan_ip" "$wan_ip"
  signal_wan_caller changed "$transport"

  wait_for_caller_marker "^SIP_NAT_WAN_STALE $transport$" 12 "$transport stale WAN registration" >/dev/null
  snapshot_wan_conntrack
  verify_mapping "${register_mapping[@]}"
  require_wan_aor_contact "$endpoint" "$old_wan_ip:$public_port" "$scheme"
  probe_stale_wan_contact "$transport" "$proto" "$public_port"
  wait_for_caller_marker "^SIP_NAT_WAN_UPDATED $transport$" 15 "$transport updated WAN registration and active call recovery" >/dev/null
  require_wan_aor_contact "$endpoint" "$wan_ip:$public_port" "$scheme"
  if [[ $transport == udp && ( $proxy_ip_change == true || $wan_direction == incoming ) ]]; then
    local collision_port
    snapshot_wan_conntrack
    if [[ $proxy_ip_change == true ]]; then
      verify_mapping "${register_mapping[@]}"
      collision_port=$reg_pbx
    else
      verify_mapping "$transport" active-sip udp "$listener" "$incoming_source" "$public_port" "$public_port"
      collision_port=$incoming_source
    fi
    docker exec "$router" timeout --kill-after=1s 3s conntrack -D -f ipv4 -p udp \
      --orig-src "$client_ip" --orig-dst "$pbx_ip" --sport "$listener" --dport "$collision_port" --reply-dst "$wan_ip" \
      >"$tmp/wan-dialog-conntrack.log" 2>&1 ||
      fail 'Could not clear the verified UDP signaling mapping before testing fresh incoming DNAT'
  fi
  originate_caller "$transport" updated-WAN
  wait "$caller_pid" || caller_failed

  result=$(sed -n 's/^SIP_NAT_WAN_RESULT //p' "$tmp/caller.log" |
    jq -ces --arg transport "$transport" --arg old "$old_wan_ip" --arg new "$wan_ip" --arg port "$public_port" \
      --arg direction "$wan_direction" --argjson active_local_rtp "$local_rtp" '
      def integer_between($min; $max): type == "number" and floor == . and . >= $min and . <= $max;
      if length == 1 and (.[0] |
        .transport == $transport and .activeDirection == $direction and .oldWanIp == $old and .newWanIp == $new and
        .oldContact == ($old + ":" + $port) and .newContact == ($new + ":" + $port) and
        all(.beforeEchoFrames, .activeEchoFrames, .newEchoFrames; integer_between(38; 40)) and
        .unchangedEchoFrames == 0 and
        .staleRegistered == true and .staleIncoming == false and .activeReleased == true and .newIncomingReleased == true and
        .activeLocalRtpPort == $active_local_rtp and (.activeRemoteRtpPort | integer_between(10000; 10099)) and
        (.newLocalRtpPort | integer_between(1; 65535)) and (.newRemoteRtpPort | integer_between(10000; 10099)))
      then .[0] | {transport,activeDirection,oldWanIp,newWanIp,oldContact,newContact,beforeEchoFrames,unchangedEchoFrames,
        staleRegistered,staleIncoming,activeEchoFrames,activeReleased,activeLocalRtpPort,activeRemoteRtpPort,
        newEchoFrames,newIncomingReleased,newLocalRtpPort,newRemoteRtpPort}
      else empty end
    ' 2>/dev/null) || fail "Expected one $transport WAN change result with stale A and working active and new calls on B"
  ports=$(jq -er '[.activeLocalRtpPort, .activeRemoteRtpPort, .newLocalRtpPort, .newRemoteRtpPort] | @tsv' <<< "$result")
  IFS=$'\t' read -r active_local_rtp active_pbx_rtp local_rtp pbx_rtp <<< "$ports"
  snapshot_wan_conntrack
  if [[ $proxy_ip_change != true || $transport != udp ]]; then verify_mapping "${register_mapping[@]}"; fi
  verify_mapping "${incoming_mapping[@]}"
  verify_mapping "$transport" rtp-active udp "$active_local_rtp" "$active_pbx_rtp" 31000 31099
  verify_mapping "$transport" rtp udp "$local_rtp" "$pbx_rtp" 31000 31099
  if [[ $proxy_ip_change == true ]]; then verify_proxy_dialog "$transport"; fi
  printf 'SIP_NAT_WAN_RESULT %s\n' "$result"
}

tmp=$(mktemp -d "${TMPDIR:-/tmp}/teleflow-sip-nat.XXXXXXXX")
name=${tmp##*/}
run_label=teleflow.sip-nat.run=$name
cleanup() {
  local status=$? failed=0 ids id
  trap - EXIT
  trap '' HUP INT TERM
  ids=$(docker ps -aq --filter "label=$run_label") || failed=1
  for id in $ids; do
    docker rm -f "$id" >/dev/null || failed=1
  done
  ids=$(docker network ls -q --filter "label=$run_label") || failed=1
  for id in $ids; do
    docker network rm "$id" >/dev/null || failed=1
  done
  rm -rf -- "$tmp" || failed=1
  exit "$((status == 0 ? failed : status))"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$tmp/pbx/echo-tls" "$tmp/client/echo-tls"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 \
  -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -keyout "$tmp/pbx/echo-tls/key.pem" -out "$tmp/pbx/echo-tls/cert.pem" 2>"$tmp/openssl.log" ||
  fail 'Could not generate the temporary localhost TLS certificate'
chmod 0400 "$tmp/pbx/echo-tls/cert.pem" "$tmp/pbx/echo-tls/key.pem"
client_trust=("$tmp/pbx/echo-tls/cert.pem")

platform=linux/$arch
CGO_ENABLED=0 GOOS=linux GOARCH=$arch go test -tags server -c -o "$tmp/sip.test" ./internal/adapters/sip/diago
chmod 0755 "$tmp/sip.test"
tools_image=$(docker build -q --platform "$platform" - < tools/local-sip-server/nat-tools.Dockerfile)
pbx_image=$(docker build -q --platform "$platform" tools/local-sip-server)
if [[ $proxy_ip_change == true ]]; then
  proxy_image=$(docker build -q --platform "$platform" -f tools/local-sip-server/nat-proxy.Dockerfile tools/local-sip-server)
fi

allocation=$(create_network "$name-lan")
read -r lan lan_prefix <<< "$allocation"
allocation=$(create_network "$name-wan" "$wan_change")
read -r wan wan_prefix <<< "$allocation"
router_lan_ip=$lan_prefix.2
client_ip=$lan_prefix.3
wan_ip=$wan_prefix.2
pbx_ip=$wan_prefix.3
tls_snat=25061
if [[ $wan_change == true ]]; then
  old_wan_ip=$wan_ip
  new_wan_ip=$wan_prefix.6
  tls_snat=25061-25062
fi
if [[ $mode == incoming ]]; then
  mkdir "$tmp/client/nat-caller-tls"
  caller_san="IP:$wan_ip"
  if [[ $wan_change == true ]]; then caller_san+=",IP:$new_wan_ip"; fi
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 \
    -subj "/CN=$wan_ip" -addext "subjectAltName=$caller_san" \
    -keyout "$tmp/client/nat-caller-tls/key.pem" -out "$tmp/client/nat-caller-tls/cert.pem" 2>"$tmp/openssl.log" ||
    fail 'Could not generate the temporary WAN TLS certificate'
  chmod 0400 "$tmp/client/nat-caller-tls/cert.pem" "$tmp/client/nat-caller-tls/key.pem"
  pbx_trust=("$tmp/client/nat-caller-tls/cert.pem")
  if [[ $proxy_ip_change == true ]]; then
    proxy_tls="$tmp/proxy/nat-proxy-tls"
    mkdir -p "$proxy_tls"
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 \
      -subj /CN=localhost -addext "subjectAltName=DNS:localhost,IP:$pbx_ip" \
      -keyout "$proxy_tls/key.pem" -out "$proxy_tls/cert.pem" 2>"$tmp/openssl.log" ||
      fail 'Could not generate the temporary Kamailio TLS certificate'
    cat "${client_trust[@]}" "${pbx_trust[@]}" >"$proxy_tls/peers.pem"
    chmod 0400 "$proxy_tls/"{cert,key,peers}.pem
    pbx_trust+=("$proxy_tls/cert.pem")
    client_trust+=("$proxy_tls/cert.pem")
  fi
  cat "${pbx_trust[@]}" >"$tmp/pbx/echo-tls/caller-ca.pem"
  chmod 0400 "$tmp/pbx/echo-tls/caller-ca.pem"
fi
cat "${client_trust[@]}" >"$tmp/client/echo-tls/cert.pem"
chmod 0400 "$tmp/client/echo-tls/cert.pem"
sandbox=(--platform "$platform" --cap-drop ALL --security-opt no-new-privileges)
router=$(create_resource container "${sandbox[@]}" --name "$name-router" --user 0:0 --cap-add NET_ADMIN \
  --network "$lan" --ip "$router_lan_ip" --sysctl net.ipv4.ip_forward=1 "$tools_image" sleep 120)
docker network connect --ip "$wan_ip" "$wan" "$router"
docker start "$router" >/dev/null
docker exec "$router" timeout --kill-after=1s 10s bash -euo pipefail -c '
  lan_ip=$1 wan_ip=$2 client_ip=$3 pbx_ip=$4 mode=$5 tls_snat=$6 wan_change=$7
  sip_udp_port=$8 sip_tls_port=$9
  lan_addr=$(ip -4 -o addr show to "$lan_ip/32")
  wan_addr=$(ip -4 -o addr show to "$wan_ip/32")
  read -r _ lan_if _ <<< "$lan_addr"
  read -r _ wan_if _ <<< "$wan_addr"
  if [[ -z $lan_if || -z $wan_if || $lan_if == "$wan_if" ]]; then
    printf "%s\n" "Router needs distinct LAN and WAN interfaces" >&2
    exit 1
  fi
  iptables -w 2 -P FORWARD DROP
  iptables -w 2 -A FORWARD -i "$wan_if" -o "$lan_if" -s "$pbx_ip" -d "$client_ip" \
    -m conntrack --ctstate ESTABLISHED --ctdir REPLY -j ACCEPT
  forward() {
    local proto=$1 destination=$2 mapped=$3
    shift 3
    iptables -w 2 -A FORWARD -i "$lan_if" -o "$wan_if" -s "$client_ip" -d "$pbx_ip" \
      -p "$proto" --dport "$destination" "$@" -m conntrack --ctstate NEW,ESTABLISHED --ctdir ORIGINAL -j ACCEPT
    iptables -w 2 -t nat -A POSTROUTING -o "$wan_if" -s "$client_ip" -d "$pbx_ip" \
      -p "$proto" --dport "$destination" "$@" -j SNAT --to-source "$wan_ip:$mapped"
  }
  if [[ $sip_udp_port != 5060 ]]; then
    iptables -w 2 -A FORWARD -i "$lan_if" -o "$wan_if" -s "$client_ip" -d "$pbx_ip" \
      -p udp -m multiport --dports 5060,5062 -j DROP
    iptables -w 2 -A FORWARD -i "$lan_if" -o "$wan_if" -s "$client_ip" -d "$pbx_ip" \
      -p tcp --dport 5061 -j DROP
  fi
  forward udp "$sip_udp_port" 25060 --sport 15060
  if [[ $wan_change == true && $sip_udp_port == 5060 ]]; then
    forward udp 5062 26060 --sport 15060
  fi
  forward tcp "$sip_tls_port" "$tls_snat"
  forward udp 10000:10099 31000-31099
  if [[ $mode == incoming ]]; then
    incoming_sip() {
      local proto=$1 advertised=$2 listener=$3
      iptables -w 2 -t nat -A PREROUTING -i "$wan_if" -s "$pbx_ip" -d "$wan_ip" \
        -p "$proto" --dport "$advertised" -j DNAT --to-destination "$client_ip:$listener"
      iptables -w 2 -A FORWARD -i "$wan_if" -o "$lan_if" -s "$pbx_ip" -d "$client_ip" \
        -p "$proto" --dport "$listener" -m conntrack --ctstate NEW,ESTABLISHED \
        --ctdir ORIGINAL --ctorigdst "$wan_ip" --ctorigdstport "$advertised" -j ACCEPT
      iptables -w 2 -A FORWARD -i "$lan_if" -o "$wan_if" -s "$client_ip" -d "$pbx_ip" \
        -p "$proto" --sport "$listener" -m conntrack --ctstate ESTABLISHED \
        --ctdir REPLY --ctorigdst "$wan_ip" --ctorigdstport "$advertised" -j ACCEPT
    }
    incoming_sip udp 26060 15060
    incoming_sip tcp 26061 15061
  fi
' teleflow-nat "$router_lan_ip" "$wan_ip" "$client_ip" "$pbx_ip" "$mode" "$tls_snat" "$wan_change" "$sip_udp_port" "$sip_tls_port"

pbx_script=/opt/teleflow-local-sip-server/scripts/start-nat-pbx.sh
pbx_env=(--env "TELEFLOW_NAT_PBX_IP=$pbx_ip")
if [[ $mode == incoming ]]; then
  pbx_env+=(--env TELEFLOW_NAT_MODE=incoming --env "TELEFLOW_NAT_WAN_IP=$wan_ip")
fi
if [[ $proxy_ip_change == true ]]; then
  pbx_env+=(--env TELEFLOW_NAT_PROXY=1)
fi
client_env=(--env TELEFLOW_TEST_NAT_REBIND_LOCK=0)
test_timeout=30
transports=(udp tls)
if [[ $locked == true ]]; then
  pbx_env+=(--env TELEFLOW_NAT_LOG_RTP_LOCK=1)
  client_env=(--env TELEFLOW_TEST_NAT_REBIND_LOCK=1)
  test_timeout=50
fi
if [[ $auto == true ]]; then
  client_env+=(--env TELEFLOW_TEST_NAT_REBIND_AUTO=1)
fi
if [[ $tls_disconnect == true ]]; then
  pbx_env+=(--env TELEFLOW_NAT_TLS_DISCONNECT=1)
  client_env+=(--env TELEFLOW_TEST_NAT_TLS_DISCONNECT=1)
  test_timeout=25
  transports=(tls)
fi
if [[ $wan_change == true ]]; then
  pbx_env+=(--env TELEFLOW_NAT_LOG_RTP_LOCK=1)
  client_env+=(--env "TELEFLOW_NAT_NEW_WAN_IP=$new_wan_ip")
fi
pbx=$(create_resource container "${sandbox[@]}" --name "$name-pbx" --network "$wan" --ip "$pbx_ip" \
  --user asterisk --log-driver local "${pbx_env[@]}" --entrypoint bash "$pbx_image" "$pbx_script")
client=$(create_resource container "${sandbox[@]}" --name "$name-client" --network "$lan" --ip "$client_ip" \
  --user 65534:65534 --workdir /tmp --env TELEFLOW_TEST_LINUX_NAT=1 \
  --env "TELEFLOW_NAT_CLIENT_IP=$client_ip" --env "TELEFLOW_NAT_PBX_IP=$pbx_ip" \
  --env "TELEFLOW_NAT_WAN_IP=$wan_ip" "${client_env[@]}" "$tools_image" sleep 120)
docker cp -a "$tmp/pbx/echo-tls" "$pbx:/tmp/"
docker cp -a "$tmp/client/echo-tls" "$client:/tmp/"
if [[ $mode == incoming ]]; then
  docker cp -a "$tmp/client/nat-caller-tls" "$client:/tmp/"
fi
docker cp "$tmp/sip.test" "$client:/tmp/sip.test"
docker start "$pbx" "$client" >/dev/null
if [[ $proxy_ip_change == true ]]; then
  proxy=$(create_resource container "${sandbox[@]}" --name "$name-kamailio" --network "container:$pbx" \
    --user "$proxy_user:$proxy_user" --log-driver local "$proxy_image" \
    -l "udp:$pbx_ip:$sip_udp_port" -l "tls:$pbx_ip:$sip_tls_port")
  docker cp -a "$proxy_tls" "$proxy:/tmp/"
  docker start "$proxy" >/dev/null
fi

route=$(create_resource container "${sandbox[@]}" --name "$name-route" --network "container:$client" \
  --user 0:0 --cap-add NET_ADMIN --entrypoint timeout "$tools_image" \
  --kill-after=1s 5s ip -4 route replace "$pbx_ip/32" via "$router_lan_ip")
docker start --attach "$route"
docker rm "$route" >/dev/null
wait_for_pbx
if [[ $proxy_ip_change == true ]]; then wait_for_proxy; fi
if [[ $tls_disconnect == true || $wan_change == true ]]; then
  sidecar_lifetime=$(( (${#transports[@]} * test_timeout) + 5 ))
  socket_sidecar=$(create_resource container "${sandbox[@]}" --name "$name-tls-sockets" \
    --network "container:$pbx" --user 0:0 --cap-add NET_ADMIN "$tools_image" sleep "$sidecar_lifetime") ||
    fail 'Could not create the Asterisk TLS socket sidecar'
  docker start "$socket_sidecar" >/dev/null || fail 'Could not start the Asterisk TLS socket sidecar'
fi

if [[ $wan_change == true ]]; then
  for transport in "${transports[@]}"; do
    run_wan_caller "$transport"
    if [[ $transport == udp ]]; then switch_wan_address "$old_wan_ip"; fi
  done
  exit 0
fi

start_caller "^$test_name$"
for transport in "${transports[@]}"; do
  if [[ $mode == incoming ]]; then
    wait_for_caller_marker "^SIP_NAT_AWAITING $transport$" 15 "$transport NAT readiness" >/dev/null
    originate_caller "$transport"
  fi
  if [[ $rebind == true ]]; then
    if [[ $transport == udp ]]; then new_wan_port=32000; else new_wan_port=32001; fi
    rebind_caller "$transport" "$new_wan_port"
  elif [[ $tls_disconnect == true ]]; then
    disconnect_caller
  fi
done
wait "$caller_pid" || caller_failed

docker exec "$router" timeout --kill-after=1s 5s conntrack -L -f ipv4 \
  --orig-src "$client_ip" --orig-dst "$pbx_ip" >"$tmp/conntrack"
sip_flow=sip
if [[ $mode == incoming ]]; then
  docker exec "$router" timeout --kill-after=1s 5s conntrack -L -f ipv4 \
    --orig-src "$pbx_ip" --orig-dst "$wan_ip" >>"$tmp/conntrack"
  sip_flow=register
fi
results=$(sed -n 's/^SIP_NAT_RESULT //p' "$tmp/caller.log" | jq -esr --arg mode "$mode" --arg wan "$wan_ip" \
  --argjson rebind "$rebind" --argjson auto "$auto" --argjson tls_disconnect "$tls_disconnect" '
  def integer_between($min; $max): type == "number" and floor == . and . >= $min and . <= $max;
  def rebind_observation:
    .localRtpPort as $local |
    .rebind |
    .afterLocalRtpPort == $local and (.afterRemoteRtpPort | integer_between(10000; 10099)) and
    all(.autoEchoFrames, .finalEchoFrames; type == "number" and floor == . and . >= 0) and
    all(.automaticRecovered, .renegotiated, .recovered; type == "boolean");
  def tls_disconnect_observation:
    .srtp == true and (.echoFrames | integer_between(38; 40)) and
    (.tlsDisconnect | type == "object" and
      keys == ["activeDialogReleased", "activeEchoFrames", "newIncomingEchoFrames", "newIncomingReleased", "registerRefreshed"] and
      all(.activeEchoFrames, .newIncomingEchoFrames; integer_between(38; 40)) and
      all(.activeDialogReleased, .newIncomingReleased, .registerRefreshed; . == true));
  if (map(.transport) | sort) == (if $tls_disconnect then ["tls"] else ["tls", "udp"] end) and
    all(.[]; (.localRtpPort | integer_between(1; 65535)) and (.remoteRtpPort | integer_between(10000; 10099))) and
    ($mode != "incoming" or all(.[]; .advertisedSip == ($wan + (if .transport == "udp" then ":26060" else ":26061" end)))) and
    (if $tls_disconnect then all(.[]; tls_disconnect_observation) else true end) and
    (if $rebind then all(.[]; rebind_observation) else true end) and
    (if $auto then all(.[].rebind; .automaticRecovered and .renegotiated and .recovered and .autoEchoFrames > 0 and .finalEchoFrames == 40) else true end)
  then .[] | ([.transport, .localRtpPort, .remoteRtpPort] +
    (if $rebind then [.rebind.afterLocalRtpPort, .rebind.afterRemoteRtpPort, .rebind.recovered] else [] end)) | @tsv
  else empty end
' 2>/dev/null) || {
  if [[ $tls_disconnect == true ]]; then
    fail 'Expected one TLS NAT result with SRTP echo, active BYE/200, registration refresh, and a new incoming call'
  fi
  if [[ $rebind == true ]]; then
    fail 'Expected UDP and TLS NAT rebind results with valid RTP ports and recovery observations'
  fi
  if [[ $mode == incoming ]]; then
    fail 'Expected UDP and TLS NAT results with advertised WAN SIP Contacts and valid local and PBX RTP ports'
  fi
  fail 'Expected UDP and TLS NAT results with valid local and PBX RTP ports'
}

while IFS=$'\t' read -r transport local_rtp remote_rtp after_local_rtp after_remote_rtp recovered; do
  case "$transport" in
    udp)
      verify_mapping udp "$sip_flow" udp 15060 5060 25060 25060
      if [[ $mode == incoming ]]; then verify_mapping udp incoming-sip udp 15060 26060; fi
      ;;
    tls)
      verify_mapping tls "$sip_flow" tcp 0 5061 25061 25061
      if [[ $mode == incoming ]]; then verify_mapping tls incoming-sip tcp 15061 26061; fi
      ;;
  esac
  if [[ $rebind == true ]]; then
    IFS=$'\t' read -r ready_local ready_remote new_wan_port <"$tmp/rebind-$transport"
    [[ $local_rtp == "$ready_local" && $remote_rtp == "$ready_remote" ]] ||
      fail "The $transport result does not match the RTP tuple that was rebound"
    verify_mapping "$transport" rtp-after udp "$after_local_rtp" "$after_remote_rtp" "$new_wan_port" "$new_wan_port" "$recovered"
  else
    verify_mapping "$transport" rtp udp "$local_rtp" "$remote_rtp" 31000 31099
  fi
done <<< "$results"
sed -n 's/^SIP_NAT_RESULT //p' "$tmp/caller.log" | jq -cr --arg mode "$mode" \
  --argjson rebind "$rebind" --argjson tls_disconnect "$tls_disconnect" '
  "SIP_NAT_RESULT " + (({transport,clientIp,pbxIp,advertisedRtpIp,registerMapped,localRtpPort,remoteRtpPort,echoFrames,warmupEchoFrames,srtp} +
    (if $mode == "incoming" then {advertisedSip} else {} end) +
    (if $tls_disconnect then {tlsDisconnect} else {} end) +
    (if $rebind then {rebind: (.rebind | {autoEchoFrames,automaticRecovered,renegotiated,finalEchoFrames,recovered,afterLocalRtpPort,afterRemoteRtpPort})}
     else {} end)) | tostring)
'
