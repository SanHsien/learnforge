import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createDeploymentAuthorityHandler } from '../server/deployment-authority.js';
import { admitDeployment } from '../server/deployment-admission.js';

test('deployment authority denies unregistered or changed targets and binds the decision to a fresh nonce', async t => {
    const databaseId = 'synthetic';
    const instanceId = 'deployment_1';
    const token = 'a'.repeat(43);
    const target = { database: 'synthetic', address: '127.0.0.1/32', port: 5432, clusterId: '7123456789012345678' };
    let row = { ...target, generation: '4' };
    let offline = false;
    let reads = 0;
    const reader = { async query(sql, args) {
        reads++;
        assert.match(sql, /current_deployments/);
        assert.deepEqual(args, [databaseId, instanceId]);
        if (offline) throw new Error('offline');
        return { rows: row ? [row] : [] };
    } };
    const server = createServer(createDeploymentAuthorityHandler({ reader, databaseId, instanceId, token }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/admission';
    const valid = { databaseId, instanceId, nonce: 'c'.repeat(64), target };
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const post = (body, overrides = {}) => fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), ...overrides });

    assert.equal((await post(valid, { headers: { ...headers, authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await post({ ...valid, instanceId: 'unknown' })).status, 403);
    assert.equal((await post({ ...valid, nonce: 'invalid' })).status, 400);
    assert.equal((await post(valid, { body: 'x'.repeat(1025) })).status, 413);
    assert.equal(reads, 0);
    assert.equal((await post({ ...valid, target: { ...target, clusterId: undefined } })).status, 400);
    assert.equal((await post({ ...valid, target: { ...target, clusterId: 123 } })).status, 400);
    const response = await post(valid);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { ...valid, admitted: true, generation: 4 });
    assert.equal((await post({ ...valid, target: { ...target, port: 5433 } })).status, 403);

    assert.equal((await post({ ...valid, target: { ...target, clusterId: "1" } })).status, 403);
    const pool = role => ({ query: async () => ({ rows: [{ ...target, role, app: role === 'app', identity: role === 'identity', app_member: role === 'app', identity_member: role === 'identity', restricted: true }] }) });
    const config = {
        url: 'https://authority.example/admission', token, databaseId, instanceId,
        minimumGeneration: 4, identityPool: pool('identity'), appPool: pool('app'),
        fetcher: (_, options) => fetch(endpoint, options),
    };
    await admitDeployment(config);
    await assert.rejects(admitDeployment({ ...config, minimumGeneration: 5 }), /admission denied/);
    row = null;
    assert.equal((await post(valid)).status, 403);
    offline = true;
    assert.equal((await post(valid)).status, 503);
});
