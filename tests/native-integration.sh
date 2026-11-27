#!/usr/bin/env bash
set -euo pipefail
pzem_source=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
pzem_run=$(mktemp -d /tmp/watttrack-test.XXXXXX)
printf 'Synthetic test directory %s\n' "$pzem_run"
: "${WATTTRACK_TEST_MOSQUITTO:?Set this to the Mosquitto 2.0.22 executable or wrapper}"
: "${WATTTRACK_TEST_INFLUXD:?Set this to the InfluxDB 2.10.1 executable}"
: "${PZEM_NPM_DIR:?Set this to an isolated node_modules directory with node-red, mqtt and playwright}"
export PZEM_NPM_DIR
mkdir -p "$pzem_run/scripts"
cp "$pzem_source/scripts/setup.cjs" "$pzem_run/scripts/"
node "$pzem_run/scripts/setup.cjs" --demo
pzem_initial=$(sha256sum "$pzem_run/runtime/secrets.json")
node "$pzem_run/scripts/setup.cjs" --demo
[[ $(sha256sum "$pzem_run/runtime/secrets.json") == "$pzem_initial" ]]
printf 'PASS: repeating local setup preserved the credential file.\n'
cp "$pzem_source/stack/tariffs.example.json" "$pzem_run/runtime/config/tariffs.json"
sed -e "s/listener 1883/listener 21883 127.0.0.1/" \
    -e "s@/opt/pzem-mqtt/auth@$pzem_run/runtime/broker@" \
    -e "s@/opt/pzem-mqtt/data@$pzem_run/runtime/broker-data@" \
    "$pzem_source/stack/mosquitto/mosquitto.conf" > "$pzem_run/mosquitto.conf"
"$WATTTRACK_TEST_MOSQUITTO" -c "$pzem_run/mosquitto.conf" >"$pzem_run/mosquitto.log" 2>&1 &
pzem_broker_pid=$!
"$WATTTRACK_TEST_INFLUXD" --http-bind-address 127.0.0.1:28086 --bolt-path "$pzem_run/influx.bolt" --engine-path "$pzem_run/engine" --sqlite-path "$pzem_run/influx.sqlite" >"$pzem_run/influx.log" 2>&1 &
pzem_influx_pid=$!
trap 'kill "$pzem_broker_pid" "$pzem_influx_pid" ${pzem_node_pid:-} 2>/dev/null || true; wait || true' EXIT
export PZEM_INFLUX_URL=http://127.0.0.1:28086 PZEM_MQTT_HOST=127.0.0.1 PZEM_MQTT_PORT=21883
export PZEM_DASHBOARD_BIND=127.0.0.1 PZEM_DASHBOARD_PORT=21880 PZEM_TEST_URL=http://127.0.0.1:21880/
export PZEM_SECRETS_FILE="$pzem_run/runtime/secrets.json" PZEM_OPTIONAL_TARIFFS="$pzem_run/runtime/config/tariffs.json"
export PZEM_DATA_DIR="$pzem_run/runtime/node-red" PZEM_NODE_RED_BIN="$PZEM_NPM_DIR/node-red/red.js"
export PZEM_SCREENSHOT_DIR=${PZEM_SCREENSHOT_DIR:-}
if [[ -n $PZEM_SCREENSHOT_DIR ]]; then mkdir -p "$PZEM_SCREENSHOT_DIR"; fi
sh "$pzem_source/stack/node-red/launch.sh" >"$pzem_run/node-red.log" 2>&1 &
pzem_node_pid=$!
pzem_ready=false
for i in {1..50}; do
    if [[ $(curl -sS -o /dev/null --max-time 1 -w '%{http_code}' "$PZEM_TEST_URL" 2>/dev/null || true) == 401 ]] \
        && grep -q 'Connected to broker' "$pzem_run/node-red.log"; then
        pzem_ready=true
        break
    fi
    if ! kill -0 "$pzem_broker_pid" "$pzem_influx_pid" "$pzem_node_pid" 2>/dev/null; then
        printf 'A service exited before readiness.\n'
        exit 1
    fi
    sleep 1
done
[[ $pzem_ready == true ]] || { printf "Timed out waiting for the authenticated stack.\n"; exit 1; }
node "$pzem_source/scripts/publish-demo.cjs" --history
sleep 2
node "$pzem_source/scripts/publish-demo.cjs" --smoke
node "$pzem_source/scripts/verify.cjs" --history
node "$pzem_source/tests/browser.cjs"
