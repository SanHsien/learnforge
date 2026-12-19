#!/usr/bin/env bash
set -euo pipefail
# Run only against the disposable CI authority database, separate from application data.
: "${PGDATABASE:?Set the disposable authority database name}"
[[ "$PGDATABASE" == learnforge_checkpoint_ci ]] || exit 2
query() { sudo -u postgres psql -X -qAt -v ON_ERROR_STOP=1 -d "$PGDATABASE" -c "$1"; }
a=$(printf 'a%.0s' {1..64})
b=$(printf 'b%.0s' {1..64})
[[ $(query "SET ROLE learnforge_checkpoint_writer; SELECT checkpoint_authority.advance('synthetic',0,'$a');") == t ]]
[[ $(query "SET ROLE learnforge_checkpoint_writer; SELECT checkpoint_authority.advance('synthetic',0,'$b');") == f ]]
for role in learnforge_checkpoint_reader learnforge_checkpoint_writer; do
    if query "SET ROLE $role; DELETE FROM checkpoint_authority.checkpoints;" >/dev/null 2>&1; then
        echo 'Unexpected direct delete permission' >&2; exit 1
    fi
    if query "SET ROLE $role; UPDATE checkpoint_authority.checkpoints SET generation=1;" >/dev/null 2>&1; then
        echo 'Unexpected direct update permission' >&2; exit 1
    fi
done
if query "SET ROLE learnforge_checkpoint_reader; SELECT checkpoint_authority.advance('synthetic',1,'$b');" >/dev/null 2>&1; then
    echo 'Reader can advance checkpoint' >&2; exit 1
fi
if query "SET ROLE learnforge_checkpoint_writer; SELECT * FROM checkpoint_authority.checkpoints;" >/dev/null 2>&1; then
    echo 'Writer can read checkpoint table' >&2; exit 1
fi
scratch=$(mktemp -d)
trap 'rm -f "$scratch/a" "$scratch/b"; rmdir "$scratch"' EXIT
query "SET ROLE learnforge_checkpoint_writer; SELECT checkpoint_authority.advance('synthetic',1,'$a');" > "$scratch/a" &
first=$!
query "SET ROLE learnforge_checkpoint_writer; SELECT checkpoint_authority.advance('synthetic',1,'$b');" > "$scratch/b" &
second=$!
wait "$first"
wait "$second"
[[ $(cat "$scratch/a" "$scratch/b" | sort) == $'f\nt' ]]
[[ $(query "SET ROLE learnforge_checkpoint_reader; SELECT generation FROM checkpoint_authority.checkpoints WHERE database_id='synthetic';") == 2 ]]
[[ $(query "SET ROLE learnforge_checkpoint_writer; SELECT checkpoint_authority.advance('synthetic',1,'$a');") == f ]]
echo 'Checkpoint authority role and concurrency checks passed'
