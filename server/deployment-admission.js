import { randomBytes } from 'node:crypto';

// The deployment authority must independently attest the live database instance.
async function admitDeploymentDecision({ url, token, databaseId, instanceId, minimumGeneration, identityPool, appPool, fetcher = fetch }) {
    const endpoint = new URL(url);
    const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
        !validId(databaseId) || !validId(instanceId) || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43,}$/.test(token) ||
        !Number.isSafeInteger(minimumGeneration) || minimumGeneration < 1) {
        throw new Error('Invalid deployment authority configuration');
    }
    const query = `SELECT current_database() AS database, inet_server_addr()::text AS address,
        inet_server_port() AS port, learnforge.deployment_cluster_id() AS "clusterId", current_user AS role,
        pg_has_role(current_user, 'learnforge_app', 'USAGE') AS app,
        pg_has_role(current_user, 'learnforge_identity_backend', 'USAGE') AS identity,
        pg_has_role(current_user, 'learnforge_app', 'MEMBER') AS app_member,
        pg_has_role(current_user, 'learnforge_identity_backend', 'MEMBER') AS identity_member,
        (current_user = session_user AND r.rolcanlogin AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_roles AS reachable
            WHERE pg_has_role(r.oid, reachable.oid, 'MEMBER')
            AND (reachable.rolsuper OR reachable.rolbypassrls OR reachable.rolcreatedb
                OR reachable.rolcreaterole OR reachable.rolreplication)
        )) AS restricted
        FROM pg_catalog.pg_roles AS r WHERE r.rolname = current_user`;
    const [identity, app] = await Promise.all([identityPool.query(query), appPool.query(query)]).then(results => results.map(result => result.rows[0]));
    if (!identity || !app || !identity.address || !identity.port || identity.database !== app.database ||
        identity.address !== app.address || identity.port !== app.port || identity.role === app.role ||
        typeof identity.clusterId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(identity.clusterId) || identity.clusterId !== app.clusterId ||
        identity.identity !== true || identity.app !== false || app.app !== true || app.identity !== false ||
        identity.restricted !== true || app.restricted !== true ||
        identity.app_member !== false || identity.identity_member !== true ||
        app.identity_member !== false || app.app_member !== true) {
        throw new Error('Database connection or role mismatch');
    }
    const nonce = randomBytes(32).toString('hex');
    const target = { database: identity.database, address: identity.address, port: identity.port, clusterId: identity.clusterId };
    const response = await fetcher(endpoint, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'cache-control': 'no-store' },
        body: JSON.stringify({ databaseId, instanceId, nonce, target }),
    });
    if (!response.ok) throw new Error('Deployment authority unavailable');
    const result = await response.json();
    if (result?.admitted !== true || result.databaseId !== databaseId || result.instanceId !== instanceId || result.nonce !== nonce ||
        result.target?.database !== target.database || result.target?.address !== target.address || result.target?.port !== target.port || result.target?.clusterId !== target.clusterId ||
        !Number.isSafeInteger(result.generation) || result.generation < minimumGeneration) {
        throw new Error('Deployment admission denied');
    }
    return { generation: result.generation, target, identityRole: identity.role, appRole: app.role };
}

export async function admitDeployment(config) {
    return (await admitDeploymentDecision(config)).generation;
}

async function readTransactionTarget({ client, kind }) {
    if (kind !== 'identity' && kind !== 'app') throw new Error('Invalid transaction role');
    const { rows: [row] } = await client.query(`SELECT current_database() AS database,
        inet_server_addr()::text AS address, inet_server_port() AS port,
        learnforge.deployment_cluster_id() AS "clusterId", session_user AS role,
        current_user AS "effectiveRole"`);
    if (!row || !row.role || row.effectiveRole !== (kind === 'app' ? 'learnforge_app' : row.role)) {
        throw new Error('Transaction connection or role mismatch');
    }
    return row;
}

function checkTransactionTarget(row, kind, decision) {
    const role = kind === 'app' ? decision.appRole : decision.identityRole;
    if (row.role !== role || Object.entries(decision.target).some(([key, value]) => row[key] !== value)) {
        throw new Error('Transaction connection or role mismatch');
    }
}

// Concurrent requests share only an in-flight decision, never a cached grant.
export function createDeploymentAdmission(config) {
    let minimumGeneration = config.minimumGeneration;
    let pending;
    return async function revalidate({ fresh = false, transaction } = {}) {
        const transactionTarget = transaction ? await readTransactionTarget(transaction) : undefined;
        if ((fresh || transaction) && pending) {
            await pending.catch(() => {});
        }
        if (!pending) {
            pending = admitDeploymentDecision({ ...config, minimumGeneration }).then(async decision => {
                await config.generationFloor.accept(config.databaseId, decision.generation);
                minimumGeneration = decision.generation;
                return decision;
            }).finally(() => { pending = undefined; });
        }
        const decision = await pending;
        if (transactionTarget) checkTransactionTarget(transactionTarget, transaction.kind, decision);
        return decision.generation;
    };
}

export function requireDeploymentAdmission(handler, revalidate) {
    return async (req, res) => {
        try {
            await revalidate();
        } catch {
            res.statusCode = 503;
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Connection', 'close');
            res.end();
            return;
        }
        return handler(req, res);
    };
}
