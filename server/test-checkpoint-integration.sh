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
export LEARNFORGE_CHECKPOINT_DATABASE_ID=synthetic_node
export LEARNFORGE_SOURCE_QUIESCED=yes
export LEARNFORGE_CHECKPOINT_EXPECTED_GENERATION=0
fingerprint=$(printf 'a%.0s' {1..64})
[[ $(printf '%s\n' "$fingerprint" | node server/publish-restore-checkpoint.js) == 1 ]]
if printf '%s\n' "$fingerprint" | node server/publish-restore-checkpoint.js; then
    echo 'Unexpected stale generation publication' >&2
    exit 1
fi
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createCheckpointHandler } from './server/checkpoint-http.js';
import { createPostgresCheckpointStore } from './server/checkpoint-postgres.js';
const reader = new pg.Pool({ connectionString: process.env.LEARNFORGE_CHECKPOINT_READER_DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
const databaseId = process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID;
const token = randomBytes(32).toString('base64url');
const nonce = randomBytes(32).toString('hex');
const server = createServer(createCheckpointHandler({ store: createPostgresCheckpointStore({ reader }), databaseId, token }));
try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const url = `http://127.0.0.1:${server.address().port}/checkpoint`;
    const response = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ databaseId, nonce }), signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { databaseId, nonce, generation: 1, fingerprint: 'a'.repeat(64) });
} finally {
    await new Promise(resolve => server.close(resolve));
    await reader.end();
}
JS
echo 'Checkpoint publisher and HTTP reader integration passed'
