#!/usr/bin/env bash
# One bounded maintenance invocation. Configure libpq credentials externally.
set -euo pipefail
: "${PGDATABASE:?Set PGDATABASE to the intended maintenance database}"
batch_size="${LEARNFORGE_CLEANUP_BATCH_SIZE:-100}"
max_batches="${LEARNFORGE_CLEANUP_MAX_BATCHES:-10}"
if [[ ! "$batch_size" =~ ^[1-9][0-9]{0,3}$ ]] || (( batch_size > 1000 )); then
    echo 'Invalid cleanup batch size (1-1000)' >&2
    exit 2
fi
if [[ ! "$max_batches" =~ ^[1-9][0-9]{0,2}$ ]] || (( max_batches > 100 )); then
    echo 'Invalid cleanup batch limit (1-100)' >&2
    exit 2
fi
source "$(dirname -- "${BASH_SOURCE[0]}")/maintenance-connection.sh"
configure_maintenance_connection
purge() {
    local function_name="$1" label="$2" total=0 count=0 i
    for ((i=0; i<max_batches; i++)); do
        count="$(psql -X -qAt -w -v ON_ERROR_STOP=1 -c "SET statement_timeout='30s'; SELECT learnforge.$function_name($batch_size)")"
        if [[ ! "$count" =~ ^[0-9]+$ ]] || (( count > batch_size )); then
            echo 'Unexpected cleanup result' >&2
            exit 1
        fi
        total=$((total+count))
        if (( count < batch_size )); then
            break
        fi
    done
    if (( count == batch_size )); then
        echo "WARNING: cleanup batch limit reached; $label may remain" >&2
    fi
    printf 'Removed %s: %d\n' "$label" "$total"
}
purge purge_expired_sync_epochs 'expired synchronization epochs'
purge purge_expired_sessions 'expired sessions'
