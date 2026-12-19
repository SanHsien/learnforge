import { sessionDigest } from './identity.js';
import { createHash } from 'node:crypto';
import { preservesScopeHistory } from './scope-history.js';

function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (value !== null && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
    }
    return JSON.stringify(value);
}

export function createDataAccess(pool, { beforeCommit = async () => {}, familyEnvelope } = {}) {
    async function decodeSnapshot(result, scope) {
        const { encrypted, ...snapshot } = result;
        if (encrypted === true) {
            if (!familyEnvelope) throw new Error('Encrypted scope requires KMS');
            snapshot.payload = await familyEnvelope.decrypt({ ...scope, revision: snapshot.revision }, snapshot.payload);
        }
        return snapshot;
    }
    async function encryptedSync(client, scope, epoch, operationId, baseRevision, payload) {
        const proposed = JSON.parse(JSON.stringify(payload));
        const digest = createHash('sha256').update(canonicalJson(proposed)).digest();
        const args = [scope.householdId, scope.learnerId, scope.subjectId, epoch, operationId, baseRevision, digest];
        const { rows: [row] } = await client.query(
            'SELECT learnforge.encrypted_sync_prepare($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::bigint,$7::bytea) AS result', args);
        const prepared = row.result;
        if (prepared.status !== 'prepared') return decodeSnapshot(prepared, scope);
        let envelope = null;
        let historyPreserved = false;
        if (prepared.revision === baseRevision) {
            const current = await decodeSnapshot(prepared, scope);
            historyPreserved = preservesScopeHistory(current.payload, proposed);
            if (historyPreserved) {
                envelope = await familyEnvelope.encrypt({ ...scope, revision: baseRevision + 1 }, proposed);
            }
        }
        const { rows: [finished] } = await client.query(
            'SELECT learnforge.encrypted_sync_finish($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::bigint,$7::bytea,$8::jsonb,$9::boolean) AS result',
            [...args, envelope === null ? null : JSON.stringify(envelope), historyPreserved]);
        return decodeSnapshot(finished.result, scope);
    }
    async function transaction(session, begin, operation) {
        const digest = sessionDigest(session).toString('hex');
        const client = await pool.connect();
        let discard;
        try {
            await client.query(begin);
            await client.query('SET LOCAL ROLE learnforge_app');
            await client.query("SELECT set_config('learnforge.session_digest', $1, true)", [digest]);
            const result = await operation(client);
            await beforeCommit(client);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            try { await client.query('ROLLBACK'); } catch (rollbackError) { discard = rollbackError; }
            throw error;
        } finally {
            client.release(discard);
        }
    }
    async function write(session, sql, args) {
        return transaction(session, 'BEGIN', async client => {
            const { rows: [row] } = await client.query(sql, args);
            return row.result;
        });
    }
    return {
        async enableHouseholdEncryption(session, householdId) {
            if (!familyEnvelope) throw new Error('Household encryption requires KMS');
            return transaction(session, 'BEGIN', async client => {
                const { rows: [row] } = await client.query(
                    'SELECT learnforge.prepare_household_encryption($1::uuid) AS result', [householdId]);
                const prepared = row.result;
                if (['forbidden', 'unauthenticated'].includes(prepared.status)) return { status: prepared.status };
                if (prepared.status !== 'ok' || !Array.isArray(prepared.scopes)) {
                    throw new Error('Invalid household encryption preparation');
                }
                const envelopes = [];
                for (const { learnerId, subjectId, revision, payload } of prepared.scopes) {
                    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Invalid scope revision');
                    const envelope = await familyEnvelope.encrypt({ householdId, learnerId, subjectId, revision }, payload);
                    envelopes.push({ learnerId, subjectId, revision, envelope });
                }
                const { rows: [finished] } = await client.query(
                    'SELECT learnforge.finish_household_encryption($1::uuid,$2::jsonb) AS result',
                    [householdId, JSON.stringify(envelopes)]);
                if (finished.result.status !== 'ok') throw new Error('Household encryption finalization failed');
                return { status: 'ok' };
            });
        },
        async importHousehold(session, householdId, groups) {
            if (familyEnvelope) {
                return transaction(session, 'BEGIN', async client => {
                    const { rows: [row] } = await client.query(
                        'SELECT learnforge.prepare_household_import($1::uuid) AS result', [householdId]);
                    const prepared = row.result;
                    if (['forbidden', 'unauthenticated'].includes(prepared.status)) return { status: prepared.status };
                    if (prepared.status !== 'ok') throw new Error('Invalid import authorization');
                    const encryptedGroups = [];
                    for (const { learner, scopes } of groups) {
                        const encryptedScopes = [];
                        for (const payload of scopes) {
                            const { id, learnerId, name } = payload.subject;
                            if (learnerId !== learner.id) throw new Error('Invalid scope learner');
                            const envelope = await familyEnvelope.encrypt({ householdId, learnerId, subjectId: id, revision: 1 }, payload);
                            encryptedScopes.push({ subject: { id, learnerId, name }, envelope });
                        }
                        encryptedGroups.push({ learner: { id: learner.id, name: learner.name }, scopes: encryptedScopes });
                    }
                    const { rows: [finished] } = await client.query(
                        'SELECT learnforge.import_encrypted_household($1::uuid,$2::jsonb) AS result',
                        [householdId, JSON.stringify(encryptedGroups)]);
                    if (finished.result.status !== 'created') throw new Error('Encrypted import finalization failed');
                    return finished.result;
                });
            }

            return write(session, 'SELECT learnforge.import_household($1::uuid, $2::jsonb) AS result',
                [householdId, JSON.stringify(groups)]);
        },
        async readAccount(session) {
            return transaction(session, 'BEGIN READ ONLY', async client => {
                const { rows: [row] } = await client.query('SELECT learnforge.read_account() AS result');
                return row.result;
            });
        },
        async setGuardianAssignment(session, householdId, accountId, learnerId, grantAccess) {
            return write(session, 'SELECT learnforge.set_guardian_assignment($1::uuid, $2::uuid, $3::uuid, $4::boolean) AS result',
                [householdId, accountId, learnerId, grantAccess]);
        },
        async cancelInvitation(session, invitationId) {
            return write(session, 'SELECT learnforge.cancel_invitation($1::uuid) AS result', [invitationId]);
        },
        async createHousehold(session) {
            return write(session, 'SELECT learnforge.create_household() AS result', []);
        },
        async createSubject(session, householdId, learnerId) {
            return write(session, 'SELECT learnforge.create_subject($1::uuid, $2::uuid) AS result', [householdId, learnerId]);
        },
        async createLearner(session, householdId) {
            return write(session, 'SELECT learnforge.create_learner($1::uuid) AS result', [householdId]);
        },
        async inviteMember(session, householdId, accountId, role, learnerId) {
            return write(session, 'SELECT learnforge.invite_member($1::uuid, $2::uuid, $3::text, $4::uuid) AS result',
                [householdId, accountId, role, learnerId]);
        },
        async acceptInvitation(session, invitationId) {
            return write(session, 'SELECT learnforge.accept_invitation($1::uuid) AS result', [invitationId]);
        },
        async revokeMembership(session, householdId, accountId) {
            return transaction(session, 'BEGIN', async client => {
                const { rows: [row] } = await client.query(
                    'SELECT learnforge.revoke_membership($1::uuid, $2::uuid) AS result',
                    [householdId, accountId]
                );
                return row.result;
            });
        },
        async deleteSubject(session, householdId, learnerId, subjectId, revision) {
            if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid deletion revision');
            return transaction(session, 'BEGIN', async client => {
                const { rows: [row] } = await client.query(
                    'SELECT learnforge.delete_subject($1::uuid, $2::uuid, $3::uuid, $4::bigint) AS result',
                    [householdId, learnerId, subjectId, revision]
                );
                const result = row.result;
                if (!['deleted', 'not_found', 'unauthenticated', 'invalid', 'conflict'].includes(result?.status))
                    throw new Error('Invalid deletion result');
                if (result.status === 'conflict' && (!Number.isSafeInteger(result.revision) || result.revision < 0))
                    throw new Error('Invalid deletion revision');
                return result;
            });
        },
        async syncScope(session, householdId, learnerId, subjectId, epoch, operationId, baseRevision, payload) {
            if (!Number.isSafeInteger(baseRevision) || baseRevision < 0) throw new Error('Invalid base revision');
            return transaction(session, 'BEGIN', async client => {
                const result = familyEnvelope ? await encryptedSync(client, { householdId, learnerId, subjectId }, epoch, operationId, baseRevision, payload) : (await client.query(
                    'SELECT learnforge.sync_scope_epoch($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::bigint, $7::jsonb) AS result',
                    [householdId, learnerId, subjectId, epoch, operationId, baseRevision, JSON.stringify(payload)]
                )).rows[0].result;
                if (!['unauthenticated', 'not_found', 'invalid', 'operation_mismatch', 'conflict', 'immutable_history', 'resnapshot_required', 'ok'].includes(result?.status)) {
                    throw new Error('Invalid sync result');
                }
                if (['conflict', 'immutable_history', 'ok'].includes(result.status) &&
                    (!Number.isSafeInteger(result.revision) || result.revision < 0)) {
                    throw new Error('Invalid sync revision');
                }
                return result;
            });
        },
        async readScope(session, householdId, learnerId, subjectId) {
            return transaction(session, 'BEGIN', async client => {
                const { rows: [row] } = await client.query(
                    familyEnvelope ? 'SELECT learnforge.encrypted_sync_snapshot($1::uuid, $2::uuid, $3::uuid) AS result' :
                        'SELECT learnforge.sync_snapshot($1::uuid, $2::uuid, $3::uuid) AS result',
                    [householdId, learnerId, subjectId]
                );
                const result = row.result;
                if (['unauthenticated', 'not_found'].includes(result?.status)) return result;
                if (result?.status !== 'ok' || typeof result.epoch !== 'string' ||
                    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.epoch))
                    throw new Error('Invalid scope snapshot');
                if (!Number.isSafeInteger(result.revision) || result.revision < 0) throw new Error('Invalid scope revision');
                return decodeSnapshot(result, { householdId, learnerId, subjectId });
            });
        },
        async read(session) {
            return transaction(session, 'BEGIN READ ONLY', async client => {
                const { rows: [result] } = await client.query(`
                    SELECT learnforge.is_session_active() AS active,
                        COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.household_id, l.id) FROM learnforge.learners l), '[]'::jsonb) AS learners,
                        COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.household_id, s.learner_id, s.id) FROM learnforge.subjects s), '[]'::jsonb) AS subjects
                `);
                return result.active ? { learners: result.learners, subjects: result.subjects } : null;
            });
        },
    };
}
