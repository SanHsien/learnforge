import test from 'node:test';
import assert from 'node:assert/strict';
import { readRestoreCheckpoint } from '../server/restore-authority.js';

const fingerprint = 'a'.repeat(64);
const config = { url: 'https://authority.example/checkpoint', databaseId: 'test-db', token: 'synthetic', minimumGeneration: 3 };
const response = (options, overrides = {}) => new Response(JSON.stringify({ ...JSON.parse(options.body), fingerprint, generation: 3, ...overrides }));

test('reads current checkpoint bound to database and request nonce', async () => {
    const result = await readRestoreCheckpoint({ ...config, fetcher: async (url, options) => {
        assert.equal(url.protocol, 'https:');
        assert.equal(options.redirect, 'error');
        assert.equal(options.cache, 'no-store');
        return response(options);
    } });
    assert.deepEqual(result, { fingerprint, generation: 3 });
});

test('rejects stale nonce, wrong database, malformed fingerprint and generation', async () => {
    for (const overrides of [{ nonce: 'old' }, { databaseId: 'other' }, { fingerprint: 'bad' }, { fingerprint: [fingerprint] }, { generation: 0 }, { generation: 2 }]) {
        await assert.rejects(readRestoreCheckpoint({ ...config, fetcher: async (_, options) => response(options, overrides) }), /Invalid checkpoint authority response/);
    }
});

test('rejects insecure endpoint and unavailable authority', async () => {
    await assert.rejects(readRestoreCheckpoint({ ...config, url: 'http://authority.example', fetcher: async () => assert.fail() }), /Invalid checkpoint authority URL/);
    await assert.rejects(readRestoreCheckpoint({ ...config, fetcher: async () => new Response(null, { status: 503 }) }), /unavailable/);
});

test('requires a trusted generation floor before network access', async () => {
    for (const minimumGeneration of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(readRestoreCheckpoint({ ...config, minimumGeneration, fetcher: async () => assert.fail() }), /generation floor/);
    }
});

test('requires an explicit database identifier before contacting authority', async () => {
    let called = false;
    for (const databaseId of [undefined, null, ['test-db']]) {
        await assert.rejects(readRestoreCheckpoint({...config, databaseId, fetcher: async () => {
            called = true;
        }}), /Invalid checkpoint authority configuration/);
    }
    assert.equal(called, false);
});
