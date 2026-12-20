#!/usr/bin/env bash
set -euo pipefail
# Disposable CI authority and application databases only.
[[ "${PGDATABASE:-}" == learnforge_checkpoint_ci ]] || exit 2
password() { node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'; }
cluster_id=$(sudo -u postgres psql -X -qAt -v ON_ERROR_STOP=1 -d learnforge_ci -c "SELECT system_identifier::text FROM pg_catalog.pg_control_system()")
[[ "$cluster_id" =~ ^[1-9][0-9]{0,19}$ ]] || exit 2
authority_port=${ADMISSION_AUTHORITY_PORT:?Independent authority port required}
[[ "$authority_port" =~ ^[0-9]+$ && "$authority_port" != 5432 ]] || exit 2
authority_cluster_id=$(sudo -u postgres psql -p "$authority_port" -X -qAt -v ON_ERROR_STOP=1 -d "$PGDATABASE" -c "SELECT system_identifier::text FROM pg_catalog.pg_control_system()")
[[ "$authority_cluster_id" =~ ^[1-9][0-9]{0,19}$ && "$authority_cluster_id" != "$cluster_id" ]] || exit 2
reader_password=$(password)
app_password=$(password)
identity_password=$(password)
floor_password=$(password)
sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d learnforge_ci <<SQL
CREATE ROLE learnforge_ci_admission_app LOGIN PASSWORD '$app_password' IN ROLE learnforge_app;
CREATE ROLE learnforge_ci_admission_identity LOGIN PASSWORD '$identity_password' IN ROLE learnforge_identity_backend;
SQL
query() { sudo -u postgres psql -p "$authority_port" -X -qAt -v ON_ERROR_STOP=1 -d "$PGDATABASE" -c "$1"; }
sudo -u postgres psql -p "$authority_port" -X -q -v ON_ERROR_STOP=1 -d "$PGDATABASE" <<SQL
CREATE ROLE learnforge_ci_deployment_reader LOGIN PASSWORD '$reader_password' IN ROLE learnforge_deployment_reader;
SELECT checkpoint_authority.advance('synthetic_admission',0,repeat('a',64));
INSERT INTO checkpoint_authority.deployments
VALUES ('synthetic_admission','synthetic_instance',1,'learnforge_ci','127.0.0.1/32',5432,'$cluster_id');
SQL
for statement in 'SELECT * FROM checkpoint_authority.deployments' 'DELETE FROM checkpoint_authority.deployments' 'UPDATE checkpoint_authority.deployments SET generation=2' 'SELECT checkpoint_authority.advance('"'synthetic_admission'"',1,repeat('"'b'"',64))'; do
    if query "SET ROLE learnforge_deployment_reader; $statement;" >/dev/null 2>&1; then
        echo 'Unexpected deployment reader permission' >&2
        exit 1
    fi
done
floor_port=${ADMISSION_FLOOR_PORT:?Independent floor port required}
[[ "$floor_port" =~ ^[0-9]+$ && "$floor_port" != 5432 && "$floor_port" != "$authority_port" ]] || exit 2
floor_cluster_id=$(sudo -u postgres psql -p "$floor_port" -X -qAt -v ON_ERROR_STOP=1 -d learnforge_floor_ci -c "SELECT system_identifier::text FROM pg_catalog.pg_control_system()")
[[ "$floor_cluster_id" =~ ^[1-9][0-9]{0,19}$ && "$floor_cluster_id" != "$cluster_id" && "$floor_cluster_id" != "$authority_cluster_id" ]] || exit 2
sudo -u postgres psql -p "$floor_port" -X -q -v ON_ERROR_STOP=1 -d learnforge_floor_ci <<SQL
CREATE ROLE learnforge_ci_floor LOGIN PASSWORD '$floor_password' IN ROLE learnforge_generation_floor_client;
INSERT INTO generation_floor.floors VALUES ('synthetic_admission',1);
DO \$\$
DECLARE original_tid tid;
BEGIN
    SELECT ctid INTO original_tid FROM generation_floor.floors WHERE database_id='synthetic_admission';
    IF generation_floor.accept('synthetic_admission',1) IS NOT TRUE THEN
        RAISE EXCEPTION 'Current generation rejected';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM generation_floor.floors WHERE database_id='synthetic_admission' AND ctid=original_tid) THEN
        RAISE EXCEPTION 'Unchanged generation was rewritten';
    END IF;
