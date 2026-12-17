#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

cd -- "$(dirname -- "$0")/../.."
if [[ $(uname -s) == Darwin ]]; then
  unset DOCKER_HOST
  export DOCKER_CONTEXT=colima
fi
for tool in docker go ssh ssh-keygen nc; do
  command -v "$tool" >/dev/null || fail "$tool is required for the SSH capture lab"
done

image=$(docker build -q tools/ssh-capture-check)
firewall=$(docker build -q - < tools/local-sip-server/nat-tools.Dockerfile)
work=$(mktemp -d "${TMPDIR:-/tmp}/teleflow-ssh.XXXXXXXX")
name=${work##*/}
label=teleflow.sshcapture.run=$name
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
[[ -n $network ]] || fail 'Could not allocate an isolated SSH capture subnet'

sandbox=(--label "$label" --cap-drop ALL --read-only)
container=$(docker run -d --init "${sandbox[@]}" --network "$network" --publish 127.0.0.1::2222/tcp \
  --cap-add SETGID --cap-add SETUID --cap-add SYS_CHROOT --cap-add NET_RAW \
  --tmpfs /run:rw,nosuid,nodev,noexec,mode=0755,size=1m \
  --tmpfs /tmp:rw,nosuid,nodev,noexec,mode=1777,size=16m "$image" sleep 120)
docker run --rm "${sandbox[@]}" --network "container:$container" --security-opt no-new-privileges \
  --cap-add NET_ADMIN "$firewall" sh -ec '
  iptables -w 2 -P INPUT DROP
  iptables -w 2 -P OUTPUT DROP
  iptables -w 2 -A INPUT -i lo -j ACCEPT
  iptables -w 2 -A INPUT -p tcp --dport 2222 -j ACCEPT
  iptables -w 2 -A OUTPUT -o lo -d 127.0.0.1 -j ACCEPT
  iptables -w 2 -A OUTPUT -p tcp --sport 2222 -m conntrack --ctstate ESTABLISHED --ctdir REPLY -j ACCEPT
'

address=$(docker port "$container" 2222/tcp)
[[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]] || fail 'Expected a loopback-only SSH port'
ssh-keygen -q -t ed25519 -N '' -C teleflow-lab -f "$work/client"
host_key=$(docker exec -i "$container" sh -ec '
  mkdir /run/sshd
  cat > /run/authorized_keys
  ssh-keygen -q -t ed25519 -N "" -f /run/host
  /usr/sbin/sshd -f /dev/null -p 2222 -h /run/host -o AllowUsers=capture \
    -o AuthorizedKeysFile=/run/authorized_keys -o AuthenticationMethods=publickey \
    -o PermitRootLogin=no -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \
    -o DisableForwarding=yes -o PermitTTY=no
  cat /run/host.pub
' < "$work/client.pub")
printf '[127.0.0.1]:%s %s\n' "${address##*:}" "$host_key" > "$work/known_hosts"
ln -s "$(command -v ssh)" "$work/openssh"
cat > "$work/ssh" <<'SH'
#!/bin/sh
dir=${0%/*}
exec "$dir/openssh" -i "$dir/client" -o "UserKnownHostsFile=\"$dir/known_hosts\"" \
  -o GlobalKnownHostsFile=/dev/null -o IdentityAgent=none -o IdentitiesOnly=yes "$@"
SH
chmod 700 "$work/ssh"
export PATH="$work:$PATH"
export TELEFLOW_CAPTURE_LAB_CONTAINER=$container
export TELEFLOW_CAPTURE_LAB_USER=capture
export TELEFLOW_CAPTURE_LAB_PORT=${address##*:}

deadline=$((SECONDS + 10))
until nc -z -w 1 127.0.0.1 "$TELEFLOW_CAPTURE_LAB_PORT" 2>/dev/null; do
  (( SECONDS < deadline )) || fail 'SSH forwarding did not become ready'
  sleep 0.1
done
ssh -nT -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=2 \
  -p "$TELEFLOW_CAPTURE_LAB_PORT" "$TELEFLOW_CAPTURE_LAB_USER@127.0.0.1" true

GOPROXY=off go test ./internal/adapters/sshcapture -run '^TestLiveCaptureOnWire$' -v -count=1 -timeout=35s
