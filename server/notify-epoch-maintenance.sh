#!/usr/bin/env bash
# Deliver one fixed maintenance signal. The payload carries no household data.
# LEARNFORGE_ALERT_URL receives failures. LEARNFORGE_HEARTBEAT_URL receives
# successes, so an external monitor can notice a stopped timer or a dead host.
set -euo pipefail
case "${1:-}" in
    failure) url="${LEARNFORGE_ALERT_URL:-}"; message='LearnForge epoch cleanup failed' ;;
    success) url="${LEARNFORGE_HEARTBEAT_URL:-}"; message='LearnForge epoch cleanup succeeded' ;;
    *) echo 'Usage: notify-epoch-maintenance.sh failure|success' >&2; exit 2 ;;
esac
if [[ -z "$url" ]]; then
    exit 0
fi
# The URL may embed a secret. Never print it or place it on a command line.
if [[ ! "$url" =~ ^https://[A-Za-z0-9._~:/?%=\&-]+$ ]]; then
    echo 'Invalid notification URL (HTTPS required)' >&2
    exit 2
fi
options=(--silent --fail --output /dev/null --proto '=https' --max-time 10
    --retry 2 --retry-delay 2 --retry-connrefused
    --header 'Content-Type: text/plain' --data-binary "$message")
if [[ -n "${LEARNFORGE_ALERT_CA_PATH:-}" ]]; then
    options+=(--cacert "$LEARNFORGE_ALERT_CA_PATH")
fi
if ! printf 'url = "%s"\n' "$url" | curl -q --config - "${options[@]}"; then
    echo "External $1 notification was not delivered" >&2
    exit 1
fi
# The prefix lowers the journal priority even in the error-level alert unit.
echo "<6>External $1 notification accepted"
