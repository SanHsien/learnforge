#!/usr/bin/env bash
set -euo pipefail
# Disposable CI authority only. Generate credentials for restricted test logins.
[[ "${PGDATABASE:-}" == learnforge_checkpoint_ci ]] || exit 2
writer_password=$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
reader_password=$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d "$PGDATABASE" <<SQL
CREATE ROLE learnforge_ci_checkpoint_writer LOGIN PASSWORD '$writer_password' IN ROLE learnforge_checkpoint_writer;
CREATE ROLE learnforge_ci_checkpoint_reader LOGIN PASSWORD '$reader_password' IN ROLE learnforge_checkpoint_reader;
SQL
export LEARNFORGE_CHECKPOINT_WRITER_DATABASE_URL="postgresql://learnforge_ci_checkpoint_writer:$writer_password@127.0.0.1/$PGDATABASE"
export LEARNFORGE_CHECKPOINT_READER_DATABASE_URL="postgresql://learnforge_ci_checkpoint_reader:$reader_password@127.0.0.1/$PGDATABASE"
export LEARNFORGE_CHECKPOINT_WRITER_DATABASE_CA_PATH="${LEARNFORGE_TEST_DATABASE_CA_PATH:?}"
export LEARNFORGE_CHECKPOINT_READER_DATABASE_CA_PATH="$LEARNFORGE_TEST_DATABASE_CA_PATH"
export LEARNFORGE_CHECKPOINT_WRITER_DATABASE_SPKI_PINS="${LEARNFORGE_TEST_DATABASE_SPKI_PINS:?}"
export LEARNFORGE_CHECKPOINT_DATABASE_ID=synthetic_node
export LEARNFORGE_SOURCE_QUIESCED=yes
export LEARNFORGE_CHECKPOINT_EXPECTED_GENERATION=0
fingerprint=$(printf 'a%.0s' {1..64})
[[ $(printf '%s\n' "$fingerprint" | node server/publish-restore-checkpoint.js) == 1 ]]
if printf '%s\n' "$fingerprint" | node server/publish-restore-checkpoint.js; then
    echo 'Unexpected stale generation publication' >&2
    exit 1
fi
scratch_tls=$(mktemp -d)
trap 'rm -f "$scratch_tls/key.pem" "$scratch_tls/cert.pem"; rmdir "$scratch_tls"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout "$scratch_tls/key.pem" -out "$scratch_tls/cert.pem" -subj '/CN=synthetic-authority' -addext 'subjectAltName=IP:127.0.0.1' 2>/dev/null
export AUTHORITY_TEST_CERT="$scratch_tls/cert.pem"
export AUTHORITY_TEST_KEY="$scratch_tls/key.pem"
export NODE_EXTRA_CA_CERTS="$scratch_tls/cert.pem"
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { createAuthorityServer } from './server/authority-server.js';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createVerifiedPool } from './server/database-tls.js';
import { readRestoreCheckpoint } from './server/restore-authority.js';
import { createCheckpointHandler } from './server/checkpoint-http.js';
import { createPostgresCheckpointStore } from './server/checkpoint-postgres.js';
const readerUrl = process.env.LEARNFORGE_CHECKPOINT_READER_DATABASE_URL;
const ca = process.env.LEARNFORGE_CHECKPOINT_READER_DATABASE_CA_PATH;
const pins = process.env.LEARNFORGE_TEST_DATABASE_SPKI_PINS;
const options = { spkiPins: pins };
const reader = createVerifiedPool(readerUrl, ca, options);
const wrongPin = createVerifiedPool(readerUrl, ca, { spkiPins: '0'.repeat(64) });
const rotating = createVerifiedPool(readerUrl, ca, { spkiPins: '0'.repeat(64) + ',' + pins });
const wrongHost = createVerifiedPool(readerUrl.replace('@127.0.0.1/', '@localhost/'), ca, options);
const wrongCa = createVerifiedPool(readerUrl, process.env.AUTHORITY_TEST_CERT, options);
try {
    const result = await reader.query('SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()');
    assert.equal(result.rows[0].ssl, true);
    await assert.rejects(wrongHost.query('SELECT 1'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    await assert.rejects(wrongCa.query('SELECT 1'), error => ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(error.code));
    await assert.rejects(wrongPin.query('SELECT 1'), /Database TLS public key pin mismatch/);
    await rotating.query('SELECT 1');
    assert.throws(() => createVerifiedPool(readerUrl, ca), /trusted database SPKI/);
    for (const invalid of ['', 'a'.repeat(63), pins + '\n', pins + ',bad', [pins, pins, pins].join(',')]) {
        assert.throws(() => createVerifiedPool(readerUrl, ca, { spkiPins: invalid }), /trusted database SPKI/);
    }
    for (const query of ['sslmode=disable', 'ssl=no-verify', 'host=localhost', 'sslrootcert=other.pem']) {
        assert.throws(() => createVerifiedPool(`${readerUrl}?${query}`, ca, options), /query parameters are forbidden/);
    }
} finally {
    await Promise.all([wrongHost.end(), wrongCa.end(), wrongPin.end(), rotating.end()]);
}
const databaseId = process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID;
const token = randomBytes(32).toString('base64url');
const nonce = randomBytes(32).toString('hex');
const server = createAuthorityServer(createCheckpointHandler({ store: createPostgresCheckpointStore({ reader }), databaseId, token }), { certPath: process.env.AUTHORITY_TEST_CERT, keyPath: process.env.AUTHORITY_TEST_KEY });
try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const url = `https://127.0.0.1:${server.address().port}/checkpoint`;
    const response = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ databaseId, nonce }), signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    const untrustedEnv = { ...process.env };
    delete untrustedEnv.NODE_EXTRA_CA_CERTS;
    await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        await assert.rejects(fetch(process.argv[1]), error => error.cause?.code === 'DEPTH_ZERO_SELF_SIGNED_CERT');
    `, url], { env: untrustedEnv, timeout: 10000 });
    await assert.rejects(fetch(url.replace('127.0.0.1', 'localhost')), error => error.cause?.code === 'ERR_TLS_CERT_ALTNAME_INVALID');
    assert.deepEqual(await readRestoreCheckpoint({ url, databaseId, token, minimumGeneration: 1 }), { generation: 1, fingerprint: 'a'.repeat(64) });
    await assert.rejects(readRestoreCheckpoint({ url, databaseId, token, minimumGeneration: 2 }), /Invalid checkpoint authority response/);
    assert.deepEqual(await response.json(), { databaseId, nonce, generation: 1, fingerprint: 'a'.repeat(64) });
} finally {
    await new Promise(resolve => server.close(resolve));
    await reader.end();
}
JS
echo 'Checkpoint publisher and HTTPS reader integration passed'
