#!/bin/sh
set -eu
pzem_here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
pzem_data=${PZEM_DATA_DIR:-/data}
umask 077
if [ ! -e "$pzem_data/flows.json" ]; then
  cp "$pzem_here/flows.json" "$pzem_data/flows.json"
fi
node "$pzem_here/prepare-runtime.cjs"
node "$pzem_here/setup-influx.cjs"
exec node "${PZEM_NODE_RED_BIN:-/usr/src/node-red/node_modules/node-red/red.js}" \
  --userDir "$pzem_data" --settings "$pzem_here/settings.js"
