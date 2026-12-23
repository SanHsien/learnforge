import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { createAuthHandler } from '../server/auth-http.js';
import { IdentityStorageError } from '../server/identity.js';

const origin = 'https://learnforge.example';
const session = 'a'.repeat(43);
const fresh = 'b'.repeat(43);
const sessionCookie = `__Host-learnforge-session=${session}`;

function fixture({ membershipResult = 'revoked', identityFailure } = {}) {
    const revoked = [];
    const membershipCalls = [];
    const identity = {
        async begin() { return { url: new URL('https://issuer.example/authorize'), transaction: {} }; },
        async finish(url, transaction, previousSession) {
            if (!new URL(url).searchParams.has('code')) throw new Error('Invalid callback');
            if (identityFailure) throw identityFailure;
            if (previousSession) revoked.push(previousSession);
            return fresh;
        },
        async revoke(value) { if (identityFailure) throw identityFailure; revoked.push(value); },
    };
    const handler = createAuthHandler({ identity, data: { async revokeMembership(...args) { membershipCalls.push(args); if (membershipResult instanceof Error) throw membershipResult; return membershipResult; }, async read(value) { return [session, fresh].includes(value) && !revoked.includes(value) ? { learners: [], subjects: [] } : null; } }, origin, csrfSecret: Buffer.alloc(32, 1) });
    async function request(url, headers = {}, method = 'GET') {
        const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = body; } };
        await handler({ url, headers, method }, response);
        return response;
    }
    return { request, revoked, membershipCalls };
}

test('failed login preserves existing session and consumes transaction', async () => {
    const { request, revoked } = fixture();
    const start = await request('/auth/login', { cookie: sessionCookie });
    assert.equal(start.statusCode, 303);
    const login = start.headers['Set-Cookie'].split(';')[0];
    const headers = { cookie: `${sessionCookie}; ${login}` };
    assert.equal((await request('/auth/callback', headers)).statusCode, 400);
    assert.deepEqual(revoked, []);
    assert.equal((await request('/auth/callback?code=valid', headers)).statusCode, 400);
});

test('successful login rotates session and logout requires origin and CSRF', async () => {
    const { request, revoked } = fixture();
    const start = await request('/auth/login', { cookie: sessionCookie });
    assert.match(start.headers['Set-Cookie'], /Secure; HttpOnly; SameSite=Lax/);
    const login = start.headers['Set-Cookie'].split(';')[0];
    const callback = await request('/auth/callback?code=valid', { cookie: `${sessionCookie}; ${login}` });
    assert.equal(callback.statusCode, 303);
    assert.deepEqual(revoked, [session]);
    const cookie = callback.headers['Set-Cookie'][1].split(';')[0];
    assert.match(cookie, new RegExp(fresh));
    const csrf = JSON.parse((await request('/auth/csrf', { cookie })).body).csrfToken;
    assert.equal((await request('/auth/logout', { cookie, origin: 'https://evil.example', 'x-csrf-token': csrf }, 'POST')).statusCode, 403);
    assert.equal((await request('/auth/logout', { cookie, origin }, 'POST')).statusCode, 403);
    assert.equal((await request('/auth/logout', { cookie, origin, 'x-csrf-token': csrf }, 'POST')).statusCode, 204);
    assert.deepEqual(revoked, [session, fresh]);
});

test('learning scope and CSRF reject unknown, revoked and duplicate sessions', async () => {
    const { request, revoked } = fixture();
    const valid = await request('/api/learning-scope', { cookie: sessionCookie });
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.headers['Cache-Control'], 'no-store');
    assert.deepEqual(JSON.parse(valid.body), { learners: [], subjects: [] });
    for (const cookie of ['', `__Host-learnforge-session=${'x'.repeat(43)}`, `${sessionCookie}; ${sessionCookie}`]) {
        for (const path of ['/api/learning-scope', '/auth/csrf']) {
            assert.equal((await request(path, { cookie })).statusCode, 401);
        }
    }
    revoked.push(session);
    assert.equal((await request('/api/learning-scope', { cookie: sessionCookie })).statusCode, 401);
    assert.equal((await request('/auth/csrf', { cookie: sessionCookie })).statusCode, 401);
});

