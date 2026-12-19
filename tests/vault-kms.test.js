import test from 'node:test';
import assert from 'node:assert/strict';
import { createVaultKms } from '../server/vault-kms.js';
import { createFamilyEnvelope } from '../server/family-envelope.js';

const householdId = '10000000-0000-4000-8000-000000000001';
const otherHousehold = '10000000-0000-4000-8000-000000000002';
const scope = {
    householdId,
    learnerId: '20000000-0000-4000-8000-000000000001',
    subjectId: '30000000-0000-4000-8000-000000000001',
    revision: 1,
};
const context = Buffer.from(JSON.stringify(['learnforge-scope-v1', householdId, scope.learnerId, scope.subjectId, 1]));
const name = 'learnforge-' + householdId;
const key = Buffer.alloc(32, 7);

test('Vault adapter binds the household and context to both operations', async () => {
    const calls = [];
    const kms = createVaultKms({ url: 'https://vault.example', token: 'synthetic', fetchImpl: async (url, options) => {
        const body = JSON.parse(options.body);
        calls.push({ url: url.href, options, body });
        const data = url.pathname.includes('/encrypt/') ? { ciphertext: 'vault:v2:YWJj' } : { plaintext: key.toString('base64') };
        return { ok: true, json: async () => ({ data }) };
    } });
    const result = await kms.wrapKey({ householdId, context, key });
    assert.equal(result.keyId, name);
    assert.deepEqual(await kms.unwrapKey({ householdId, context, ...result }), key);
    assert.deepEqual(calls.map(call => call.url), [
        'https://vault.example/v1/transit/encrypt/' + name,
        'https://vault.example/v1/transit/decrypt/' + name,
    ]);
    for (const call of calls) {
        assert.equal(call.body.context, context.toString('base64'));
        assert.equal(call.options.redirect, 'error');
        assert.equal(call.options.headers['X-Vault-Token'], 'synthetic');
        assert.ok(call.options.signal instanceof AbortSignal);
    }
    await assert.rejects(kms.unwrapKey({ householdId, context, ...result, keyId: 'learnforge-' + otherHousehold }), /identifier/);
    await assert.rejects(kms.wrapKey({ householdId: otherHousehold, context, key }), /context/);
    assert.equal(calls.length, 2);
});

test('Vault adapter fails closed on configuration, transport and invalid responses', async () => {
    assert.throws(() => createVaultKms({ url: 'http://vault.example', token: 'synthetic' }), /HTTPS/);
    assert.throws(() => createVaultKms({ url: 'https://vault.example', token: '' }), /token/);
    const failed = createVaultKms({ url: 'https://vault.example', token: 'synthetic', fetchImpl: async () => {
        throw new Error('private provider details');
    } });
    await assert.rejects(failed.wrapKey({ householdId, context, key }), { message: 'Vault key operation failed' });
    const invalid = createVaultKms({ url: 'https://vault.example', token: 'synthetic', fetchImpl: async () => ({
        ok: true, json: async () => ({ data: { plaintext: 'invalid', ciphertext: 'invalid' } }),
    }) });
    await assert.rejects(invalid.wrapKey({ householdId, context, key }), /ciphertext/);
    await assert.rejects(invalid.unwrapKey({ householdId, context, keyId: name, wrappedKey: Buffer.from('vault:v1:YWJj') }), /data key/);
});

test('family envelope integrates with Vault transport and rejects cross-family ciphertext', async () => {
    let saved;
    const kms = createVaultKms({ url: 'https://vault.example', token: 'synthetic', fetchImpl: async (url, options) => {
        const body = JSON.parse(options.body);
        if (url.pathname.includes('/encrypt/')) {
            saved = body;
            return { ok: true, json: async () => ({ data: { ciphertext: 'vault:v1:YWJj' } }) };
        }
        assert.equal(body.context, saved.context);
        return { ok: true, json: async () => ({ data: { plaintext: saved.plaintext } }) };
    } });
    const service = createFamilyEnvelope(kms);
    const payload = { notes: ['private synthetic fixture'] };
    const envelope = await service.encrypt(scope, payload);
    assert.deepEqual(await service.decrypt(scope, envelope), payload);
    await assert.rejects(service.decrypt({ ...scope, householdId: otherHousehold }, envelope), /identifier/);
});
