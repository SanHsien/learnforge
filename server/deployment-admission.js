import { randomBytes } from 'node:crypto';

// The deployment authority must independently attest the live database instance.
export async function admitDeployment({ url, token, databaseId, instanceId, minimumGeneration, identityPool, appPool, fetcher = fetch }) {
    const endpoint = new URL(url);
    const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
        !validId(databaseId) || !validId(instanceId) || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43,}$/.test(token) ||
        !Number.isSafeInteger(minimumGeneration) || minimumGeneration < 1) {
        throw new Error('Invalid deployment authority configuration');
    }
    const query = `SELECT current_database() AS database, inet_server_addr()::text AS address,
        inet_server_port() AS port, current_user AS role,
        pg_has_role(current_user, 'learnforge_app', 'USAGE') AS app,
        pg_has_role(current_user, 'learnforge_identity_backend', 'USAGE') AS identity`;
    const [identity, app] = await Promise.all([identityPool.query(query), appPool.query(query)]).then(results => results.map(result => result.rows[0]));
    if (!identity || !app || !identity.address || !identity.port || identity.database !== app.database ||
        identity.address !== app.address || identity.port !== app.port || identity.role === app.role ||
        identity.identity !== true || identity.app !== false || app.app !== true || app.identity !== false) {
        throw new Error('Database connection or role mismatch');
    }
    const nonce = randomBytes(32).toString('hex');
    const target = { database: identity.database, address: identity.address, port: identity.port };
    const response = await fetcher(endpoint, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'cache-control': 'no-store' },
        body: JSON.stringify({ databaseId, instanceId, nonce, target }),
    });
    if (!response.ok) throw new Error('Deployment authority unavailable');
    const result = await response.json();
    if (result?.admitted !== true || result.databaseId !== databaseId || result.instanceId !== instanceId || result.nonce !== nonce ||
        result.target?.database !== target.database || result.target?.address !== target.address || result.target?.port !== target.port ||
        !Number.isSafeInteger(result.generation) || result.generation < minimumGeneration) {
        throw new Error('Deployment admission denied');
    }
}
