import test from 'node:test';
import assert from 'node:assert/strict';
import { admitDeployment, createDeploymentAdmission, requireDeploymentAdmission } from '../server/deployment-admission.js';

const target = { database: 'synthetic', address: '127.0.0.1/32', port: 5432, clusterId: '7123456789012345678' };
const identity = { ...target, role: 'identity_login', identity: true, app: false, identity_member: true, app_member: false, restricted: true };
const app = { ...target, role: 'app_login', identity: false, app: true, identity_member: false, app_member: true, restricted: true };
const pool = row => ({ query: async () => ({ rows: [row] }) });
const config = {
    url: 'https://authority.example/admission', token: 'x'.repeat(43), databaseId: 'synthetic',
    instanceId: 'deployment_1', minimumGeneration: 4, identityPool: pool(identity), appPool: pool(app),
    generationFloor: { accept: async () => {} },
};
const reply = (change = {}) => async (_url, request) => ({
    ok: true,
    json: async () => ({ ...JSON.parse(request.body), admitted: true, generation: 4, ...change }),
});

test('accepts a fresh matching deployment decision with isolated roles', async () => {
    const nonces = [];
    const fetcher = async (url, request) => {
        assert.equal(url.protocol, 'https:');
        assert.equal(request.redirect, 'error');
        assert.equal(request.cache, 'no-store');
        const body = JSON.parse(request.body);
        assert.deepEqual(body.target, target);
        assert.match(body.nonce, /^[a-f0-9]{64}$/);
        nonces.push(body.nonce);
        return reply()(url, request);
    };
    await admitDeployment({ ...config, fetcher });
    await admitDeployment({ ...config, fetcher });
    assert.notEqual(nonces[0], nonces[1]);
});

test('rejects mismatched databases, addresses and excessive role membership before contacting authority', async () => {
    for (const row of [{ ...app, database: 'other' }, { ...app, address: '192.0.2.1/32' }, { ...app, port: 5433 }, { ...app, clusterId: undefined }, { ...app, clusterId: "1" }, { ...app, clusterId: 7123456789012345678 }, { ...app, identity: true }, { ...app, app: false }, { ...app, role: identity.role }, { ...app, restricted: false }, { ...app, identity_member: true }, { ...app, app_member: false }]) {
        let contacted = false;
        await assert.rejects(admitDeployment({ ...config, appPool: pool(row), fetcher: async () => { contacted = true; } }), /role mismatch/);
        assert.equal(contacted, false);
    }
});

test('rejects denied, stale, replayed or mismatched authority decisions', async () => {
    for (const change of [{ admitted: false }, { generation: 3 }, { generation: 4.5 }, { nonce: '0'.repeat(64) }, { databaseId: 'other' }, { instanceId: 'other' }, { target: { ...target, port: 5433 } }, { target: { ...target, clusterId: "1" } }, { target: { ...target, clusterId: undefined } }]) {
        await assert.rejects(admitDeployment({ ...config, fetcher: reply(change) }), /admission denied/);
    }
});

test('rejects invalid configuration, unavailable authority and database failures', async () => {
    for (const change of [{ url: 'http://authority.example' }, { url: 'https://authority.example?token=x' }, { token: 'short' }, { minimumGeneration: 0 }, { instanceId: '' }]) {
        await assert.rejects(admitDeployment({ ...config, ...change, fetcher: reply() }), /configuration/);
    }
    await assert.rejects(admitDeployment({ ...config, fetcher: async () => ({ ok: false }) }), /unavailable/);
    await assert.rejects(admitDeployment({ ...config, fetcher: async () => { throw new Error('offline'); } }), /offline/);
    await assert.rejects(admitDeployment({ ...config, appPool: { query: async () => { throw new Error('database offline'); } }, fetcher: reply() }), /database offline/);
});

test('runtime gate shares concurrent decisions, rejects revocation and prevents generation rollback', async () => {
    let generation = 4;
    let available = true;
    let calls = 0;
    const revalidate = createDeploymentAdmission({ ...config, fetcher: async (url, request) => {
        calls++;
        return available ? reply({ generation })(url, request) : { ok: false };
    } });
    await Promise.all([revalidate(), revalidate()]);
    assert.equal(calls, 1);
    generation = 5;
    assert.equal(await revalidate(), 5);
    available = false;
    let handled = 0;
    const handler = requireDeploymentAdmission(() => { handled++; }, revalidate);
    const res = { setHeader() {}, end() {} };
    await handler({}, res);
    assert.equal(res.statusCode, 503);
    assert.equal(handled, 0);
    available = true;
    generation = 4;
    await handler({}, res);
    assert.equal(handled, 0);
    generation = 5;
    await handler({}, res);
    assert.equal(handled, 1);
    assert.equal(calls, 5);
});