test('revoked cookie permits a new login but changed cookies reject callbacks', async () => {
    const { request, revoked } = fixture();
    revoked.push(session);
    const start = await request('/auth/login', { cookie: sessionCookie });
    const login = start.headers['Set-Cookie'].split(';')[0];
    const callback = await request('/auth/callback?code=valid', { cookie: login + '; ' + sessionCookie });
    assert.equal(callback.statusCode, 303);
    assert.deepEqual(revoked, [session]);
    const next = await request('/auth/login', { cookie: sessionCookie });
    const nextLogin = next.headers['Set-Cookie'].split(';')[0];
    assert.equal((await request('/auth/callback?code=valid', { cookie: nextLogin })).statusCode, 400);
});

test('membership revocation requires a session, Origin and CSRF and maps database decisions', async () => {
    const household = '20000000-0000-0000-0000-000000000001';
    const account = '10000000-0000-0000-0000-000000000002';
    const path = '/api/households/' + household + '/members/' + account + '/revoke';
    for (const [result, status] of [['revoked', 204], ['forbidden', 403], ['unauthenticated', 401], [new Error('database unavailable'), 503]]) {
        const { request, membershipCalls } = fixture({ membershipResult: result });
        const csrf = JSON.parse((await request('/auth/csrf', { cookie: sessionCookie })).body).csrfToken;
        const headers = { cookie: sessionCookie, origin, 'x-csrf-token': csrf };
        assert.equal((await request(path, {}, 'POST')).statusCode, 401);
        assert.equal((await request(path, { ...headers, origin: 'https://evil.example' }, 'POST')).statusCode, 403);
        assert.equal((await request(path, { cookie: sessionCookie, origin }, 'POST')).statusCode, 403);
        assert.equal((await request(path + '?actor=other', headers, 'POST')).statusCode, 400);
        assert.deepEqual(membershipCalls, []);
        assert.equal((await request(path, headers, 'POST')).statusCode, status);
        assert.deepEqual(membershipCalls, [[session, household, account]]);
    }
});

