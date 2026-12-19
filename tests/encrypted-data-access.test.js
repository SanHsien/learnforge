import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataAccess } from '../server/data-access.js';
import { createFamilyEnvelope } from '../server/family-envelope.js';

const token = 'a'.repeat(43);
const scope = {
    householdId: '20000000-0000-0000-0000-000000000001',
    learnerId: '30000000-0000-0000-0000-000000000003',
    subjectId: '40000000-0000-0000-0000-000000000004',
};
const ids = Object.values(scope);
const epoch = '50000000-0000-0000-0000-000000000005';
const operation = '60000000-0000-0000-0000-000000000006';
const payload = { subject: { name: 'synthetic-private-material' }, attempts: [], versions: [] };

function fixture({ prepared = { status: 'prepared', revision: 0, payload: null, encrypted: false }, finished = { status: 'ok', revision: 1 }, snapshot, migrationPrepared, migrationFinished = { status: 'ok' }, importPrepared = { status: 'ok', required: true }, importFinished = { status: 'created', groups: [{ learnerId: scope.learnerId, subjectIds: [scope.subjectId] }] }, failWrap = false } = {}) {
    const queries = [];
    const calls = [];
    // Synthetic test-only KMS, with independently owned key buffers.
    const keys = new Map();
    const familyEnvelope = createFamilyEnvelope({
        async wrapKey({ householdId, context, key }) {
            calls.push(['wrap', householdId, context.toString()]);
            if (failWrap) throw new Error('KMS unavailable');
            const wrappedKey = Buffer.from(String(keys.size));
            keys.set(wrappedKey.toString(), { key: Buffer.from(key), householdId, context: Buffer.from(context) });
            return { keyId: 'synthetic-key', wrappedKey };
        },
        async unwrapKey({ householdId, context, keyId, wrappedKey }) {
            calls.push(['unwrap', householdId, context.toString()]);
            const record = keys.get(wrappedKey.toString());
            assert.equal(keyId, 'synthetic-key');
            assert.equal(householdId, record.householdId);
            assert.deepEqual(context, record.context);
            return Buffer.from(record.key);
        },
    });
    const client = {
        async query(sql, params) {
            queries.push([sql, params]);
            if (sql.includes('prepare_household_import')) return { rows: [{ result: importPrepared }] };
            if (sql.includes('import_encrypted_household')) return { rows: [{ result: importFinished }] };
            if (sql.includes('prepare_household_encryption')) return { rows: [{ result: migrationPrepared }] };
            if (sql.includes('finish_household_encryption')) return { rows: [{ result: migrationFinished }] };
            if (sql.includes('encrypted_sync_prepare')) return { rows: [{ result: prepared }] };
            if (sql.includes('encrypted_sync_finish')) return { rows: [{ result: finished }] };
            if (sql.includes('encrypted_sync_snapshot')) return { rows: [{ result: snapshot }] };
            return { rows: [] };
        },
        release() {},
    };
    const data = createDataAccess({ async connect() { return client; } }, { familyEnvelope });
    return { data, queries, calls, familyEnvelope };
}

test('encrypted sync transmits an opaque envelope and digest instead of scope plaintext', async () => {
    const { data, queries, calls, familyEnvelope } = fixture();
    assert.deepEqual(await data.syncScope(token, ...ids, epoch, operation, 0, payload), { status: 'ok', revision: 1 });
    const prepare = queries.find(([sql]) => sql.includes('encrypted_sync_prepare'))[1];
    const finish = queries.find(([sql]) => sql.includes('encrypted_sync_finish'))[1];
    assert.equal(prepare[6].length, 32);
    assert.deepEqual(finish.slice(0, 7), prepare);
    assert.equal(finish[8], true);
    assert.ok(!JSON.stringify(queries).includes(payload.subject.name));
    assert.deepEqual(await familyEnvelope.decrypt({ ...scope, revision: 1 }, JSON.parse(finish[7])), payload);
    assert.equal(calls[0][0], 'wrap');
    assert.equal(queries.at(-1)[0], 'COMMIT');
});

test('authorization denial and replay do not invoke KMS or finalize a write', async () => {
    for (const prepared of [{ status: 'not_found' }, { status: 'unauthenticated' }, { status: 'ok', revision: 1 }, { status: 'operation_mismatch' }]) {
        const { data, queries, calls } = fixture({ prepared });
        assert.deepEqual(await data.syncScope(token, ...ids, epoch, operation, 0, payload), prepared);
        assert.equal(calls.length, 0);
        assert.ok(!queries.some(([sql]) => sql.includes('encrypted_sync_finish')));
    }
});

test('KMS failure rolls back without sending a ciphertext write', async () => {
    const { data, queries } = fixture({ failWrap: true });
    await assert.rejects(data.syncScope(token, ...ids, epoch, operation, 0, payload), /KMS unavailable/);
    assert.equal(queries.at(-1)[0], 'ROLLBACK');
    assert.ok(!queries.some(([sql]) => sql.includes('encrypted_sync_finish')));
});