test('durable floor rejects rollback across admission instances and fails closed', async () => {
    let stored = 4;
    let generation = 4;
    let available = true;
    const generationFloor = { accept: async (id, candidate) => {
        assert.equal(id, config.databaseId);
        if (!available || candidate < stored) throw new Error('floor rejected');
        stored = candidate;
    } };
    const make = () => createDeploymentAdmission({ ...config, generationFloor,
        fetcher: (url, request) => reply({ generation })(url, request) });
    const first = make();
    assert.equal(await first(), 4);
    generation = 5;
    assert.equal(await first(), 5);
    const restarted = make();
    generation = 4;
    await assert.rejects(restarted(), /floor rejected/);
    generation = 5;
    assert.equal(await restarted(), 5);
    available = false;
    generation = 6;
    let handled = 0;
    const res = { setHeader() {}, end() {} };
    await requireDeploymentAdmission(() => { handled++; }, restarted)({}, res);
    assert.equal(res.statusCode, 503);
    assert.equal(handled, 0);
    assert.equal(stored, 5);
    available = true;
    assert.equal(await restarted(), 6);
});

test('authority failure does not update durable floor', async () => {
    let writes = 0;
    const gate = createDeploymentAdmission({ ...config, generationFloor: { accept: async () => { writes++; } },
        fetcher: reply({ admitted: false }) });
    await assert.rejects(gate(), /admission denied/);
    assert.equal(writes, 0);
});


test('fresh commit admission waits for the old decision and rejects revoked authority', async () => {
    let release;
    let entered;
    const started = new Promise(resolve => { entered = resolve; });
    const hold = new Promise(resolve => { release = resolve; });
    let calls = 0;
    const writes = [];
    const gate = createDeploymentAdmission({ ...config,
        generationFloor: { accept: async (_id, generation) => { writes.push(generation); } },
        fetcher: async (url, request) => {
            if (++calls === 1) {
                entered();
                await hold;
                return reply()(url, request);
            }
            return reply({ admitted: false })(url, request);
        } });
    const initial = gate();
    await started;
    const ordinary = gate();
    const commit = gate({ fresh: true });
    const concurrentCommit = gate({ fresh: true });
    const rejected = Promise.all([assert.rejects(commit, /admission denied/),
        assert.rejects(concurrentCommit, /admission denied/)]);
    release();
    assert.deepEqual(await Promise.all([initial, ordinary]), [4, 4]);
    await rejected;
    assert.equal(calls, 2);
    assert.deepEqual(writes, [4]);
});


test('commit admission validates each checked-out connection against its fresh authority decision', async () => {
    const gate = createDeploymentAdmission({ ...config, fetcher: reply() });
    const appConnection = { ...target, role: app.role, effectiveRole: 'learnforge_app' };
    const identityConnection = { ...target, role: identity.role, effectiveRole: identity.role };
    assert.equal(await gate({ transaction: { client: pool(appConnection), kind: 'app' } }), 4);
    assert.equal(await gate({ transaction: { client: pool(identityConnection), kind: 'identity' } }), 4);
    for (const change of [{ database: 'other' }, { address: '192.0.2.1/32' }, { port: 5433 }, { clusterId: '1' }, { role: identity.role }, { effectiveRole: app.role }]) {
        await assert.rejects(gate({ transaction: { client: pool({ ...appConnection, ...change }), kind: 'app' } }), /connection or role mismatch/);
    }
    await assert.rejects(gate({ transaction: { client: pool(appConnection), kind: 'identity' } }), /connection or role mismatch/);
    await assert.rejects(gate({ transaction: { client: pool(appConnection), kind: 'invalid' } }), /Invalid transaction role/);
    await assert.rejects(gate({ transaction: { client: { query: async () => { throw new Error('connection lost'); } }, kind: 'app' } }), /connection lost/);
    const results = await Promise.allSettled([
        gate({ transaction: { client: pool(appConnection), kind: 'app' } }),
        gate({ transaction: { client: pool({ ...appConnection, clusterId: '1' }), kind: 'app' } }),
    ]);
    assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected']);
});