test('household provisioning enforces session, CSRF, target IDs and invitation body', async () => {
    const home = '20000000-0000-0000-0000-000000000001';
    const account = '10000000-0000-0000-0000-000000000002';
    const learner = '30000000-0000-0000-0000-000000000001';
    const invitation = '40000000-0000-0000-0000-000000000001';
    const subject = '50000000-0000-0000-0000-000000000001';
    const calls = [];
    let allowSubject = true;
    let cancellation = 'cancelled';
    let assignmentResult = 'created';
    const accountView = { accountId: account, households: [], members: [], invitations: [] };
    const data = {
        async read(value) { return value === session ? {} : null; },
        async readAccount(value) { return value === session ? accountView : null; },
        async setGuardianAssignment(...args) { calls.push(['assignment', ...args]); return assignmentResult; },
        async cancelInvitation(...args) { calls.push(['cancel', ...args]); return cancellation; },
        async createHousehold(...args) { calls.push(['household', ...args]); return home; },
        async createLearner(...args) { calls.push(['learner', ...args]); return learner; },
        async createSubject(...args) { calls.push(['subject', ...args]); return allowSubject ? subject : null; },
        async inviteMember(...args) { calls.push(['invite', ...args]); return invitation; },
        async acceptInvitation(...args) { calls.push(['accept', ...args]); return 'created'; },
    };
    const handler = createAuthHandler({ identity: {}, data, origin, csrfSecret: Buffer.alloc(32, 1) });
    async function request(url, headers, method = 'POST', body = '') {
        const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(value) { this.body = value; } };
        await handler({ url, headers, method, async *[Symbol.asyncIterator]() { yield Buffer.from(body); } }, response);
        return response;
    }
    const csrf = JSON.parse((await request('/auth/csrf', { cookie: sessionCookie }, 'GET')).body).csrfToken;
    const headers = { cookie: sessionCookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json' };
    const invite = '/api/households/' + home + '/invitations';
    const subjectPath = '/api/households/' + home + '/learners/' + learner + '/subjects';
    assert.equal((await request(subjectPath, {})).statusCode, 401);
    assert.equal((await request(subjectPath, { cookie: sessionCookie, origin })).statusCode, 403);
    assert.equal((await request(subjectPath.replace(learner, 'bad'), headers)).statusCode, 400);
    const payload = JSON.stringify({ accountId: account, learnerId: learner, role: 'guardian' });
    assert.equal((await request('/api/households', {})).statusCode, 401);
    assert.equal((await request('/api/households', { ...headers, origin: 'https://evil.example' })).statusCode, 403);
    assert.equal((await request('/api/households/bad/learners', headers)).statusCode, 400);
    assert.equal((await request(invite, headers, 'POST', JSON.stringify({ accountId: account, learnerId: learner, role: 'owner' }))).statusCode, 400);
    assert.equal((await request(invite, headers, 'POST', 'x'.repeat(4097))).statusCode, 413);
    assert.deepEqual(calls, []);
    for (const [path, id, body] of [
        ['/api/households', home, ''],
        ['/api/households/' + home + '/learners', learner, ''],
        [subjectPath, subject, ''],
        [invite, invitation, payload],
    ]) {
        const response = await request(path, headers, 'POST', body);
        assert.equal(response.statusCode, 201);
        assert.deepEqual(JSON.parse(response.body), { id });
    }
    assert.equal((await request('/api/invitations/' + invitation + '/accept', headers)).statusCode, 204);
    assert.deepEqual(calls, [
        ['household', session], ['learner', session, home],
        ['subject', session, home, learner],
        ['invite', session, home, account, 'guardian', learner], ['accept', session, invitation],
    ]);
    const view = await request('/api/account', headers, 'GET');
    assert.equal(view.statusCode, 200);
    assert.equal(view.headers['Cache-Control'], 'no-store');
    assert.deepEqual(JSON.parse(view.body), accountView);
    assert.equal((await request('/api/account', {}, 'GET')).statusCode, 401);
    assert.equal((await request('/api/account?accountId=other', headers, 'GET')).statusCode, 400);
    assert.equal((await request('/api/account', { cookie: '__Host-learnforge-session=' + fresh }, 'GET')).statusCode, 401);
    const cancel = '/api/invitations/' + invitation + '/cancel';
    assert.equal((await request(cancel, {})).statusCode, 401);
    assert.equal((await request(cancel, { ...headers, origin: 'https://evil.example' })).statusCode, 403);
    assert.equal((await request(cancel, { cookie: sessionCookie, origin })).statusCode, 403);
    assert.equal((await request(cancel + '?actor=other', headers)).statusCode, 400);
    assert.equal((await request(cancel.replace(invitation, 'bad'), headers)).statusCode, 400);
    assert.equal((await request(cancel, headers)).statusCode, 204);
    assert.deepEqual(calls.at(-1), ['cancel', session, invitation]);
    for (const [result, status] of [['forbidden', 403], ['unauthenticated', 401], ['unexpected', 503]]) {
        cancellation = result;
        assert.equal((await request(cancel, headers)).statusCode, status);
    }
    const assign = '/api/households/' + home + '/members/' + account + '/learners/' + learner + '/assign';
    assert.equal((await request(assign, {})).statusCode, 401);
    assert.equal((await request(assign, { cookie: sessionCookie, origin })).statusCode, 403);
    assert.equal((await request(assign.replace(account, 'bad'), headers)).statusCode, 400);
    assert.equal((await request(assign.replace(learner, 'bad'), headers)).statusCode, 400);
    assert.equal((await request(assign, headers)).statusCode, 204);
    assert.deepEqual(calls.at(-1), ['assignment', session, home, account, learner, true]);
    assignmentResult = 'revoked';
    assert.equal((await request(assign.replace('/assign', '/unassign'), headers)).statusCode, 204);
    assert.deepEqual(calls.at(-1), ['assignment', session, home, account, learner, false]);
    assignmentResult = 'forbidden';
    assert.equal((await request(assign, headers)).statusCode, 403);
    allowSubject = false;
    assert.equal((await request(subjectPath, headers)).statusCode, 403);
});


