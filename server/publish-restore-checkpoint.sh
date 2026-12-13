#!/usr/bin/env bash
# Publish only after the authoritative source export has completed successfully.
set -euo pipefail
: "${PGDATABASE:?Set PGDATABASE to the authoritative source database}"
: "${LEARNFORGE_CHECKPOINT_SOURCE_DATABASE:?Set the trusted source database name}"
if [[ "$PGDATABASE" != "$LEARNFORGE_CHECKPOINT_SOURCE_DATABASE" || "${LEARNFORGE_SOURCE_QUIESCED:-}" != yes || $# -ne 0 ]]; then
    echo 'Source configuration mismatch or source writers not confirmed stopped' >&2
    exit 2
fi
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
checkpoint="$(bash "$script_dir/export-restore-checkpoint.sh")"
printf '%s\n' "$checkpoint" | node "$script_dir/publish-restore-checkpoint.js"
