import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxBytes = 32 * 1024 * 1024;

function context(scope) {
    if (!scope || ![scope.householdId, scope.learnerId, scope.subjectId].every(id => typeof id === 'string' && uuid.test(id)) ||
        !Number.isSafeInteger(scope.revision) || scope.revision < 1) throw new Error('Invalid encryption scope');
    return Buffer.from(JSON.stringify(['learnforge-scope-v1', scope.householdId, scope.learnerId, scope.subjectId, scope.revision]));
}

function decode(value, max, min = 1) {
    if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4) throw new Error('Invalid envelope encoding');
    const bytes = Buffer.from(value, 'base64');
    if (bytes.length < min || bytes.length > max || bytes.toString('base64') !== value) throw new Error('Invalid envelope encoding');
    return bytes;
}

function keyId(value) {
    if (typeof value !== 'string' || value.length < 1 || value.length > 1024) throw new Error('Invalid KMS key identifier');
    return value;
}

function validate(envelope) {
    if (!envelope || envelope.version !== 1 || Object.keys(envelope).sort().join(',') !== 'ciphertext,keyId,nonce,tag,version,wrappedKey')
        throw new Error('Invalid encryption envelope');
    return {
        keyId: keyId(envelope.keyId), wrappedKey: decode(envelope.wrappedKey, 16384),
        nonce: decode(envelope.nonce, 12, 12), tag: decode(envelope.tag, 16, 16),
        ciphertext: decode(envelope.ciphertext, maxBytes),
    };
}

// KMS methods must authenticate the household and scope context and enforce key ownership.
// The adapter returns a fresh, caller-owned Buffer for unwrapKey.
export function createFamilyEnvelope(kms) {
    if (typeof kms?.wrapKey !== 'function' || typeof kms?.unwrapKey !== 'function')
        throw new Error('KMS adapter required');

    async function unwrap(scope, aad, parsed) {
        const key = await kms.unwrapKey({ householdId: scope.householdId, context: aad, keyId: parsed.keyId, wrappedKey: parsed.wrappedKey });
        if (!Buffer.isBuffer(key) || key.length !== 32) {
            if (Buffer.isBuffer(key)) key.fill(0);
            throw new Error('Invalid KMS data key');
        }
        return key;
    }

    async function wrap(scope, aad, key) {
        const result = await kms.wrapKey({ householdId: scope.householdId, context: aad, key });
        if (!Buffer.isBuffer(result?.wrappedKey) || result.wrappedKey.length < 1 || result.wrappedKey.length > 16384)
            throw new Error('Invalid wrapped key');
        return { keyId: keyId(result.keyId), wrappedKey: result.wrappedKey.toString('base64') };
    }

    const service = {
        async encrypt(scope, payload) {
            const aad = context(scope);
            if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid scope payload');
            const plaintext = Buffer.from(JSON.stringify(payload));
            let key;
            try {
                if (plaintext.length > maxBytes) throw new Error('Scope payload too large');
                key = randomBytes(32);
                const nonce = randomBytes(12);
                const cipher = createCipheriv('aes-256-gcm', key, nonce);
                cipher.setAAD(aad);
                const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
                return { version: 1, ...await wrap(scope, aad, key), nonce: nonce.toString('base64'),
                    tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
            } finally {
                key?.fill(0);
                plaintext.fill(0);
            }
        },
        async decrypt(scope, envelope) {
            const aad = context(scope);
            const parsed = validate(envelope);
            const key = await unwrap(scope, aad, parsed);
            let partial;
            let plaintext;
            try {
                const decipher = createDecipheriv('aes-256-gcm', key, parsed.nonce);
                decipher.setAAD(aad);
                decipher.setAuthTag(parsed.tag);
                partial = decipher.update(parsed.ciphertext);
                plaintext = Buffer.concat([partial, decipher.final()]);
                const payload = JSON.parse(plaintext.toString('utf8'));
                if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid scope payload');
                return payload;
            } finally {
                key.fill(0);
                partial?.fill(0);
                plaintext?.fill(0);
            }
        },
        async rotate(scope, envelope) {
            // Capture the authenticated scope before awaiting the KMS.
            const originalScope = { ...scope };
            const payload = await service.decrypt(originalScope, envelope);
            return service.encrypt(originalScope, payload);
        },
    };
    return service;
}
