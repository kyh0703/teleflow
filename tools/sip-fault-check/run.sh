set -euo pipefail

if (( $# != 0 )); then
  printf 'Usage: %s (set TELEFLOW_FAULT_PROFILE to normal or smoke)\n' "$0" >&2
  exit 2
fi
profile=${TELEFLOW_FAULT_PROFILE-normal}
case "$profile" in
  normal|smoke) ;;
  *) printf 'TELEFLOW_FAULT_PROFILE must be normal or smoke (got %q)\n' "$profile" >&2; exit 2 ;;
esac

cd -- "$(dirname -- "$0")/../.."
platform=$(docker info --format '{{.OSType}}/{{.Architecture}}')
case "$platform" in
  linux/amd64|linux/x86_64) arch=amd64 ;;
  linux/arm64|linux/aarch64) arch=arm64 ;;
  *) printf 'A Linux Docker engine on amd64 or arm64 is required\n' >&2; exit 1 ;;
esac

tmp=$(mktemp -d "${TMPDIR:-/tmp}/teleflow-sip-faults.XXXXXXXX")
container=
cleanup() {
  if [[ -n $container ]]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

CGO_ENABLED=0 GOOS=linux GOARCH=$arch go test -tags server -c -o "$tmp/sip-faults.test" ./internal/adapters/sip/diago
chmod 0755 "$tmp/sip-faults.test"
container=${tmp##*/}
docker create --name "$container" --rm --platform "linux/$arch" --network none --cap-drop ALL \
  --user 65534:65534 --workdir /tmp --env "TELEFLOW_TEST_SIP_FAULTS=$profile" \
  --entrypoint /usr/bin/timeout ubuntu:24.04 --kill-after=5s 65s \
  /tmp/sip-faults.test -test.v -test.timeout=60s -test.run '^TestMixedSIPFaultLoadOnLinux$' >/dev/null
docker cp "$tmp/sip-faults.test" "$container:/tmp/sip-faults.test"
docker start --attach "$container" &
wait "$!"
