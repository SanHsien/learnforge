import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { exerciseEncryptedRestore } from './vault-restore-check.mjs';
import { createVaultKms } from './vault-kms.js';
import { createFamilyEnvelope } from './family-envelope.js';

const url = process.env.LEARNFORGE_TEST_VAULT_URL;
const operator = process.env.LEARNFORGE_TEST_VAULT_OPERATOR_TOKEN;
assert.ok(url && operator, 'An isolated test Vault and operator token are required');
const base = new URL(url);
assert.equal(base.protocol, 'https:');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Only loopback test Vault is permitted');
const householdId = randomUUID();
const name = 'learnforge-' + householdId;
const policy = 'learnforge-test-' + householdId;
const scope = { householdId, learnerId: randomUUID(), subjectId: randomUUID(), revision: 1 };
const payload = { notes: ['synthetic-vault-restore-' + randomUUID()] };

async function request(token, method, path, body, expected = 200) {
    const response = await fetch(new URL('/v1/' + path, base), {
        method, redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'X-Vault-Token': token, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.ok([expected].flat().includes(response.status), method + ' ' + path + ': HTTP ' + response.status);
    return response.status === 200 ? response.json() : undefined;
}

let appToken;
let keyCreated = false;
let policyCreated = false;
try {
    await request(operator, 'POST', 'transit/keys/' + name, {
        type: 'aes256-gcm96', derived: true, exportable: false, allow_plaintext_backup: false,
    }, [200, 204]);
    keyCreated = true;
    const metadata = (await request(operator, 'GET', 'transit/keys/' + name)).data;
    assert.equal(metadata.derived, true);
    assert.equal(metadata.exportable, false);
    assert.equal(metadata.allow_plaintext_backup, false);
    const policyText = ['encrypt', 'decrypt'].map(operation =>
        'path "transit/' + operation + '/' + name + '" { capabilities = ["update"] }'
    ).join('\n');
    await request(operator, 'PUT', 'sys/policies/acl/' + policy, { policy: policyText }, 204);
    policyCreated = true;
    const tokenResult = await request(operator, 'POST', 'auth/token/create', {
        policies: [policy], no_default_policy: true, ttl: '5m',
    });
    appToken = tokenResult.auth.client_token;
    const service = createFamilyEnvelope(createVaultKms({ url, token: appToken }));
    const oldEnvelope = await service.encrypt(scope, payload);
    assert.match(Buffer.from(oldEnvelope.wrappedKey, 'base64').toString(), /^vault:v1:/);
    assert.deepEqual(await service.decrypt(scope, oldEnvelope), payload);
    await assert.rejects(service.decrypt({ ...scope, revision: 2 }, oldEnvelope));
    await assert.rejects(service.decrypt({ ...scope, householdId: randomUUID() }, oldEnvelope));
    await assert.rejects(service.encrypt({ ...scope, householdId: randomUUID() }, payload));
    await request(appToken, 'GET', 'transit/keys/' + name, undefined, 403);
    await request(appToken, 'POST', 'transit/keys/' + name + '/rotate', {}, 403);
    await request(appToken, 'POST', 'transit/keys/' + randomUUID(), {}, 403);
    await request(appToken, 'GET', 'transit/export/encryption-key/' + name, undefined, 403);
    await request(appToken, 'GET', 'transit/backup/' + name, undefined, 403);
    await request(appToken, 'DELETE', 'transit/keys/' + name, undefined, 403);
    await exerciseEncryptedRestore({ scope, payload, envelope: oldEnvelope, service, rotateKey: async () => {
        await request(operator, 'POST', 'transit/keys/' + name + '/rotate', {}, [200, 204]);
    } });
    const newEnvelope = await service.rotate(scope, oldEnvelope);
    assert.match(Buffer.from(newEnvelope.wrappedKey, 'base64').toString(), /^vault:v2:/);
    assert.deepEqual(await service.decrypt(scope, oldEnvelope), payload);
    assert.deepEqual(await service.decrypt(scope, newEnvelope), payload);
} finally {
    try {
        if (appToken) await request(operator, 'POST', 'auth/token/revoke', { token: appToken }, 204);
    } finally {
        try {
            if (policyCreated) await request(operator, 'DELETE', 'sys/policies/acl/' + policy, undefined, 204);
        } finally {
            if (keyCreated) {
                await request(operator, 'POST', 'transit/keys/' + name + '/config', { deletion_allowed: true }, [200, 204]);
                await request(operator, 'DELETE', 'transit/keys/' + name, undefined, 204);
            }
        }
    }
}
console.log('Vault Transit lifecycle checks passed');