test('household backup import requires owner authorization and remaps empty learner groups', async () => {
    const home = '20000000-0000-0000-0000-000000000001';
    const calls = [];
    let role = 'owner';
    let outcome = 'created';
    const data = {
        async read(value) { return value === session ? {} : null; },
        async readAccount(value) { return value === session ? {households: [{id: home, role}]} : null; },
        async importHousehold(value, target, groups) {
            calls.push([value, target, groups]);
            return {status: outcome, groups: groups.map(g => ({learnerId: g.learner.id, subjectIds: []}))};
        }
    };
    const handler = createAuthHandler({identity: {}, data, origin, csrfSecret: Buffer.alloc(32, 1)});
    async function request(url, headers, method = 'POST', body = '') {
        const response = {headers: {}, setHeader(k,v) { this.headers[k] = v; }, end(value) { this.body = value; }};
        await handler({url, headers, method, async *[Symbol.asyncIterator]() { yield Buffer.from(body); }}, response);
        return response;
    }
    const csrfToken = JSON.parse((await request('/auth/csrf', {cookie: sessionCookie}, 'GET')).body).csrfToken;
    const headers = {cookie: sessionCookie, origin, 'x-csrf-token': csrfToken, 'content-type': 'application/json'};
    const path = '/api/households/' + home + '/import';
    const body = JSON.stringify({schema: 'adaptive-learning-os/full-v1', learners: [{name: ' Same ', subjects: []}, {name: 'Same', subjects: []}]});
    assert.equal((await request(path, {}, 'POST', body)).statusCode, 401);
    assert.equal((await request(path, {...headers, origin: 'https://evil.example'}, 'POST', body)).statusCode, 403);
    assert.equal((await request(path, {...headers, 'content-type': 'text/plain'}, 'POST', body)).statusCode, 415);
    role = 'guardian';
    assert.equal((await request(path, headers, 'POST', body)).statusCode, 403);
    role = 'owner';
    assert.equal((await request(path, headers, 'POST', '{}')).statusCode, 400);
    assert.equal((await request(path, headers, 'POST', 'x'.repeat(32 * 1024 * 1024 + 1))).statusCode, 413);
    assert.equal(calls.length, 0);
    const result = await request(path, headers, 'POST', body);
    assert.equal(result.statusCode, 201);
    const groups = calls[0][2];
    assert.deepEqual(groups.map(g => g.learner.name), ['Same', 'Same']);
    assert.notEqual(groups[0].learner.id, groups[1].learner.id);
    assert.deepEqual(JSON.parse(result.body).groups, groups.map(g => ({learnerId: g.learner.id, subjectIds: []})));
    outcome = 'forbidden';
    assert.equal((await request(path, headers, 'POST', body)).statusCode, 403);
    outcome = 'unauthenticated';
    assert.equal((await request(path, headers, 'POST', body)).statusCode, 401);
});

test('scope data endpoint binds session and all selectors, rejects unauthorized or malformed requests', async () => {
    const ids = ['10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003'];
    const path = '/api/households/' + ids[0] + '/learners/' + ids[1] + '/subjects/' + ids[2] + '/data';
    const epoch = '50000000-0000-0000-0000-000000000005';
    const calls = [];
    let result = { status: 'ok', payload: { attempts: [] }, revision: 7, epoch };
    const handler = createAuthHandler({ identity: {}, data: { async readScope(...args) {
        calls.push(args);
        if (result instanceof Error) throw result;
        return result;
    } }, origin, csrfSecret: Buffer.alloc(32, 1) });
    async function request(url, cookie = sessionCookie) {
        const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = body; } };
        await handler({ url, headers: { cookie }, method: 'GET' }, response);
        return response;
    }
    assert.equal((await request(path, '')).statusCode, 401);
    assert.equal((await request(path + '?extra=1')).statusCode, 400);
    assert.equal((await request(path.replace(ids[1], 'bad'))).statusCode, 400);
    assert.equal(calls.length, 0);
    const valid = await request(path);
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.headers['Cache-Control'], 'no-store');
    assert.deepEqual(JSON.parse(valid.body), { payload: { attempts: [] }, revision: 7, epoch });
    assert.deepEqual(calls[0], [session, ...ids]);
    result = { status: 'ok', payload: null, revision: 0, epoch };
    assert.deepEqual(JSON.parse((await request(path)).body), { payload: null, revision: 0, epoch });
    result = { status: 'not_found' };
    assert.equal((await request(path)).statusCode, 404);
    result = { status: 'unauthenticated' };
    assert.equal((await request(path)).statusCode, 401);
    result = new Error('database unavailable');
    assert.equal((await request(path)).statusCode, 503);
});


