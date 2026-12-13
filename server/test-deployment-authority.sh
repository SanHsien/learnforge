#!/usr/bin/env bash
set -euo pipefail
# Disposable CI authority and application databases only.
[[ "${PGDATABASE:-}" == learnforge_checkpoint_ci ]] || exit 2
password() { node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'; }
reader_password=$(password)
app_password=$(password)
identity_password=$(password)
query() { sudo -u postgres psql -X -qAt -v ON_ERROR_STOP=1 -d "$PGDATABASE" -c "$1"; }
sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d "$PGDATABASE" <<SQL
CREATE ROLE learnforge_ci_deployment_reader LOGIN PASSWORD '$reader_password' IN ROLE learnforge_deployment_reader;
CREATE ROLE learnforge_ci_admission_app LOGIN PASSWORD '$app_password' IN ROLE learnforge_app;
CREATE ROLE learnforge_ci_admission_identity LOGIN PASSWORD '$identity_password' IN ROLE learnforge_identity_backend;
SELECT checkpoint_authority.advance('synthetic_admission',0,repeat('a',64));
INSERT INTO checkpoint_authority.deployments
VALUES ('synthetic_admission','synthetic_instance',1,'learnforge_ci','127.0.0.1/32',5432);
SQL
for statement in 'SELECT * FROM checkpoint_authority.deployments' 'DELETE FROM checkpoint_authority.deployments' 'UPDATE checkpoint_authority.deployments SET generation=2' 'SELECT checkpoint_authority.advance('"'synthetic_admission'"',1,repeat('"'b'"',64))'; do
    if query "SET ROLE learnforge_deployment_reader; $statement;" >/dev/null 2>&1; then
        echo 'Unexpected deployment reader permission' >&2
        exit 1
    fi
done
export ADMISSION_READER_URL="postgresql://learnforge_ci_deployment_reader:$reader_password@127.0.0.1/$PGDATABASE"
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
import pg from 'pg';
import { createDeploymentAuthorityHandler } from './server/deployment-authority.js';
import { admitDeployment } from './server/deployment-admission.js';

const pool = connectionString => new pg.Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
const reader = pool(process.env.ADMISSION_READER_URL);
const appPool = pool(process.env.ADMISSION_APP_URL);
const identityPool = pool(process.env.ADMISSION_IDENTITY_URL);
const databaseId = 'synthetic_admission';
const instanceId = 'synthetic_instance';
const token = randomBytes(32).toString('base64url');
const server = createAuthorityServer(createDeploymentAuthorityHandler({ reader, databaseId, instanceId, token }), { certPath: process.env.AUTHORITY_TEST_CERT, keyPath: process.env.AUTHORITY_TEST_KEY });
const admin = sql => execFileSync('sudo', ['-u', 'postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', process.env.PGDATABASE, '-c', sql], { encoding: 'utf8' }).trim();
try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const endpoint = 'https://127.0.0.1:' + server.address().port + '/admission';
    const config = {
        url: endpoint, databaseId, instanceId, token,
        minimumGeneration: 1, appPool, identityPool,
    };
    await admitDeployment(config);
    for (const privilege of ['BYPASSRLS', 'CREATEDB', 'CREATEROLE', 'REPLICATION', 'SUPERUSER']) {
        admin(`ALTER ROLE learnforge_ci_admission_app ${privilege}`);
        try {
            await assert.rejects(admitDeployment(config), /role mismatch/);
        } finally {
            admin(`ALTER ROLE learnforge_ci_admission_app NO${privilege}`);
        }
    }
    admin('GRANT learnforge_identity_backend TO learnforge_ci_admission_app');
    try {
        await assert.rejects(admitDeployment(config), /role mismatch/);
    } finally {
        admin('REVOKE learnforge_identity_backend FROM learnforge_ci_admission_app');
    }
    await admitDeployment(config);
    await assert.rejects(admitDeployment({ ...config, instanceId: 'other' }), /unavailable/);
    await assert.rejects(admitDeployment({ ...config, minimumGeneration: 2 }), /denied/);
    assert.equal(admin("SELECT checkpoint_authority.advance('synthetic_admission',1,repeat('b',64))"), 't');
    await assert.rejects(admitDeployment(config), /unavailable/);
    admin("UPDATE checkpoint_authority.deployments SET generation=2 WHERE database_id='synthetic_admission'");
    await admitDeployment({ ...config, minimumGeneration: 2 });
    admin("DELETE FROM checkpoint_authority.deployments WHERE database_id='synthetic_admission'");
    await assert.rejects(admitDeployment(config), /unavailable/);
} finally {
    await new Promise(resolve => server.close(resolve));
    await Promise.all([reader.end(), appPool.end(), identityPool.end()]);
}
JS
echo 'Deployment authority PostgreSQL and HTTPS integration passed'
