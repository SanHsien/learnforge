import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createCheckpointHandler } from '../server/checkpoint-http.js';
import { createPostgresCheckpointStore } from '../server/checkpoint-postgres.js';
import { readRestoreCheckpoint } from '../server/restore-authority.js';

const databaseId = 'synthetic-db';
const token = 'a'.repeat(43);
const fingerprint = 'b'.repeat(64);

test('loopback checkpoint API authenticates, scopes and validates real HTTP requests', async t => {
    let reads = 0;
    let offline = false;
    const reader = { async query(sql, args) {
        reads++;
        assert.match(sql, /WHERE database_id = \$1/);
        assert.deepEqual(args, [databaseId]);
        if (offline) throw new Error('synthetic outage');
        return { rows: [{ generation: '3', fingerprint }] };
    } };
    const server = createServer(createCheckpointHandler({
        store: createPostgresCheckpointStore({ reader }), databaseId, token,
    }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/checkpoint';
    const valid = { databaseId, nonce: 'c'.repeat(64) };
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const post = (body, overrides = {}) => fetch(endpoint, {
        method: 'POST', headers, body: JSON.stringify(body), ...overrides,
    });

    assert.equal((await post(valid, { headers: { ...headers, authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await post({ ...valid, databaseId: 'other-db' })).status, 403);
    assert.equal((await post({ ...valid, nonce: 'bad' })).status, 400);
    assert.equal((await post({ ...valid, extra: true })).status, 400);
    assert.equal((await post(valid, { body: '{' })).status, 400);
    assert.equal((await post(valid, { body: 'x'.repeat(513) })).status, 413);
    assert.equal((await fetch(endpoint)).status, 405);
    assert.equal(reads, 0);

    const response = await post(valid);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { ...valid, fingerprint, generation: 3 });
    const result = await readRestoreCheckpoint({
        url: 'https://authority.example/checkpoint', databaseId, token, minimumGeneration: 3,
        // Exercise the actual loopback HTTP handler behind a simulated TLS boundary.
        fetcher: (_, options) => fetch(endpoint, options),
    });
    assert.deepEqual(result, { fingerprint, generation: 3 });
    offline = true;
    assert.equal((await post(valid)).status, 503);
    assert.equal(reads, 3);
});

test('checkpoint service rejects weak or malformed configuration', () => {
    for (const options of [{ token: 'short' }, { databaseId: '../other' }, { store: {} }]) {
        assert.throws(() => createCheckpointHandler({
            store: { read() {} }, databaseId, token, ...options,
        }), /Invalid checkpoint service configuration/);
    }
});
