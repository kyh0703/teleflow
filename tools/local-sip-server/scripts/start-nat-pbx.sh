#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

(( EUID != 0 )) || fail 'The NAT PBX must run as a non-root user'

mode=${TELEFLOW_NAT_MODE:-}
incoming_runtime=/tmp/asterisk-nat-incoming
if (( $# > 0 )); then
  [[ $mode == incoming && $# == 2 && $1 == --originate ]] ||
    fail 'Expected --originate udp|tls in incoming NAT PBX mode'
  case "$2" in
    udp) endpoint=1000 ;;
    tls) endpoint=9900 ;;
    *) fail 'Originate transport must be udp or tls' ;;
  esac
  [[ ! -L $incoming_runtime && -O $incoming_runtime && -S $incoming_runtime/asterisk.ctl ]] ||
    fail 'The incoming NAT PBX control socket is not available to this user'
  timeout --kill-after=1s 5s asterisk -C "$incoming_runtime/asterisk.conf" \
    -rx "channel originate PJSIP/$endpoint application Echo" >/dev/null 2>&1 ||
    fail 'The incoming NAT PBX originate command failed'
  exit 0
fi

pbx_ip=${TELEFLOW_NAT_PBX_IP:-}
octet='(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9][0-9]?|0)'
if [[ ! $pbx_ip =~ ^$octet(\.$octet){3}$ || $pbx_ip == 0.* || $pbx_ip == 127.* ]] || (( ${pbx_ip%%.*} >= 224 )); then
  fail 'TELEFLOW_NAT_PBX_IP must be a non-loopback unicast IPv4 address'
fi
tls=/tmp/echo-tls
[[ -r $tls/cert.pem && -r $tls/key.pem ]] || fail 'The NAT PBX TLS certificate and key must be readable'

rewrite_contact=yes
tls_peer_config=
tls_aor_config=
udp_originate_transport=
udp_proxy=
tls_proxy_config=
if [[ $mode == incoming ]]; then
  [[ -r $tls/caller-ca.pem ]] || fail 'The incoming NAT PBX caller CA must be readable'
  rewrite_contact=no
  printf -v tls_peer_config '\nca_list_file=%s\nverify_server=yes' "$tls/caller-ca.pem"
  if [[ ${TELEFLOW_NAT_PROXY:-0} == 1 ]]; then
    udp_proxy="sip:$pbx_ip:5070"
    printf -v tls_proxy_config '\noutbound_proxy=sips:%s:5071\\;transport=tls\\;lr' "$pbx_ip"
    tls_peer_config+=$'\nverify_client=yes\nrequire_client_cert=yes'
  fi
  if [[ ${TELEFLOW_NAT_TLS_DISCONNECT:-0} == 1 ]]; then
    tls_aor_config=$'\nminimum_expiration=1'
  fi
  udp_originate_transport=transport-nat-invite-udp
  mkdir -- "$incoming_runtime" || fail 'Could not create the private incoming NAT PBX runtime'
  runtime=$incoming_runtime
else
  runtime=$(mktemp -d /tmp/asterisk-nat.XXXXXX)
fi
pid=
cleanup() {
  if [[ -n $pid ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf -- "$runtime"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir "$runtime/etc"
ln -s -- /etc/asterisk/* "$runtime/etc/"
pjsip="$runtime/etc/pjsip.conf"
rm -- "$pjsip"
cat > "$pjsip" <<EOF
[global]
type=global
endpoint_identifier_order=username

[transport-udp]
type=transport
protocol=udp
bind=$pbx_ip:5060

[transport-nat-tls]
type=transport
protocol=tls
bind=$pbx_ip:5061
method=tlsv1_2
cert_file=$tls/cert.pem
priv_key_file=$tls/key.pem$tls_peer_config

[9900]
type=endpoint
transport=transport-nat-tls
context=local-teleflow
aors=9900
disallow=all
allow=ulaw
direct_media=no
rtp_symmetric=yes
force_rport=yes
rewrite_contact=$rewrite_contact
media_address=$pbx_ip
bind_rtp_to_media_address=yes
media_encryption=sdes
media_encryption_optimistic=no$tls_proxy_config

[9900]
type=aor
max_contacts=1
remove_existing=yes$tls_aor_config

EOF
if [[ -n $udp_originate_transport ]]; then
  cat >> "$pjsip" <<EOF
[$udp_originate_transport]
type=transport
protocol=udp
bind=$pbx_ip:5062

EOF
fi
awk -v ip="$pbx_ip" -v originate="$udp_originate_transport" -v proxy="$udp_proxy" '
  /^\[/ { selected = $0 == "[1000]" }
  selected {
    if (originate != "") {
      if (/^transport=/) {
        $0 = "transport=" originate
      } else if (/^rewrite_contact=/) {
        $0 = "rewrite_contact=no"
      }
    }
    print
    if ($0 == "type=endpoint") {
      print "media_address=" ip
      print "bind_rtp_to_media_address=yes"
      if (proxy != "") print "outbound_proxy=" proxy "\\;lr"
    }
  }
' /etc/asterisk/pjsip-pool.conf >> "$pjsip"

config="$runtime/asterisk.conf"
cat > "$config" <<EOF
[directories]
astetcdir => $runtime/etc
astrundir => $runtime
astdbdir => $runtime
astlogdir => $runtime
EOF
asterisk_flags=(-f)
if [[ ${TELEFLOW_NAT_LOG_RTP_LOCK:-0} == 1 ]]; then
  asterisk_flags+=(-vvvvv)
fi
asterisk -C "$config" "${asterisk_flags[@]}" > "$runtime/asterisk.log" 2>&1 &
pid=$!

boot_deadline=$((SECONDS + 10))
until timeout 1s asterisk -C "$config" -rx 'core waitfullybooted' 2>/dev/null | grep -F 'Asterisk has fully booted' >/dev/null; do
  kill -0 "$pid" 2>/dev/null || fail 'Asterisk exited before the NAT PBX was ready'
  (( SECONDS < boot_deadline )) || fail 'Asterisk did not finish booting the NAT PBX'
  sleep 0.1
done
if ! timeout 1s asterisk -C "$config" -rx 'pjsip list transports' 2>/dev/null | awk -v ip="$pbx_ip" -v originate="$udp_originate_transport" '
  $1 == "Transport:" && $2 == "transport-udp" && $3 == "udp" && $6 == ip ":5060" { udp = 1 }
  $1 == "Transport:" && $2 == "transport-nat-tls" && $3 == "tls" && $6 == ip ":5061" { tls = 1 }
  $1 == "Transport:" && $2 == originate && $3 == "udp" && $6 == ip ":5062" { invite_udp = 1 }
  END { exit !(udp && tls && (originate == "" || invite_udp)) }
'; then
  fail 'Asterisk did not bind the required NAT PBX transports to the WAN address'
fi
printf 'NAT_PBX_READY\n'

status=0
wait "$pid" || status=$?
pid=
exit "$status"