END;
\$\$;
SQL
export ADMISSION_FLOOR_URL="postgresql://learnforge_ci_floor:$floor_password@127.0.0.1:$floor_port/learnforge_floor_ci"
export ADMISSION_READER_URL="postgresql://learnforge_ci_deployment_reader:$reader_password@127.0.0.1:$authority_port/$PGDATABASE"
export ADMISSION_APP_URL="postgresql://learnforge_ci_admission_app:$app_password@127.0.0.1/learnforge_ci"
export ADMISSION_IDENTITY_URL="postgresql://learnforge_ci_admission_identity:$identity_password@127.0.0.1/learnforge_ci"
scratch_tls=$(mktemp -d)
trap 'rm -f "$scratch_tls/key.pem" "$scratch_tls/cert.pem"; rmdir "$scratch_tls"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout "$scratch_tls/key.pem" -out "$scratch_tls/cert.pem" -subj '/CN=localhost' -addext 'subjectAltName=IP:127.0.0.1' 2>/dev/null
export AUTHORITY_TEST_CERT="$scratch_tls/cert.pem"
export AUTHORITY_TEST_KEY="$scratch_tls/key.pem"
export NODE_EXTRA_CA_CERTS="$scratch_tls/cert.pem"
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { createAuthorityServer } from './server/authority-server.js';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createVerifiedPool } from './server/database-tls.js';
import { createPostgresGenerationFloor } from './server/generation-floor.js';
import { createDeploymentAuthorityHandler } from './server/deployment-authority.js';
import { admitDeployment, createDeploymentAdmission } from './server/deployment-admission.js';

