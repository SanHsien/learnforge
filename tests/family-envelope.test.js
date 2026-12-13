import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createFamilyEnvelope } from '../server/family-envelope.js';

const scope = { householdId: '10000000-0000-0000-0000-000000000001',
    learnerId: '20000000-0000-0000-0000-000000000001',
    subjectId: '30000000-0000-0000-0000-000000000001', revision: 1 };
const payload = { subject: { name: 'synthetic' }, attempts: [] };

function fakeKms() {
    const keys = new Map();
    let version = 1;
    return {
        rotate() { version += 1; },
        async wrapKey({ householdId, context, key }) {
            const keyId = householdId + ':' + version;
            if (!keys.has(keyId)) keys.set(keyId, randomBytes(32));
            const nonce = randomBytes(12);
            const cipher = createCipheriv('aes-256-gcm', keys.get(keyId), nonce);
            cipher.setAAD(context);
            const data = Buffer.concat([cipher.update(key), cipher.final()]);
            return { keyId, wrappedKey: Buffer.concat([nonce, cipher.getAuthTag(), data]) };
        },
        async unwrapKey({ householdId, context, keyId, wrappedKey }) {
            if (!keyId.startsWith(householdId + ':') || !keys.has(keyId)) throw new Error('Unknown family key');
            const cipher = createDecipheriv('aes-256-gcm', keys.get(keyId), wrappedKey.subarray(0, 12));
            cipher.setAAD(context);
            cipher.setAuthTag(wrappedKey.subarray(12, 28));
            return Buffer.concat([cipher.update(wrappedKey.subarray(28)), cipher.final()]);
        },
    };
}

test('family envelope encrypts and restores; rotation preserves content', async () => {
    const kms = fakeKms();
    const encryption = createFamilyEnvelope(kms);
    const first = await encryption.encrypt(scope, payload);
    assert.deepEqual(await encryption.decrypt(scope, first), payload);
    assert.notEqual((await encryption.encrypt(scope, payload)).ciphertext, first.ciphertext);
    kms.rotate();
    const { rotate } = encryption;
    const rotated = await rotate(scope, first);
    assert.notEqual(rotated.keyId, first.keyId);
    assert.notEqual(rotated.ciphertext, first.ciphertext);
    assert.deepEqual(await encryption.decrypt(scope, rotated), payload);
    assert.deepEqual(await encryption.decrypt(scope, first), payload);
});

test('rejects scope substitution, malformed envelopes, tampering and unavailable KMS', async () => {
    const encryption = createFamilyEnvelope(fakeKms());
    const envelope = await encryption.encrypt(scope, payload);
    for (const changed of [
        { ...scope, householdId: '10000000-0000-0000-0000-000000000002' },
        { ...scope, learnerId: '20000000-0000-0000-0000-000000000002' },
        { ...scope, subjectId: '30000000-0000-0000-0000-000000000002' },
        { ...scope, revision: 2 },
    ]) await assert.rejects(encryption.decrypt(changed, envelope));
    for (const field of ['ciphertext', 'tag', 'nonce', 'wrappedKey']) {
        const bytes = Buffer.from(envelope[field], 'base64');
        bytes[0] ^= 1;
        await assert.rejects(encryption.decrypt(scope, { ...envelope, [field]: bytes.toString('base64') }));
    }
    await assert.rejects(encryption.decrypt(scope, { ...envelope, version: 2 }));
    await assert.rejects(encryption.decrypt(scope, { ...envelope, tag: 'bad' }));
    await assert.rejects(createFamilyEnvelope(fakeKms()).decrypt(scope, envelope));
});


test('rotation cannot redirect authenticated data to a mutated caller scope', async () => {
    const kms = fakeKms();
    const encryption = createFamilyEnvelope(kms);
    const mutableScope = { ...scope };
    const envelope = await encryption.encrypt(mutableScope, payload);
    const rotation = encryption.rotate(mutableScope, envelope);
    mutableScope.householdId = '10000000-0000-0000-0000-000000000002';
    mutableScope.revision = 2;
    const rotated = await rotation;
    assert.deepEqual(await encryption.decrypt(scope, rotated), payload);
    await assert.rejects(encryption.decrypt(mutableScope, rotated));
});
