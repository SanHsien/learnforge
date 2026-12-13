import test from 'node:test';
import assert from 'node:assert/strict';
import { createCheckpointStore } from '../server/checkpoint-store.js';

const a = 'a'.repeat(64);
const b = 'b'.repeat(64);
function fixture() {
    const records = new Map();
    const adapter = {
        async read(id) { return records.get(id); },
        async compareAndSet(id, expected, next) {
            if ((records.get(id)?.generation ?? 0) !== expected) return false;
            records.set(id, { ...next });
            return true;
        },
    };
    return createCheckpointStore(adapter);
}

test('initializes once and advances monotonically per database', async () => {
    const store = fixture();
    await assert.rejects(store.read('db'), /Invalid stored checkpoint/);
    assert.deepEqual(await store.advance('db', 0, a), { generation: 1, fingerprint: a });
    await assert.rejects(store.advance('db', 0, b), /conflict/);
    assert.deepEqual(await store.advance('db', 1, b), { generation: 2, fingerprint: b });
    await store.advance('other', 0, a);
    assert.deepEqual(await store.read('db'), { generation: 2, fingerprint: b });
    assert.deepEqual(await store.read('other'), { generation: 1, fingerprint: a });
});

test('only one concurrent update for the same generation succeeds', async () => {
    const store = fixture();
    await store.advance('db', 0, a);
    const results = await Promise.allSettled([store.advance('db', 1, a), store.advance('db', 1, b)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter(result => result.status === 'rejected').length, 1);
    assert.equal((await store.read('db')).generation, 2);
});

test('rejects malformed inputs and fails closed on storage errors', async () => {
    const store = fixture();
    await assert.rejects(store.advance('bad/id', 0, a), /database ID/);
    await assert.rejects(store.advance('db', -1, a), /expected/);
    await assert.rejects(store.advance('db', Number.MAX_SAFE_INTEGER, a), /expected/);
    await assert.rejects(store.advance('db', 0, 'bad'), /Invalid stored checkpoint/);
    const unavailable = createCheckpointStore({ read: async () => { throw new Error('offline'); }, compareAndSet: async () => { throw new Error('offline'); } });
    await assert.rejects(unavailable.read('db'), /offline/);
    await assert.rejects(unavailable.advance('db', 0, a), /offline/);
});
