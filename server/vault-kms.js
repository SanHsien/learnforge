const householdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const vaultCiphertext = /^vault:v[1-9][0-9]*:[A-Za-z0-9+/]+={0,2}$/;

// Household keys must be provisioned by a separate Vault operator as derived transit keys.
// Never use an envelope-supplied identifier as a Vault endpoint.
export function createVaultKms({ url, token, fetchImpl = globalThis.fetch, timeoutMs = 5000 }) {
    const base = new URL(url);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/')
        throw new Error('Vault requires an HTTPS origin');
    if (typeof token !== 'string' || !token || /[\r\n]/.test(token))
        throw new Error('Vault token required');
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000)
        throw new Error('Invalid Vault timeout');

    function trustedName(householdId, context) {
        if (typeof householdId !== 'string' || !householdPattern.test(householdId) || !Buffer.isBuffer(context))
            throw new Error('Invalid household encryption context');
        const scope = JSON.parse(context.toString('utf8'));
        if (!Array.isArray(scope) || scope.length !== 5 || scope[0] !== 'learnforge-scope-v1' || scope[1] !== householdId ||
            !scope.slice(2, 4).every(id => typeof id === 'string' && householdPattern.test(id)) ||
            !Number.isSafeInteger(scope[4]) || scope[4] < 1)
            throw new Error('Invalid household encryption context');
        return 'learnforge-' + householdId;
    }

    async function request(operation, name, body) {
        try {
            const response = await fetchImpl(new URL('/v1/transit/' + operation + '/' + name, base), {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
                headers: { 'X-Vault-Token': token, 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            if (!response.ok) throw new Error();
            const result = await response.json();
            return result.data;
        } catch {
            throw new Error('Vault key operation failed');
        }
    }

    return {
        async wrapKey({ householdId, context, key }) {
            const name = trustedName(householdId, context);
            if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Invalid data key');
            const result = await request('encrypt', name, { plaintext: key.toString('base64'), context: context.toString('base64') });
            if (typeof result?.ciphertext !== 'string' || result.ciphertext.length > 16384 || !vaultCiphertext.test(result.ciphertext))
                throw new Error('Invalid Vault ciphertext');
            return { keyId: name, wrappedKey: Buffer.from(result.ciphertext, 'ascii') };
        },
        async unwrapKey({ householdId, context, keyId, wrappedKey }) {
            const name = trustedName(householdId, context);
            if (keyId !== name || !Buffer.isBuffer(wrappedKey) || wrappedKey.length > 16384)
                throw new Error('Invalid household key identifier');
            const ciphertext = wrappedKey.toString('latin1');
            if (!vaultCiphertext.test(ciphertext)) throw new Error('Invalid Vault ciphertext');
            const result = await request('decrypt', name, { ciphertext, context: context.toString('base64') });
            if (typeof result?.plaintext !== 'string' || result.plaintext.length !== 44)
                throw new Error('Invalid Vault data key');
            const key = Buffer.from(result.plaintext, 'base64');
            if (key.length !== 32 || key.toString('base64') !== result.plaintext) {
                key.fill(0);
                throw new Error('Invalid Vault data key');
            }
            return key;
        },
    };
}
