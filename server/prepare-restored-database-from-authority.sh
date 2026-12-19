#!/usr/bin/env bash
# Retrieve the current external checkpoint before invoking isolated restore preparation.
set -euo pipefail
: "${PGDATABASE:?Set PGDATABASE to the isolated restore database}"
if [[ "${LEARNFORGE_RESTORE_ISOLATED:-}" != yes || $# -ne 0 ]]; then
    echo 'Confirm the restore is isolated and supply no arguments' >&2
    exit 2
fi
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# Complete retrieval before starting any database operation.
checkpoint="$(node "$script_dir/read-restore-checkpoint.js")"
printf '%s\n' "$checkpoint" | bash "$script_dir/prepare-restored-database.sh"
