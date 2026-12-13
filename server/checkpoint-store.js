// The adapter must use independently administered, durable, linearizable storage.
// compareAndSet returns true only when the expected generation matches atomically.
export function createCheckpointStore(adapter) {
    if (typeof adapter?.read !== 'function' || typeof adapter?.compareAndSet !== 'function') {
        throw new TypeError('A checkpoint storage adapter is required');
    }
    function validateId(databaseId) {
        if (typeof databaseId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(databaseId)) {
            throw new Error('Invalid checkpoint database ID');
        }
    }
    function validateRecord(record) {
        if (!record || !Number.isSafeInteger(record.generation) || record.generation < 1 ||
            typeof record.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(record.fingerprint)) {
            throw new Error('Invalid stored checkpoint');
        }
        return { generation: record.generation, fingerprint: record.fingerprint };
    }
    return {
        async read(databaseId) {
            validateId(databaseId);
            return validateRecord(await adapter.read(databaseId));
        },
        async advance(databaseId, expectedGeneration, fingerprint) {
            validateId(databaseId);
            if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0 || expectedGeneration >= Number.MAX_SAFE_INTEGER) {
                throw new Error('Invalid expected checkpoint generation');
            }
            const next = validateRecord({ generation: expectedGeneration + 1, fingerprint });
            if (await adapter.compareAndSet(databaseId, expectedGeneration, next) !== true) {
                throw new Error('Checkpoint generation conflict');
            }
            return next;
        },
    };
}
