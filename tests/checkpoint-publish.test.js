import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { publishCheckpoint } from '../server/publish-restore-checkpoint.js';
import { createCheckpointStore } from '../server/checkpoint-store.js';

const fingerprint = 'a'.repeat(64);
function fixture() {
    let record;
    const store = createCheckpointStore({
        async read() { return record; },
        async compareAndSet(id, expected, next) {
            assert.equal(id, 'source');
            if ((record?.generation ?? 0) !== expected) return false;
            record = next;
            return true;
        },
    });
    const publish = (value, expectedGeneration = '0') => publishCheckpoint({
        store, databaseId: 'source', expectedGeneration,
        input: Readable.from([Buffer.from(value)]),
    });
    return { store, publish };
}

test('publishes a bounded source fingerprint and rejects stale generation', async () => {
    const { store, publish } = fixture();
    assert.deepEqual(await publish(fingerprint + '\n'), { generation: 1, fingerprint });
    await assert.rejects(publish('b'.repeat(64)), /conflict/);
    assert.deepEqual(await store.read('source'), { generation: 1, fingerprint });
    assert.equal((await publish('b'.repeat(64), '1')).generation, 2);
});

test('rejects malformed or oversized input and noncanonical generations', async () => {
    const { publish } = fixture();
    for (const input of ['', 'A'.repeat(64), fingerprint + '\r', fingerprint + '\n\n', fingerprint + 'x', 'a'.repeat(1024)]) {
        await assert.rejects(publish(input), /Invalid checkpoint input/);
    }
    for (const generation of ['', '-1', '01', '1.0', '1e2', '9007199254740991']) {
        await assert.rejects(publish(fingerprint, generation), /expected/i);
    }
    assert.equal((await publish(fingerprint)).generation, 1);
});