const pool = connectionString => createVerifiedPool(connectionString, process.env.LEARNFORGE_TEST_DATABASE_CA_PATH, { spkiPins: process.env.LEARNFORGE_TEST_DATABASE_SPKI_PINS });
const reader = createVerifiedPool(process.env.ADMISSION_READER_URL, process.env.ADMISSION_AUTHORITY_CA_PATH, { spkiPins: process.env.ADMISSION_AUTHORITY_SPKI_PINS });
const appPool = pool(process.env.ADMISSION_APP_URL);
const identityPool = pool(process.env.ADMISSION_IDENTITY_URL);
const floorPool = createVerifiedPool(process.env.ADMISSION_FLOOR_URL, process.env.ADMISSION_FLOOR_CA_PATH, { spkiPins: process.env.ADMISSION_FLOOR_SPKI_PINS });
const generationFloor = createPostgresGenerationFloor(floorPool);
const databaseId = 'synthetic_admission';
const instanceId = 'synthetic_instance';
const token = randomBytes(32).toString('base64url');
const server = createAuthorityServer(createDeploymentAuthorityHandler({ reader, databaseId, instanceId, token }), { certPath: process.env.AUTHORITY_TEST_CERT, keyPath: process.env.AUTHORITY_TEST_KEY });
const admin = (sql, app = false) => execFileSync('sudo', ['-u', 'postgres', 'psql', '-p', app ? '5432' : process.env.ADMISSION_AUTHORITY_PORT, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', app ? 'learnforge_ci' : process.env.PGDATABASE, '-c', sql], { encoding: 'utf8' }).trim();
try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const endpoint = 'https://127.0.0.1:' + server.address().port + '/admission';
    const config = {
        url: endpoint, databaseId, instanceId, token,
        minimumGeneration: 1, appPool, identityPool, generationFloor,
    };
    const revalidate = createDeploymentAdmission(config);
    await revalidate();
    for (const [pool, kind] of [[appPool, 'app'], [identityPool, 'identity']]) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN READ ONLY');
            if (kind === 'app') {
                await assert.rejects(revalidate({ transaction: { client, kind } }), /connection or role mismatch/);
                await client.query('SET LOCAL ROLE learnforge_app');
            }
            assert.equal(await revalidate({ transaction: { client, kind } }), 1);
            await client.query('COMMIT');
        } finally {
            await client.query('ROLLBACK');
            client.release();
        }
    }
    for (const sql of ['SELECT * FROM generation_floor.floors', 'UPDATE generation_floor.floors SET generation=1', 'DELETE FROM generation_floor.floors', "INSERT INTO generation_floor.floors VALUES ('unauthorized',1)"]) {
        await assert.rejects(floorPool.query(sql), { code: '42501' });
    }
    await assert.rejects(generationFloor.accept('unregistered', 1), /rejected/);
    for (const connection of [appPool, identityPool]) {
        await assert.rejects(connection.query("SELECT system_identifier FROM pg_catalog.pg_control_system()"), { code: "42501" });
    }
    const originalCluster = admin("SELECT cluster_id FROM checkpoint_authority.deployments WHERE database_id=\x27synthetic_admission\x27");
    admin("UPDATE checkpoint_authority.deployments SET cluster_id=\x271\x27 WHERE database_id=\x27synthetic_admission\x27");
    try {
        await assert.rejects(admitDeployment(config), /unavailable/);
    } finally {
        admin("UPDATE checkpoint_authority.deployments SET cluster_id=\x27" + originalCluster + "\x27 WHERE database_id=\x27synthetic_admission\x27");
    }
    await admitDeployment(config);
    for (const privilege of ['BYPASSRLS', 'CREATEDB', 'CREATEROLE', 'REPLICATION', 'SUPERUSER']) {
        admin(`ALTER ROLE learnforge_ci_admission_app ${privilege}`, true);
        try {
            await assert.rejects(admitDeployment(config), /role mismatch/);
        } finally {
            admin(`ALTER ROLE learnforge_ci_admission_app NO${privilege}`, true);
        }
    }
    admin('GRANT learnforge_identity_backend TO learnforge_ci_admission_app', true);
    try {
        await assert.rejects(admitDeployment(config), /role mismatch/);
    } finally {
        admin('REVOKE learnforge_identity_backend FROM learnforge_ci_admission_app', true);
    }
    await admitDeployment(config);
    await assert.rejects(admitDeployment({ ...config, instanceId: 'other' }), /unavailable/);
    await assert.rejects(admitDeployment({ ...config, minimumGeneration: 2 }), /denied/);
    assert.equal(admin("SELECT checkpoint_authority.advance('synthetic_admission',1,repeat('b',64))"), 't');
    await assert.rejects(admitDeployment(config), /unavailable/);
    admin("UPDATE checkpoint_authority.deployments SET generation=2 WHERE database_id='synthetic_admission'");
    await admitDeployment({ ...config, minimumGeneration: 2 });
    assert.equal(await revalidate(), 2);
    admin("UPDATE checkpoint_authority.checkpoints SET generation=1 WHERE database_id='synthetic_admission'");
    admin("UPDATE checkpoint_authority.deployments SET generation=1 WHERE database_id='synthetic_admission'");
    try {
        await assert.rejects(createDeploymentAdmission(config)(), /Generation floor rejected/);
    } finally {
        admin("UPDATE checkpoint_authority.checkpoints SET generation=2 WHERE database_id='synthetic_admission'");
        admin("UPDATE checkpoint_authority.deployments SET generation=2 WHERE database_id='synthetic_admission'");
    }
    assert.equal(await createDeploymentAdmission(config)(), 2);
    await assert.rejects(generationFloor.accept(databaseId, 1), /rejected/);
    admin("DELETE FROM checkpoint_authority.deployments WHERE database_id='synthetic_admission'");
    await assert.rejects(revalidate(), /unavailable/);
} finally {
    await new Promise(resolve => server.close(resolve));
    await Promise.all([reader.end(), appPool.end(), identityPool.end(), floorPool.end()]);
}
JS
# Recreate the pre-upgrade view/table shape in the disposable authority database,
# and ensure old registrations disappear until a trusted operator re-enrolls them.
query "DROP VIEW checkpoint_authority.current_deployments; ALTER TABLE checkpoint_authority.deployments DROP COLUMN cluster_id; CREATE VIEW checkpoint_authority.current_deployments AS SELECT d.* FROM checkpoint_authority.deployments d JOIN checkpoint_authority.checkpoints c USING (database_id, generation); GRANT SELECT ON checkpoint_authority.current_deployments TO learnforge_deployment_reader;"
query "INSERT INTO checkpoint_authority.deployments VALUES ('synthetic_admission','synthetic_instance',2,'learnforge_ci','127.0.0.1/32',5432);"
[[ "$(query "SET ROLE learnforge_deployment_reader; SELECT count(*) FROM checkpoint_authority.current_deployments WHERE database_id='synthetic_admission';")" == 1 ]]
sudo -u postgres psql -p "$authority_port" -X -q -v ON_ERROR_STOP=1 -d "$PGDATABASE" < server/deployment-authority-cluster-upgrade.sql
[[ "$(query "SET ROLE learnforge_deployment_reader; SELECT count(*) FROM checkpoint_authority.current_deployments WHERE database_id='synthetic_admission';")" == 0 ]]
query "UPDATE checkpoint_authority.deployments SET cluster_id='$cluster_id' WHERE database_id='synthetic_admission';"
[[ "$(query "SET ROLE learnforge_deployment_reader; SELECT cluster_id FROM checkpoint_authority.current_deployments WHERE database_id='synthetic_admission';")" == "$cluster_id" ]]
echo 'Deployment authority PostgreSQL and HTTPS integration passed'
