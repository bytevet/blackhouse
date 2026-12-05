#!/bin/bash
# $BROWSER / xdg-open shim — routes any URL passed by an external tool into
# the Blackhouse embedded browser. Installed in the agent container at
# /opt/blackhouse/browser-shim.sh and pointed at via:
#
#   ENV BROWSER=/opt/blackhouse/browser-shim.sh
#
# Tools like `npm`, `gh`, and various dev servers respect $BROWSER and invoke
# us with the URL as the first argument. Agents themselves use the MCP tool
# `browser_navigate` (agent/sidecar/mcp.mjs); this shim covers everything else.
#
# Talks straight to the in-container browser service on 127.0.0.1:9223. If the
# service is not running (BLACKHOUSE_ENABLE_BROWSER is not 1) the request fails
# and the caller sees a non-zero exit, which is the honest answer.
set -euo pipefail

URL="${1:-about:blank}"
# JSON-escape backslashes and quotes without depending on jq.
ESCAPED=$(printf '%s' "$URL" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')

exec curl -fsS -X POST "${BROWSER_SERVICE_URL:-http://127.0.0.1:9223}/browser/control" \
  -H 'content-type: application/json' \
  -d "{\"action\":\"navigate\",\"url\":\"$ESCAPED\"}"
