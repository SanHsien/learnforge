import { createHash, timingSafeEqual } from 'node:crypto';

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const digest = value => createHash('sha256').update(value).digest();
const validTarget = value => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 4 && typeof value.clusterId === 'string' && /^[1-9][0-9]{0,19}$/.test(value.clusterId) && typeof value.database === 'string' &&
    value.database.length > 0 && value.database.length <= 128 &&
    typeof value.address === 'string' && value.address.length > 0 && value.address.length <= 128 &&
    Number.isInteger(value.port) && value.port >= 1 && value.port <= 65535;

export function createDeploymentAuthorityHandler({ reader, databaseId, instanceId, token }) {
    if (typeof reader?.query !== 'function' || !validId(databaseId) || !validId(instanceId) ||
        typeof token !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(token)) {
        throw new Error('Invalid deployment authority configuration');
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
        if (req.url !== '/admission') return send(404);
        if (req.method !== 'POST') return send(405);
        const authorization = req.headers.authorization;
        if (req.headersDistinct.authorization?.length !== 1 || typeof authorization !== 'string' ||
            !timingSafeEqual(digest(authorization), expected)) return send(401);
        if (req.headers['content-type'] !== 'application/json') return send(415);
        let input;
        try {
            const chunks = [];
            let bytes = 0;
            for await (const chunk of req.iterator({ destroyOnReturn: false })) {
                bytes += chunk.length;
                if (bytes > 1024) {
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
            Object.keys(input).length !== 4 || !validId(input.databaseId) || !validId(input.instanceId) ||
            typeof input.nonce !== 'string' || !/^[0-9a-f]{64}$/.test(input.nonce) ||
            !validTarget(input.target)) return send(400);
        if (input.databaseId !== databaseId || input.instanceId !== instanceId) return send(403);
        try {
            const result = await reader.query(
                'SELECT database_name AS database, server_address AS address, server_port AS port, cluster_id AS "clusterId", generation FROM checkpoint_authority.current_deployments WHERE database_id = $1 AND instance_id = $2',
                [databaseId, instanceId],
            );
            const row = result.rows[0];
            const generation = Number(row?.generation);
            if (!row || !Number.isSafeInteger(generation) || generation < 1 ||
                row.database !== input.target.database || row.address !== input.target.address ||
                row.port !== input.target.port || row.clusterId !== input.target.clusterId) return send(403);
            return send(200, {
                admitted: true, databaseId, instanceId, nonce: input.nonce, generation,
                target: { database: row.database, address: row.address, port: row.port, clusterId: row.clusterId },
            });
        } catch {
            return send(503);
        }
    };
}
