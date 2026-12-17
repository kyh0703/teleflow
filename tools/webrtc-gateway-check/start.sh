#!/usr/bin/env bash
set -euo pipefail
umask 077

ip=$1
{
  read -r caller_password
  read -r callee_password
  read -r turn_username
  read -r turn_password
} < credentials
rm credentials

cp -R /etc/asterisk etc
sed -i '/^noload => res_pjsip_transport_websocket\.so$/d' etc/modules.conf
cat > asterisk.conf <<EOF
[directories]
astetcdir => /tmp/etc
astrundir => /tmp
astdbdir => /tmp
astlogdir => /tmp
astspooldir => /tmp
EOF
cat > etc/http.conf <<EOF
[general]
enabled=yes
bindaddr=127.0.0.1
tlsenable=yes
tlsbindaddr=$ip:8089
tlscertfile=/tmp/cert.pem
tlsprivatekey=/tmp/key.pem
EOF
cat > etc/rtp.conf <<EOF
[general]
rtpstart=10000
rtpend=10099
icesupport=yes
EOF
cat > etc/extensions.conf <<EOF
[teleflow]
exten => 8102,1,Dial(PJSIP/8102,25)
 same => n,Hangup()
EOF
cat > etc/pjsip.conf <<EOF
[global]
type=global
default_realm=teleflow.test
endpoint_identifier_order=username

[transport-wss]
type=transport
protocol=wss
bind=$ip

[browser](!)
type=endpoint
transport=transport-wss
context=teleflow
disallow=all
allow=ulaw
webrtc=yes
media_encryption=dtls
dtls_cert_file=/tmp/cert.pem
dtls_private_key=/tmp/key.pem
dtls_verify=fingerprint
dtls_setup=actpass
ice_support=yes
media_address=$ip
bind_rtp_to_media_address=yes
direct_media=no
rewrite_contact=yes
force_rport=yes
rtp_symmetric=yes
EOF

extension() {
  cat >> etc/pjsip.conf <<EOF

[$1](browser)
aors=$1
auth=auth-$1
callerid=$1

[$1]
type=aor
max_contacts=1
remove_existing=yes
minimum_expiration=1

[auth-$1]
type=auth
auth_type=userpass
realm=teleflow.test
username=$1
password=$2
EOF
}
extension 8101 "$caller_password"
extension 8102 "$callee_password"

TELEFLOW_WEBRTC_TURN_USERNAME=$turn_username TELEFLOW_WEBRTC_TURN_PASSWORD=$turn_password \
  ./turn "$ip" </dev/null >turn.log 2>&1 &
asterisk -C /tmp/asterisk.conf -f </dev/null >asterisk.log 2>&1 &

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

pbx() {
  timeout 1s asterisk -C /tmp/asterisk.conf -rx "$1" 2>/dev/null
}
deadline=$((SECONDS + 10))
until pbx 'core waitfullybooted' | grep -F 'Asterisk has fully booted' >/dev/null; do
  (( SECONDS < deadline )) || fail 'Asterisk did not finish booting'
  sleep 0.1
done
pbx 'http show status' | grep -F "$ip:8089" >/dev/null || fail 'Asterisk HTTPS did not bind to the lab address'
pbx 'module show like res_pjsip_transport_websocket' | grep -F 'Running' >/dev/null || fail 'PJSIP WebSocket transport unavailable'
pbx 'pjsip show endpoints' | grep -F 'Objects found: 2' >/dev/null || fail 'Expected both WebRTC extensions'
: >"/dev/tcp/$ip/3478" || fail 'TURN TCP listener unavailable'
