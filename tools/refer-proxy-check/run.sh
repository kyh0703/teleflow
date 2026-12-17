set -euo pipefail

cd -- "$(dirname -- "$0")/../.."
case "$(docker info --format '{{.OSType}}/{{.Architecture}}')" in
  linux/amd64|linux/x86_64) arch=amd64 ;;
  linux/arm64|linux/aarch64) arch=arm64 ;;
  *) printf 'A Linux Docker engine on amd64 or arm64 is required\n' >&2; exit 1 ;;
esac

tmp=$(mktemp -d)
container=
cleanup() {
  if [[ -n "$container" ]]; then
    docker rm -f "$container" >/dev/null || true
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

CGO_ENABLED=0 GOOS=linux GOARCH=$arch go test -tags server -c -o "$tmp/refer.test" ./internal/adapters/sip/diago
image=$(docker build -q tools/refer-proxy-check)
container=$(docker create --network none --cap-drop ALL "$image")
docker cp "$tmp/refer.test" "$container:/opt/teleflow/refer.test"
docker start --attach "$container"
