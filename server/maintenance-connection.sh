#!/usr/bin/env bash
# Require an explicit, single libpq endpoint for privileged maintenance.
configure_maintenance_connection() {
    if [[ -z "${PGHOST:-}" || "$PGHOST" == *,* || -n "${PGHOSTADDR:-}" || -n "${PGSERVICE:-}" ||
          -z "${PGDATABASE:-}" || "$PGDATABASE" == *=* || "$PGDATABASE" == postgres://* || "$PGDATABASE" == postgresql://* ]]; then
        echo 'Set a single PGHOST and plain PGDATABASE; service and host-address overrides are forbidden' >&2
        return 2
    fi
    if [[ "$PGHOST" == /* ]]; then
        if [[ ! -d "$PGHOST" ]]; then
            echo 'Invalid local PostgreSQL socket directory' >&2
            return 2
        fi
    else
        if [[ "$PGHOST" == @* || -z "${PGSSLROOTCERT:-}" || ! -f "$PGSSLROOTCERT" || ! -r "$PGSSLROOTCERT" ||
              "${PGSSLMODE:-verify-full}" != verify-full ]]; then
            echo 'TCP maintenance requires PGSSLROOTCERT and PGSSLMODE=verify-full' >&2
            return 2
        fi
        export PGSSLMODE=verify-full PGSSLMINPROTOCOLVERSION=TLSv1.2 PGGSSENCMODE=disable
    fi
    if [[ ! "${PGCONNECT_TIMEOUT:-10}" =~ ^[1-9][0-9]*$ ]]; then
        echo 'PGCONNECT_TIMEOUT must be a positive integer' >&2
        return 2
    fi
    export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-10}"
}
