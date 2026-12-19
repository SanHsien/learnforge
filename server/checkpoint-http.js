import { createHash, timingSafeEqual } from 'node:crypto';

const MAX_BODY_BYTES = 512;
const digest = value => createHash('sha256').update(value).digest();

// One credential authorizes one database. Deploy a separate instance for each scope.
export function createCheckpointHandler({ store, databaseId, token }) {
    if (typeof store?.read !== 'function' || typeof databaseId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(databaseId) || typeof token !== 'string' ||
        !/^[A-Za-z0-9_-]{43,128}$/.test(token)) {
        throw new Error('Invalid checkpoint service configuration');
    }
    const expected = digest('Bearer ' + token);
    return async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const send = (status, body) => {
            res.statusCode = status;
            if (body) res.setHeader('Content-Type', 'application/json');
            res.end(body ? JSON.stringify(body) : undefined);
        };
        if (req.url !== '/checkpoint') return send(404);
        if (req.method !== 'POST') return send(405);
        const authorization = req.headers.authorization;
        if (req.headersDistinct.authorization?.length !== 1 ||
            typeof authorization !== 'string' || !timingSafeEqual(digest(authorization), expected)) {
            return send(401);
        }
        if (req.headers['content-type'] !== 'application/json') return send(415);
        if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
            res.setHeader('Connection', 'close');
            return send(413);
        }
        let input;
        try {
            const chunks = [];
            let bytes = 0;
            for await (const chunk of req.iterator({ destroyOnReturn: false })) {
                bytes += chunk.length;
                if (bytes > MAX_BODY_BYTES) {
                    res.setHeader('Connection', 'close');
                    return send(413);
                }
                chunks.push(chunk);
            }
            input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
        } catch {
            return send(400);
        }
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input).length !== 2 || typeof input.databaseId !== 'string' ||
            typeof input.nonce !== 'string' || !/^[0-9a-f]{64}$/.test(input.nonce)) {
            return send(400);
        }
        if (input.databaseId !== databaseId) return send(403);
        try {
            const { fingerprint, generation } = await store.read(databaseId);
            if (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint) ||
                !Number.isSafeInteger(generation) || generation < 1) return send(503);
            return send(200, { databaseId, nonce: input.nonce, fingerprint, generation });
        } catch {
            return send(503);
        }
    };
}
