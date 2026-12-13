import test from 'node:test';
import assert from 'node:assert/strict';
import { readRestoreCheckpoint } from '../server/restore-authority.js';

const fingerprint = 'a'.repeat(64);
const config = { url: 'https://authority.example/checkpoint', databaseId: 'test-db', token: 'synthetic' };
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
    for (const overrides of [{ nonce: 'old' }, { databaseId: 'other' }, { fingerprint: 'bad' }, { generation: 0 }]) {
        await assert.rejects(readRestoreCheckpoint({ ...config, fetcher: async (_, options) => response(options, overrides) }), /Invalid checkpoint authority response/);
    }
});

test('rejects insecure endpoint and unavailable authority', async () => {
    await assert.rejects(readRestoreCheckpoint({ ...config, url: 'http://authority.example', fetcher: async () => assert.fail() }), /Invalid checkpoint authority URL/);
    await assert.rejects(readRestoreCheckpoint({ ...config, fetcher: async () => new Response(null, { status: 503 }) }), /unavailable/);
});