test('scope synchronization requires CSRF, visibility and validated scoped payload', async () => {
    const ids = ['10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003'];
    const path = `/api/households/${ids[0]}/learners/${ids[1]}/subjects/${ids[2]}/data`;
    const operationId = '40000000-0000-0000-0000-000000000004';
    const payload = { subject: { id: ids[2], learnerId: ids[1], name: 'Math', material: '', materialVersion: 0,
        createdAt: '2026-01-01T00:00:00.000Z', concepts: [], questions: [] }, versions: [], attempts: [] };
    const epoch = '50000000-0000-0000-0000-000000000005';
    const body = { epoch, operationId, baseRevision: 0, payload };
    const calls = [];
    let visibility = 'ok', result = { status: 'ok', revision: 1 };
    const handler = createAuthHandler({ identity: {}, data: {
        async read() { return {}; },
        async readScope(...args) { calls.push(['read', ...args]); return { status: visibility }; },
        async syncScope(...args) { calls.push(['sync', ...args]); if (result instanceof Error) throw result; return result; }
    }, origin, csrfSecret: Buffer.alloc(32, 1) });
    async function request(url, headers, value, method = 'POST') {
        const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = body; } };
        await handler({ url, headers, method, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(value)); } }, response);
        return response;
    }
    const csrfToken = JSON.parse((await request('/auth/csrf', { cookie: sessionCookie }, null, 'GET')).body).csrfToken;
    const headers = { cookie: sessionCookie, origin, 'x-csrf-token': csrfToken, 'content-type': 'application/json' };
    assert.equal((await request(path, {}, body)).statusCode, 401);
    assert.equal((await request(path, {...headers, origin: 'https://evil.example'}, body)).statusCode, 403);
    assert.equal((await request(path + '?extra=1', headers, body)).statusCode, 400);
    assert.equal(calls.length, 0);
    visibility = 'not_found';
    assert.equal((await request(path, headers, body)).statusCode, 404);
    visibility = 'ok';
    assert.equal((await request(path, headers, {...body, epoch: 'bad'})).statusCode, 400);
    assert.equal((await request(path, headers, {...body, baseRevision: -1})).statusCode, 400);
    assert.equal((await request(path, headers, {...body, payload: {...payload, subject: {...payload.subject, learnerId: ids[0]}}})).statusCode, 400);
    assert.equal(calls.filter(call => call[0] === 'sync').length, 0);
    const valid = await request(path, headers, body);
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.headers['Cache-Control'], 'no-store');
    assert.deepEqual(calls.at(-1).slice(0, -1), ['sync', session, ...ids, epoch, operationId, 0]);
    for (const [outcome, status] of [['conflict', 409], ['immutable_history', 409], ['operation_mismatch', 409], ['resnapshot_required', 409], ['unauthenticated', 401], ['not_found', 404], ['invalid', 400]]) {
        result = { status: outcome };
        assert.equal((await request(path, headers, body)).statusCode, status);
    }
    result = new Error('database unavailable');
    assert.equal((await request(path, headers, body)).statusCode, 503);
});


test('subject deletion requires CSRF and a bounded revision, supports retries and conflicts', async () => {
    const ids = ['10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003'];
    const path = '/api/households/' + ids[0] + '/learners/' + ids[1] + '/subjects/' + ids[2] + '/data';
    const calls = [];
    let result = { status: 'deleted' };
    const handler = createAuthHandler({ identity: {}, data: {
        async read() { return {}; },
        async deleteSubject(...args) { calls.push(args); if (result instanceof Error) throw result; return result; }
    }, origin, csrfSecret: Buffer.alloc(32, 1) });
    async function request(url, headers, body, method = 'DELETE') {
        const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = body; } };
        await handler({ url, headers, method, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, response);
        return response;
    }
    const csrfToken = JSON.parse((await request('/auth/csrf', {cookie: sessionCookie}, null, 'GET')).body).csrfToken;
    const headers = {cookie: sessionCookie, origin, 'x-csrf-token': csrfToken, 'content-type': 'application/json'};
    const body = {expectedRevision: 0};
    assert.equal((await request(path, {}, body)).statusCode, 401);
    assert.equal((await request(path, {...headers, origin: 'https://evil.example'}, body)).statusCode, 403);
    assert.equal((await request(path, headers, {expectedRevision: -1})).statusCode, 400);
    assert.equal((await request(path, headers, {expectedRevision: 0, extra: true})).statusCode, 400);
    assert.equal((await request(path, headers, {extra: 'x'.repeat(1024)})).statusCode, 413);
    assert.equal(calls.length, 0);
    const deleted = await request(path, headers, body);
    assert.equal(deleted.statusCode, 204);
    assert.equal(deleted.headers['Cache-Control'], 'no-store');
    assert.equal((await request(path, headers, body)).statusCode, 204);
    assert.deepEqual(calls.at(-1), [session, ...ids, 0]);
    for (const [outcome, status] of [['conflict', 409], ['unauthenticated', 401], ['not_found', 404], ['invalid', 400], ['unknown', 503]]) {
        result = {status: outcome, revision: 3};
        assert.equal((await request(path, headers, body)).statusCode, status);
    }
    result = new Error('database unavailable');
    assert.equal((await request(path, headers, body)).statusCode, 503);
});


