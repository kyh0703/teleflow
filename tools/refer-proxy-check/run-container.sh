set -euo pipefail

config=/etc/kamailio/teleflow-check.cfg
kamailio -c -f "$config"
kamailio -DD -E -f "$config" &
proxy=$!
result=$(mktemp)
trap 'kill "$proxy" 2>/dev/null || true; wait "$proxy" 2>/dev/null || true; rm -f -- "$result"' EXIT

for ((i = 0; i < 50; i++)); do
  kill -0 "$proxy"
  if kamcmd -s unix:/tmp/teleflow-kamailio.sock core.uptime >/dev/null 2>&1; then
    TELEFLOW_TEST_KAMAILIO=1 /opt/teleflow/refer.test -test.v -test.run '^TestKamailioStandaloneReferAndTwoWayRTP$' -test.timeout=20s | tee "$result"
    grep -q '^--- PASS: TestKamailioStandaloneReferAndTwoWayRTP ' "$result"
    exit 0
  fi
  sleep 0.1
done
printf 'Kamailio did not become ready\n' >&2
exit 1
