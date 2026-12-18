#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

results=${TELEFLOW_GATEWAY_RESULTS_DIR:-}
if [[ -n $results ]]; then
  if [[ $results != /* ]]; then results=$PWD/$results; fi
  [[ ! -e $results && ! -L $results ]] || fail 'TELEFLOW_GATEWAY_RESULTS_DIR must be a new directory'
fi
cli=()
if [[ -n ${TELEFLOW_CLI:-} ]]; then
  [[ -f $TELEFLOW_CLI && -x $TELEFLOW_CLI ]] || fail 'TELEFLOW_CLI must be an executable file'
  if [[ $TELEFLOW_CLI == /* ]]; then cli=("$TELEFLOW_CLI"); else cli=("$PWD/$TELEFLOW_CLI"); fi
fi

cd -- "$(dirname -- "$0")/../.."
for tool in docker go openssl tar nc jq; do
  command -v "$tool" >/dev/null || fail "$tool is required for the WebRTC gateway lab"
done
engine=$(docker info --format '{{.OSType}}/{{.Architecture}}')
case "$engine" in
  linux/amd64|linux/x86_64) arch=amd64 ;;
  linux/arm64|linux/aarch64) arch=arm64 ;;
  *) fail 'A Linux Docker engine on amd64 or arm64 is required' ;;
esac

work=$(mktemp -d "${TMPDIR:-/tmp}/teleflow-webrtc.XXXXXXXX")
name=${work##*/}
label=teleflow.webrtc.run=$name
cleanup() {
  local status=$? failed=0 ids id
  trap - EXIT
  trap '' HUP INT TERM
  ids=$(docker ps -aq --filter "label=$label") || failed=1
  for id in $ids; do docker rm -f "$id" >/dev/null || failed=1; done
  ids=$(docker network ls -q --filter "label=$label") || failed=1
  for id in $ids; do docker network rm "$id" >/dev/null || failed=1; done
  rm -rf -- "$work" || failed=1
  exit "$((status == 0 ? failed : status))"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ -z ${TELEFLOW_CLI:-} ]]; then
  go build -mod=readonly -o "$work/teleflow" ./apps/app/cli
  cli=("$work/teleflow")
fi
CGO_ENABLED=0 GOOS=linux GOARCH=$arch go build -mod=readonly -o "$work/turn" ./tools/webrtc-gateway-check
pbx_image=$(docker build -q --platform "linux/$arch" tools/local-sip-server)
firewall_image=$(docker build -q --platform "linux/$arch" - < tools/local-sip-server/nat-tools.Dockerfile)

network=
for ((attempt=0; attempt<12; attempt++)); do
  case $((attempt % 3)) in
    0) prefix=10.$((RANDOM % 256)).$((RANDOM % 256)) ;;
    1) prefix=172.$((16 + RANDOM % 16)).$((RANDOM % 256)) ;;
    2) prefix=192.168.$((RANDOM % 256)) ;;
  esac
  if network=$(docker network create --label "$label" --ipv6=false --subnet "$prefix.0/29" \
    --opt com.docker.network.bridge.enable_icc=false "$name" 2>"$work/network-error"); then
    break
  fi
  error=$(<"$work/network-error")
  [[ $error == *'Pool overlaps'* ]] || fail "$error"
done
[[ -n $network ]] || fail 'Could not allocate an isolated WebRTC gateway subnet'
ip=$prefix.2
sandbox=(--label "$label" --platform "linux/$arch" --cap-drop ALL --security-opt no-new-privileges)
container=$(docker run -d "${sandbox[@]}" --network "$network" --ip "$ip" --user asterisk --init \
  --read-only --tmpfs /tmp:rw,exec,nosuid,nodev,size=64m --publish 127.0.0.1::8089/tcp \
  --publish 127.0.0.1::3478/tcp "$pbx_image" sleep 300)
docker run --rm "${sandbox[@]}" --network "container:$container" --cap-add NET_ADMIN "$firewall_image" bash -euc '
  iptables -w 2 -P INPUT DROP
  iptables -w 2 -P OUTPUT DROP
  iptables -w 2 -A INPUT -i lo -j ACCEPT
  iptables -w 2 -A INPUT -p tcp -m multiport --dports 8089,3478 -j ACCEPT
  iptables -w 2 -A OUTPUT -o lo -d 127.0.0.1 -j ACCEPT
  iptables -w 2 -A OUTPUT -o lo -d "$1" -j ACCEPT
  iptables -w 2 -A OUTPUT -p tcp -m conntrack --ctstate ESTABLISHED --ctdir REPLY -j ACCEPT
