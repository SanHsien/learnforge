#!/usr/bin/env bash
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/maintenance-connection.sh"
tmp="$(mktemp -d)"
trap 'rm -f -- "$tmp/ca.pem"; rmdir -- "$tmp"' EXIT
touch "$tmp/ca.pem"
unset PGCONNECT_TIMEOUT PGHOST PGHOSTADDR PGSERVICE PGDATABASE PGSSLMODE PGSSLROOTCERT PGGSSENCMODE
export PGDATABASE=synthetic
reject() {
    if (configure_maintenance_connection) 2>/dev/null; then
        echo 'Unexpectedly accepted unsafe maintenance configuration' >&2
        exit 1
    fi
}
reject
for value in 0 -1 bad; do
    PGHOST="$tmp" PGCONNECT_TIMEOUT="$value" reject
done
PGHOST="$tmp" PGCONNECT_TIMEOUT=30 configure_maintenance_connection
PGHOST="$tmp" configure_maintenance_connection
export PGHOST=127.0.0.1
reject
export PGSSLROOTCERT="$tmp/ca.pem"
export PGSSLMODE=disable
reject
unset PGSSLMODE
export PGHOSTADDR=127.0.0.2
reject
unset PGHOSTADDR
export PGSERVICE=override
reject
unset PGSERVICE
export PGHOST=127.0.0.1,127.0.0.2
reject
export PGHOST=127.0.0.1
export PGDATABASE='dbname=synthetic sslmode=disable'
reject
export PGDATABASE='postgresql://127.0.0.1/synthetic?sslmode=disable'
reject
export PGDATABASE=synthetic
configure_maintenance_connection
[[ "$PGSSLMODE" == verify-full && "$PGSSLMINPROTOCOLVERSION" == TLSv1.2 && "$PGGSSENCMODE" == disable ]]
echo 'Maintenance connection policy passed'