test('identity storage failure returns 503 without replacing or clearing the session', async () => {
    const { request, revoked } = fixture({ identityFailure: new IdentityStorageError('unavailable') });
    const start = await request('/auth/login', { cookie: sessionCookie });
    const login = start.headers['Set-Cookie'].split(';')[0];
    const headers = { cookie: `${sessionCookie}; ${login}` };
    const callback = await request('/auth/callback?code=valid', headers);
    assert.equal(callback.statusCode, 503);
    assert.match(callback.headers['Set-Cookie'], /^__Host-learnforge-login=;/);
    assert.equal((await request('/auth/callback?code=valid', headers)).statusCode, 400);
    const csrf = JSON.parse((await request('/auth/csrf', { cookie: sessionCookie })).body).csrfToken;
    const logout = await request('/auth/logout', { cookie: sessionCookie, origin, 'x-csrf-token': csrf }, 'POST');
    assert.equal(logout.statusCode, 503);
    assert.equal(logout.headers['Set-Cookie'], undefined);
    assert.deepEqual(revoked, []);
});


test('household encryption migration is owner-only and CSRF protected', async () => {
    const home = '20000000-0000-0000-0000-000000000001';
    const calls = [];
    let role = 'owner';
    let outcome = 'ok';
    const data = {
        async read(value) { return value === session ? {} : null; },
        async readAccount(value) { return value === session ? { households: [{ id: home, role }] } : null; },
        async enableHouseholdEncryption(...args) {
            calls.push(args);
            if (outcome === 'error') throw new Error('KMS failure');
            return { status: outcome };
        },
    };
    const handler = createAuthHandler({ identity: {}, data, origin, csrfSecret: Buffer.alloc(32, 1) });
    async function request(url, headers, method = 'POST') {
        const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(value) { this.body = value; } };
        await handler({ url, headers, method }, response);
        return response;
    }
    const csrf = JSON.parse((await request('/auth/csrf', { cookie: sessionCookie }, 'GET')).body).csrfToken;
    const headers = { cookie: sessionCookie, origin, 'x-csrf-token': csrf };
    const path = '/api/households/' + home + '/encryption';
    assert.equal((await request(path, {})).statusCode, 401);
    assert.equal((await request(path, { cookie: sessionCookie, origin })).statusCode, 403);
    assert.equal((await request(path + '?actor=other', headers)).statusCode, 400);
    assert.equal((await request(path.replace(home, 'bad'), headers)).statusCode, 400);
    role = 'guardian';
    assert.equal((await request(path, headers)).statusCode, 403);
    assert.deepEqual(calls, []);
    role = 'owner';
    assert.equal((await request(path, headers)).statusCode, 204);
    assert.deepEqual(calls, [[session, home]]);
    for (const [result, status] of [['unauthenticated', 401], ['forbidden', 403], ['unexpected', 503], ['error', 503]]) {
        outcome = result;
        assert.equal((await request(path, headers)).statusCode, status);
    }
});