test('encrypted snapshots and replay conflicts decrypt with the stored scope revision', async () => {
    const snapshot = { status: 'ok', epoch, revision: 2, encrypted: true };
    const prepared = { ...snapshot, status: 'conflict' };
    const { data, queries, familyEnvelope } = fixture({ snapshot, prepared });
    snapshot.payload = await familyEnvelope.encrypt({ ...scope, revision: 2 }, payload);
    prepared.payload = snapshot.payload;
    assert.deepEqual(await data.readScope(token, ...ids), { status: 'ok', epoch, revision: 2, payload });
    const conflict = await data.syncScope(token, ...ids, epoch, operation, 0, payload);
    assert.equal(conflict.status, 'conflict');
    assert.equal(conflict.revision, 2);
    assert.deepEqual(conflict.payload, payload);
    assert.ok(!queries.some(([sql]) => sql.includes('encrypted_sync_finish')));
});

test('household migration encrypts existing scopes at their original revisions', async () => {
    const { data, queries, familyEnvelope } = fixture({
        migrationPrepared: { status: 'ok', required: false, scopes: [{ ...scope, revision: 4, payload }] },
    });
    assert.deepEqual(await data.enableHouseholdEncryption(token, scope.householdId), { status: 'ok' });
    const finish = queries.find(([sql]) => sql.includes('finish_household_encryption'))[1];
    const [entry] = JSON.parse(finish[1]);
    assert.deepEqual(Object.keys(entry).sort(), ['envelope', 'learnerId', 'revision', 'subjectId']);
    assert.equal(entry.revision, 4);
    assert.ok(!JSON.stringify(queries).includes(payload.subject.name));
    assert.deepEqual(await familyEnvelope.decrypt({ ...scope, revision: 4 }, entry.envelope), payload);
    assert.equal(queries.at(-1)[0], 'COMMIT');
});

test('household migration authorizes before KMS and rolls back on encryption failure', async () => {
    const denied = fixture({ migrationPrepared: { status: 'forbidden' } });
    assert.deepEqual(await denied.data.enableHouseholdEncryption(token, scope.householdId), { status: 'forbidden' });
    assert.equal(denied.calls.length, 0);
    assert.ok(!denied.queries.some(([sql]) => sql.includes('finish_household_encryption')));
    const failure = fixture({
        migrationPrepared: { status: 'ok', scopes: [{ ...scope, revision: 4, payload }] },
        failWrap: true,
    });
    await assert.rejects(failure.data.enableHouseholdEncryption(token, scope.householdId), /KMS unavailable/);
    assert.equal(failure.queries.at(-1)[0], 'ROLLBACK');
    assert.ok(!failure.queries.some(([sql]) => sql.includes('finish_household_encryption')));
});
const importPayload = {
    subject: { id: scope.subjectId, learnerId: scope.learnerId, name: 'Subject' },
    attempts: [{ private: 'synthetic-private-import' }],
    versions: [],
};
const importGroups = [{ learner: { id: scope.learnerId, name: 'Learner' }, scopes: [importPayload] }];

test('encrypted import sends only metadata and revision-one ciphertext', async () => {
    const { data, queries, familyEnvelope } = fixture();
    assert.deepEqual(await data.importHousehold(token, scope.householdId, importGroups),
        { status: 'created', groups: [{ learnerId: scope.learnerId, subjectIds: [scope.subjectId] }] });
    const [group] = JSON.parse(queries.find(([sql]) => sql.includes('import_encrypted_household'))[1][1]);
    assert.deepEqual(group.learner, importGroups[0].learner);
    assert.deepEqual(group.scopes[0].subject, importPayload.subject);
    assert.deepEqual(Object.keys(group.scopes[0]).sort(), ['envelope', 'subject']);
    assert.ok(!JSON.stringify(queries).includes('synthetic-private-import'));
    assert.deepEqual(await familyEnvelope.decrypt({ ...scope, revision: 1 }, group.scopes[0].envelope), importPayload);
    assert.equal(queries.at(-1)[0], 'COMMIT');
});

test('encrypted import authorizes before encryption and rolls back failures', async () => {
    const denied = fixture({ importPrepared: { status: 'forbidden' } });
    assert.deepEqual(await denied.data.importHousehold(token, scope.householdId, importGroups), { status: 'forbidden' });
    assert.equal(denied.calls.length, 0);
    assert.ok(!denied.queries.some(([sql]) => sql.includes('import_encrypted_household')));
    const failure = fixture({ failWrap: true });
    await assert.rejects(failure.data.importHousehold(token, scope.householdId, importGroups), /KMS unavailable/);
    assert.equal(failure.queries.at(-1)[0], 'ROLLBACK');
    assert.ok(!failure.queries.some(([sql]) => sql.includes('import_encrypted_household')));
    const invalid = fixture({ importFinished: { status: 'forbidden' } });
    await assert.rejects(invalid.data.importHousehold(token, scope.householdId, importGroups), /finalization failed/);
    assert.equal(invalid.queries.at(-1)[0], 'ROLLBACK');
});