' web-rtc-firewall "$ip"

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
  -addext subjectAltName=IP:127.0.0.1 -keyout "$work/key.pem" -out "$work/cert.pem" 2>"$work/openssl.log" ||
  fail 'Could not generate the temporary WSS certificate'
spki=$(openssl x509 -in "$work/cert.pem" -pubkey -noout | openssl pkey -pubin -outform DER | \
  openssl dgst -sha256 -binary | openssl base64 -A)
caller_password=$(openssl rand -hex 24)
callee_password=$(openssl rand -hex 24)
turn_username=$(openssl rand -hex 12)
turn_password=$(openssl rand -hex 24)
printf '%s\n' "$caller_password" "$callee_password" "$turn_username" "$turn_password" > "$work/credentials"
COPYFILE_DISABLE=1 tar --format=ustar -cf - -C "$work" key.pem cert.pem credentials turn -C "$PWD/tools/webrtc-gateway-check" start.sh | \
  docker exec -i "$container" bash -euc 'cd /tmp; tar -xf -; exec timeout 15s bash start.sh "$1"' webrtc-start "$ip"
rm -- "$work/key.pem"

wss=$(docker port "$container" 8089/tcp)
turn=$(docker port "$container" 3478/tcp)
for address in "$wss" "$turn"; do
  [[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]] || fail 'Expected loopback-only WebRTC lab ports'
  deadline=$((SECONDS + 10))
  until nc -z -w 1 127.0.0.1 "${address##*:}" 2>/dev/null; do
    (( SECONDS < deadline )) || fail 'WebRTC lab TCP forwarding did not become ready'
    sleep 0.1
  done
done
cat > "$work/gateway.json" <<EOF
{
  "wssUrl": "wss://$wss/ws",
  "domain": "teleflow.test",
  "caller": "8101",
  "callee": "8102",
  "turnUrl": "turn:$turn?transport=tcp",
  "gatewaySpki": "$spki"
}
EOF

check_gateway() {
  TELEFLOW_WEBRTC_CALLER_PASSWORD=$2 TELEFLOW_WEBRTC_CALLEE_PASSWORD=$callee_password \
  TELEFLOW_WEBRTC_TURN_USERNAME=$turn_username TELEFLOW_WEBRTC_TURN_PASSWORD=$3 \
    "${cli[@]}" check-webrtc --gateway "$work/gateway.json" --output-dir "$1" --timeout 35s
}

expect_denied() {
  local dir=$work/denied-$1 status=0
  check_gateway "$dir" "$2" "$3" >"$work/probe.log" 2>&1 || status=$?
  [[ $status == 1 ]] || fail "Expected $1 rejection; got exit $status"
  jq -e --arg reason "gateway_$1" '.result == "FAIL" and .reason == $reason and (has("gateway") | not)' \
    "$dir/webrtc.json" >/dev/null || fail "Wrong WebRTC failure stage; expected $1"
  grep -F "gateway_$1" "$dir/webrtc.xml" >/dev/null || fail "Missing $1 failure in JUnit"
  printf 'PASS: denied %s credentials rejected at the expected stage\n' "$1"
}

wrong_password=$(openssl rand -hex 24)
printf '%s\n' "$wrong_password" >> "$work/credentials"
expect_denied register "$wrong_password" "$turn_password"
expect_denied turn "$caller_password" "$wrong_password"
results=${results:-$work/results}
check_gateway "$results" "$caller_password" "$turn_password"
jq -e '.result == "PASS" and .gateway.caller.receivedToneHz == 900 and .gateway.callee.receivedToneHz == 550 and
  ([.gateway.caller, .gateway.callee] | all(.registered and .ack and .bye and .unregistered and
    .localCandidateType == "relay" and .relayProtocol == "tcp" and .dtls == "connected" and .ice == "succeeded"))' \
  "$results/webrtc.json" >/dev/null || fail 'Missing SIP, selected relay, or two-way audio evidence'
for report in "$work"/denied-{register,turn}/webrtc.{json,xml} "$results"/webrtc.{json,xml}; do
  status=0
  grep -Fq -f "$work/credentials" "$report" || status=$?
  [[ $status == 1 ]] || fail 'Could not verify credential isolation in WebRTC reports'
done
