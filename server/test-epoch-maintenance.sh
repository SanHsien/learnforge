#!/usr/bin/env bash
set -euo pipefail
base="${1:-learnforge_ci}"
suffix="$(sudo -u postgres psql -X -qAt -d "$base" -c "SELECT replace(gen_random_uuid()::text, '-', '')")"
db="lf_purge_$suffix"
sudo -u postgres createdb -T "$base" "$db"
trap 'sudo -u postgres dropdb "$db"' EXIT
query() { sudo -u postgres psql -X -qAt -v ON_ERROR_STOP=1 -d "$db" -c "$1"; }
query "
INSERT INTO learnforge.households(id) SELECT gen_random_uuid() FROM generate_series(1,4);
INSERT INTO learnforge.sync_epochs(household_id,expires_at)
SELECT id, CASE WHEN row_number() OVER (ORDER BY id) <= 3 THEN now()-interval '1 day' ELSE now()+interval '1 day' END
FROM learnforge.households;
INSERT INTO learnforge.accounts(id,issuer,subject) VALUES ('10000000-0000-0000-0000-000000000031','synthetic','purge');
INSERT INTO learnforge.sessions(token_digest,account_id,expires_at)
SELECT sha256(convert_to(age::text,'UTF8')),'10000000-0000-0000-0000-000000000031',now()-make_interval(days => age)
FROM unnest(ARRAY[-1,1,6,8,9,10]) AS age;
"
run_cleanup() {
    sudo -u postgres env PGHOST=/var/run/postgresql PGDATABASE="$db" PGOPTIONS="-c role=learnforge_epoch_maintenance" LEARNFORGE_CLEANUP_BATCH_SIZE=2 LEARNFORGE_CLEANUP_MAX_BATCHES="$1" bash server/purge-expired-epochs.sh
}
[[ "$(run_cleanup 1 2>&1)" == $'WARNING: cleanup batch limit reached; expired synchronization epochs may remain\nRemoved expired synchronization epochs: 2\nWARNING: cleanup batch limit reached; expired sessions may remain\nRemoved expired sessions: 2' ]]
[[ "$(query 'SELECT count(*) FROM learnforge.sync_epochs WHERE expires_at <= now()')" == 1 ]]
[[ "$(run_cleanup 3 2>&1)" == $'Removed expired synchronization epochs: 1\nRemoved expired sessions: 1' ]]
[[ "$(run_cleanup 3 2>&1)" == $'Removed expired synchronization epochs: 0\nRemoved expired sessions: 0' ]]
[[ "$(query "SELECT count(*), bool_and(expires_at > now()-interval '7 days') FROM learnforge.sessions WHERE account_id='10000000-0000-0000-0000-000000000031'")" == '3|t' ]]
[[ "$(query 'SELECT count(*) FROM learnforge.sync_epochs WHERE expires_at > now()')" == 1 ]]
echo 'Bounded epoch maintenance passed'
