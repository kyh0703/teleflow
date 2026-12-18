set -euo pipefail

run=echo
profile=normal
if (( $# > 0 )); then
  if [[ $# != 1 ]]; then
    printf 'Usage: %s [--bench|--bench-secure|--ci-bundle|--ci-suite]\n' "$0" >&2
    exit 2
  fi
  case "$1" in
    --bench) run=bench ;;
    --bench-secure) run=secure ;;
    --ci-bundle) run=ci-bundle ;;
    --ci-suite) run=ci-suite ;;
    *) printf 'Usage: %s [--bench|--bench-secure|--ci-bundle|--ci-suite]\n' "$0" >&2; exit 2 ;;
  esac
  profile=${TELEFLOW_BENCH_PROFILE-normal}
  case "$profile" in
    normal|smoke) ;;
    *) printf 'TELEFLOW_BENCH_PROFILE must be normal or smoke (got %q)\n' "$profile" >&2; exit 2 ;;
  esac
fi

suite_results=${TELEFLOW_SUITE_RESULTS_DIR-}
suite_container_results=/tmp/teleflow-suite-results
if [[ $run == ci-suite && -n $suite_results ]]; then
  if [[ $suite_results != /* ]]; then
    suite_results=$PWD/$suite_results
  fi
  if [[ -e $suite_results || -L $suite_results ]]; then
    printf 'TELEFLOW_SUITE_RESULTS_DIR must be a new directory: %s\n' "$suite_results" >&2
    exit 2
  fi
fi

cd -- "$(dirname -- "$0")/../../.."
engine=$(docker info --format '{{.OSType}}/{{.Architecture}} {{.NCPU}} {{.MemTotal}}')
read -r platform docker_cpus docker_memory <<< "$engine"
case "$platform" in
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

needs_tls=false
if [[ $run == echo || $run == secure || $run == ci-suite ]]; then
  needs_tls=true
fi
if "$needs_tls"; then
  if ! command -v openssl >/dev/null; then
    printf 'OpenSSL is required to generate the temporary SIP TLS certificate\n' >&2
    exit 1
  fi
  mkdir -m 0755 "$tmp/echo-tls"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 \
    -subj /CN=localhost -addext subjectAltName=DNS:localhost \
    -keyout "$tmp/echo-tls/key.pem" -out "$tmp/echo-tls/cert.pem" 2>"$tmp/openssl.log" || {
      cat "$tmp/openssl.log" >&2
      exit 1
    }
  chmod 0644 "$tmp/echo-tls/"*.pem
fi
if [[ $run == bench || $run == secure ]]; then
  printf 'SIP benchmark: linux/%s (Docker engine: %s CPUs, %s bytes memory)\n' "$arch" "$docker_cpus" "$docker_memory"
fi

test_package=./internal/adapters/sip/diago
if [[ $run == ci-bundle || $run == ci-suite ]]; then test_package=./apps/app/cli; fi
CGO_ENABLED=0 GOOS=linux GOARCH=$arch go test -tags server -c -o "$tmp/sip.test" "$test_package"
image=$(docker build -q --platform "linux/$arch" tools/local-sip-server)
container=$(docker create --platform "linux/$arch" --network none --cap-drop ALL --user asterisk --entrypoint bash "$image" -euc '
  runtime=$(mktemp -d)
  config="$runtime/asterisk.conf"
  mkdir "$runtime/etc"
  cp -R /etc/asterisk/. "$runtime/etc/"
  if [[ $1 == echo ]]; then
    for dn in 4100 4101 5100 5101; do
      cat >> "$runtime/etc/pjsip.conf" <<CONF

[$dn]
type=endpoint
transport=transport-udp
aors=$dn
auth=desk-$dn
context=desk
disallow=all
allow=ulaw
direct_media=no
rtp_symmetric=yes
force_rport=yes
rewrite_contact=yes

[$dn]
type=aor
max_contacts=1
remove_existing=yes

[desk-$dn]
type=auth
auth_type=userpass
username=desk-$dn
password=fixture-$dn
CONF
    done
    printf "\n[desk]\nexten => _510[01],1,Dial(PJSIP/\${EXTEN},4)\n same => n,Hangup()\n" >> "$runtime/etc/extensions.conf"
  fi
  if [[ $1 == ci-bundle || $1 == ci-suite ]]; then
    cat >> "$runtime/etc/pjsip.conf" <<CONF

[8864]
type=endpoint
transport=transport-udp
aors=8864
auth=teleflow-ci-bundle
context=teleflow-ci-media
disallow=all
allow=ulaw
direct_media=no
rtp_symmetric=yes
force_rport=yes

[8864]
type=aor
max_contacts=1
remove_existing=yes

[teleflow-ci-bundle]
type=auth
auth_type=userpass
username=bundle-ci
password=asterisk-bundle-fixture-only
CONF
    cat >> "$runtime/etc/extensions.conf" <<CONF

[teleflow-ci-media]
include => local-teleflow
exten => 601,1,Answer()
 same => n,Wait(3)
 same => n,Hangup()
CONF
  fi
  if [[ $1 == ci-suite ]]; then
    cat /opt/teleflow-local-sip-server/scripts/ci-suite-extensions.conf >> "$runtime/etc/extensions.conf"
  fi
  if "$3"; then
    printf "\n" >> "$runtime/etc/pjsip.conf"
    cat /opt/teleflow-local-sip-server/scripts/echo-tls-pjsip.conf >> "$runtime/etc/pjsip.conf"
  fi
  printf "[directories]\nastrundir => %s\nastetcdir => %s/etc\n" "$runtime" "$runtime" > "$config"
  asterisk -C "$config" -f -v > "$runtime/asterisk.log" 2>&1 &
  pid=$!
  ready=false
  for ((i=0; i<20; i++)); do
    kill -0 "$pid" 2>/dev/null || break
    if timeout 1s asterisk -C "$config" -rx "core waitfullybooted" 2>/dev/null | grep -q "Asterisk has fully booted"; then
      ready=true
      break
    fi
    sleep 0.1
  done
  if ! "$ready"; then
    tail -n 80 "$runtime/asterisk.log" >&2
    exit 1
  fi
  if [[ $1 == echo ]]; then
    TELEFLOW_TEST_ASTERISK_ECHO=1 /tmp/sip.test -test.v -test.timeout=15s -test.run "^Test(AsteriskEcho.*|PCMUAudioEchoRejectsCorruptOrIncompleteAudio)$"
    contacts=$(asterisk -C "$config" -rx "pjsip show contacts")
    if grep -Eq "Contact: +[45]10[01]/" <<< "$contacts"; then
      printf "Desk registrations still active after cleanup\n" >&2
      exit 1
    fi
    exit
  fi
  if [[ $1 == ci-bundle ]]; then
    TELEFLOW_TEST_ASTERISK_CI_BUNDLE=1 /tmp/sip.test -test.v -test.timeout=25s -test.run "^TestCIBundleRunsSavedPBXScenarioOnWire$"
    exit
  fi
  if [[ $1 == ci-suite ]]; then
    TELEFLOW_TEST_ASTERISK_CI_SUITE=1 TELEFLOW_TEST_ASTERISK_CI_SUITE_OUTPUT="$4" \
      /tmp/sip.test -test.v -test.timeout=45s -test.run "^TestCISuiteRunsAsteriskCasesOnWire$"
    exit
  fi

  asterisk -V
  clk_tck=$(getconf CLK_TCK)
  rates=(2 5 10)
  seconds=4
  if [[ $2 == smoke ]]; then
    rates=(2)
    seconds=1
  fi
  export TELEFLOW_TEST_SIP_BENCH=1 TELEFLOW_BENCH_PBX_PID="$pid"
  export TELEFLOW_BENCH_CLK_TCK="$clk_tck" TELEFLOW_BENCH_SECONDS="$seconds"

  status=0
  modes=(sip rtp)
  if [[ $1 == secure ]]; then
    modes=(srtp)
  fi
  for mode in "${modes[@]}"; do
    for cps in "${rates[@]}"; do
      TELEFLOW_BENCH_MODE="$mode" TELEFLOW_BENCH_CPS="$cps" \
        /tmp/sip.test -test.v -test.timeout=30s -test.run "^TestAsteriskSIPBenchmark$" || status=$?
    done
  done
  exit "$status"
' teleflow-sip "$run" "$profile" "$needs_tls" "$suite_container_results")
docker cp "$tmp/sip.test" "$container:/tmp/sip.test"
if "$needs_tls"; then
  docker cp "$tmp/echo-tls" "$container:/tmp/"
fi
docker start --attach "$container"
if [[ $run == ci-suite && -n $suite_results ]]; then
  mkdir -m 0700 -- "$suite_results"
  docker cp "$container:$suite_container_results/." "$suite_results"
fi
