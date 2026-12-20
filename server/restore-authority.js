import { randomBytes } from 'node:crypto';

// The authority must resolve the current checkpoint from independent, rollback-resistant storage.
export async function readRestoreCheckpoint({ url, databaseId, token, minimumGeneration, fetcher = fetch }) {
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash || endpoint.search) {
        throw new Error('Invalid checkpoint authority URL');
    }
    if (typeof databaseId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(databaseId) || typeof token !== 'string' || !token || /[\r\n]/.test(token)) {
        throw new Error('Invalid checkpoint authority configuration');
    }
    if (!Number.isSafeInteger(minimumGeneration) || minimumGeneration < 1) {
        throw new Error('Invalid trusted checkpoint generation floor');
    }
    const nonce = randomBytes(32).toString('hex');
    const response = await fetcher(endpoint, {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'cache-control': 'no-store' },
        body: JSON.stringify({ databaseId, nonce }),
    });
    if (!response.ok) throw new Error('Checkpoint authority unavailable');
    const result = await response.json();
    if (result?.databaseId !== databaseId || result.nonce !== nonce || typeof result.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(result.fingerprint ?? '') || !Number.isSafeInteger(result.generation) || result.generation < minimumGeneration) {
        throw new Error('Invalid checkpoint authority response');
    }
    return { fingerprint: result.fingerprint, generation: result.generation };
}
