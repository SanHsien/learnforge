#!/usr/bin/env bash
# Run only against the synthetic CI database, after TLS is configured.
set -euo pipefail
password=$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d learnforge_ci <<SQL
CREATE ROLE learnforge_ci_tls_maintenance LOGIN PASSWORD '$password' IN ROLE learnforge_epoch_maintenance;
SQL
trap 'sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d learnforge_ci -c "DROP ROLE learnforge_ci_tls_maintenance"' EXIT
export PGHOST=127.0.0.1 PGDATABASE=learnforge_ci PGUSER=learnforge_ci_tls_maintenance PGPASSWORD="$password"
export PGSSLROOTCERT="${LEARNFORGE_TEST_DATABASE_CA_PATH:?}"
unset PGHOSTADDR PGSERVICE PGSSLMODE
source "$(dirname -- "${BASH_SOURCE[0]}")/maintenance-connection.sh"
configure_maintenance_connection
[[ "$(psql -X -qAt -w -v ON_ERROR_STOP=1 -c 'SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')" == t ]]
[[ "$(bash server/purge-expired-epochs.sh)" =~ ^Removed\ expired\ synchronization\ epochs:\ [0-9]+$'\n'Removed\ expired\ sessions:\ [0-9]+$ ]]
if PGHOST=localhost bash server/purge-expired-epochs.sh >/dev/null 2>&1; then
    echo 'Unexpected hostname mismatch acceptance' >&2
    exit 1
fi
if PGSSLMODE=disable bash server/purge-expired-epochs.sh >/dev/null 2>&1; then
    echo 'Unexpected plaintext configuration acceptance' >&2
    exit 1
fi
echo 'PostgreSQL TCP maintenance TLS integration passed'