test('oversized bodies receive 413 over a real connection and leave the server usable', async () => {
    const home = '00000000-0000-4000-8000-000000000001';
    const writes = [];
    const data = {
        async read() { return {}; },
        async readAccount() { return { households: [{ id: home, role: 'owner' }] }; },
        async readScope() { return { status: 'ok' }; },
        async deleteSubject(...args) { writes.push(args); return { status: 'deleted' }; },
        async importHousehold(...args) { writes.push(args); },
        async inviteMember(...args) { writes.push(args); },
        async syncScope(...args) { writes.push(args); },
    };
    const server = createServer(createAuthHandler({ identity: {}, data, origin, csrfSecret: Buffer.alloc(32, 1) }));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const call = (path, method, headers, body) => new Promise((resolve, reject) => {
        const outgoing = httpRequest({ host: '127.0.0.1', port: server.address().port, path, method,
            headers: { ...headers, 'content-length': Buffer.byteLength(body ?? '') } }, response => {
            let text = '';
            response.on('data', chunk => { text += chunk; });
            response.on('end', () => resolve({ status: response.statusCode, text }));
        });
        outgoing.on('error', reject);
        outgoing.end(body);
    });
    try {
        const csrf = JSON.parse((await call('/auth/csrf', 'GET', { cookie: sessionCookie })).text).csrfToken;
        const headers = { cookie: sessionCookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json' };
        const scope = `/api/households/${home}/learners/${home}/subjects/${home}/data`;
        const large = Buffer.alloc(34 * 1024 * 1024, 32);
        for (const [path, method, body] of [
            [scope, 'DELETE', Buffer.alloc(300000, 32)], [scope, 'POST', large],
            [`/api/households/${home}/import`, 'POST', large],
            [`/api/households/${home}/invitations`, 'POST', Buffer.alloc(300000, 32)],
        ]) assert.equal((await call(path, method, headers, body)).status, 413, `${method} ${path}`);
        assert.deepEqual(writes, []);
        assert.equal((await call(scope, 'DELETE', headers, JSON.stringify({ expectedRevision: 0 }))).status, 204);
        assert.equal(writes.length, 1);
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('unfinished logins cannot block others, and login cookies resist reuse and tampering', async () => {
    const finished = [];
    const identity = {
        async begin() { return { url: new URL('https://issuer.example/authorize'), transaction: { verifier: 'private-verifier' } }; },
        async finish(url, transaction, previous) { finished.push([transaction, previous]); return fresh; },
    };
    const make = (secret, maxUsedLogins) => createAuthHandler({ identity, data: {}, origin, csrfSecret: Buffer.alloc(32, secret), maxUsedLogins });
    const call = async (handler, url, headers = {}) => {
        const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end() {} };
        await handler({ url, headers, method: 'GET' }, response);
        return response;
    };
    const login = async handler => (await call(handler, '/auth/login')).headers['Set-Cookie'].split(';')[0];
    const handler = make(1, 2);
    const first = await login(handler);
    for (let index = 0; index < 1500; index++) assert.equal((await call(handler, '/auth/login')).statusCode, 303);
    assert.ok(!Buffer.from(first.split('=')[1], 'base64url').includes('private-verifier'));
    assert.ok(first.length < 1024);
    const callback = '/auth/callback?code=valid';
    const last = first.at(-3) === 'A' ? 'B' : 'A';
    assert.equal((await call(handler, callback, { cookie: first.slice(0, -3) + last + first.slice(-2) })).statusCode, 400);
    assert.equal((await call(make(2), callback, { cookie: first })).statusCode, 400);
    assert.equal((await call(handler, callback, { cookie: first })).statusCode, 303);
    assert.equal((await call(handler, callback, { cookie: first })).statusCode, 400);
    assert.deepEqual(finished, [[{ verifier: 'private-verifier' }, null]]);
    // A full reuse list drops its oldest entry instead of refusing a new login.
    for (let index = 0; index < 5; index++) {
        const next = await login(handler);
        assert.equal((await call(handler, callback, { cookie: next })).statusCode, 303);
        assert.equal((await call(handler, callback, { cookie: next })).statusCode, 400);
    }
});

test('expired login cookies are rejected', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const { request } = fixture();
    const start = await request('/auth/login', {});
    const cookie = start.headers['Set-Cookie'].split(';')[0];
    t.mock.timers.tick(300 * 1000);
    assert.equal((await request('/auth/callback?code=valid', { cookie })).statusCode, 400);
});
