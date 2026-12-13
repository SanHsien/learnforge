import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { createAuthHandler } from './auth-http.js';
import { createDataAccess } from './data-access.js';
import { createVerifiedPool } from './database-tls.js';
import { sessionDigest } from './identity.js';
import { contentHash, validateSyncScope } from '../src/backup-validation.js';

// This uses the disposable database and restricted Vault key of the restore drill.
export async function exerciseEncryptedHttpSync({ database, scope, service, account, query }) {
    const { householdId, learnerId, subjectId } = scope;
    const role = 'lf_sync_' + randomUUID().replaceAll('-', '');
    const password = randomBytes(32).toString('hex');
    const sessions = Array.from({ length: 2 }, () => randomBytes(32).toString('base64url'));
    const marker = 'synthetic-http-sync-' + randomUUID();
    const origin = 'https://learnforge.test';
    let pool, server;
    query(database, `CREATE ROLE ${role} LOGIN PASSWORD '${password}' IN ROLE learnforge_app;`);
    try {
        for (const token of sessions) {
            const digest = sessionDigest(token).toString('hex');
            query(database, `INSERT INTO learnforge.sessions(token_digest,account_id,expires_at)
                VALUES (decode('${digest}','hex'),'${account}',now()+interval '1 hour');`);
        }
        pool = createVerifiedPool(
            `postgresql://${role}:${password}@127.0.0.1/${database}`,
            process.env.LEARNFORGE_TEST_DATABASE_CA_PATH,
            { spkiPins: process.env.LEARNFORGE_TEST_DATABASE_SPKI_PINS });
        const data = createDataAccess(pool, { familyEnvelope: service });
        server = createServer(createAuthHandler({ identity: {}, data, origin, csrfSecret: randomBytes(32) }));
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        const base = 'http://127.0.0.1:' + server.address().port;
        const path = `/api/households/${householdId}/learners/${learnerId}/subjects/${subjectId}/data`;
        async function request(token, route, expected, body, csrf) {
            const headers = token ? { cookie: '__Host-learnforge-session=' + token } : {};
            if (body) Object.assign(headers, { origin, 'x-csrf-token': csrf, 'content-type': 'application/json' });
            const response = await fetch(base + route, {
                method: body ? 'POST' : 'GET', headers,
                ...(body ? { body: JSON.stringify(body) } : {}),
                signal: AbortSignal.timeout(10000),
            });
            assert.equal(response.status, expected, route);
            const text = await response.text();
            return text ? JSON.parse(text) : null;
        }
        const [first, second] = sessions;
        const firstCsrf = (await request(first, '/auth/csrf', 200)).csrfToken;
        const secondCsrf = (await request(second, '/auth/csrf', 200)).csrfToken;
        const initial = await request(first, path, 200);
        assert.equal(initial.revision, 0);
        assert.equal(initial.payload, null);
        const createdAt = new Date().toISOString();
        async function version(number, content) {
            return { version: number, content, source: null, contentHash: await contentHash(content),
                parserStatus: 'confirmed', createdAt };
        }
        const payload = await validateSyncScope({
            subject: { id: subjectId, learnerId, name: 'Synthetic', material: marker, materialVersion: 1,
                createdAt, concepts: [], questions: [] },
            versions: [await version(1, marker)], attempts: [],
        }, learnerId, subjectId);
        const update = (baseRevision, payload) => ({
            epoch: initial.epoch, operationId: randomUUID(), baseRevision, payload,
        });
        assert.equal((await request(first, path, 200, update(0, payload), firstCsrf)).revision, 1);
        assert.deepEqual((await request(second, path, 200)).payload, payload);
        const revised = await validateSyncScope({
            ...payload, subject: { ...payload.subject, material: marker + '-2', materialVersion: 2 },
            versions: [...payload.versions, await version(2, marker + '-2')],
        }, learnerId, subjectId);
        await request(second, path, 403, update(1, revised), firstCsrf);
        assert.equal((await request(second, path, 200, update(1, revised), secondCsrf)).revision, 2);
        const final = await request(first, path, 200);
        assert.equal(final.revision, 2);
        assert.deepEqual(final.payload, revised);
        assert.equal((await request(first, path, 409, update(1, revised), firstCsrf)).status, 'conflict');
        await request(null, path, 401);
        const stored = JSON.parse(query(database, `SELECT jsonb_build_object('encrypted',encrypted,'revision',revision,'payload',payload)
            FROM learnforge.learning_scopes WHERE household_id='${householdId}' AND learner_id='${learnerId}' AND subject_id='${subjectId}';`));
        assert.equal(stored.encrypted, true);
        assert.equal(stored.revision, 2);
        assert.ok(!JSON.stringify(stored.payload).includes(marker));
        assert.deepEqual(await service.decrypt({ ...scope, revision: 2 }, stored.payload), revised);
    } finally {
        try {
            if (server?.listening) {
                server.closeAllConnections();
                await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
            }
        } finally {
            try { if (pool) await pool.end(); }
            finally { query(database, `DROP ROLE ${role};`); }
        }
    }
    console.log('Vault-backed PostgreSQL TLS two-session HTTP synchronization checks passed');
}
