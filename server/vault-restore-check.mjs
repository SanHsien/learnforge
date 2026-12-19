import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { exerciseEncryptedHttpSync } from './vault-http-sync-check.mjs';
import { exerciseEncryptedBrowserSync } from './vault-browser-sync-check.mjs';

function postgres(command, args, input) {
    return execFileSync('sudo', ['-u', 'postgres', command, ...args], {
        input, maxBuffer: 32 * 1024 * 1024, timeout: 30000,
    });
}

function query(database, sql) {
    return postgres('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', database], sql)
        .toString('utf8').trim();
}

// The fixture may only clone the explicitly named disposable CI database.
export async function exerciseEncryptedRestore({ scope, payload, envelope, service, rotateKey }) {
    const base = process.env.LEARNFORGE_TEST_PG_BASE;
    assert.equal(base, 'learnforge_ci', 'The disposable PostgreSQL CI database is required');
    const suffix = randomUUID().replaceAll('-', '');
    const source = 'lf_vault_src_' + suffix;
    const restored = 'lf_vault_dst_' + suffix;
    const account = randomUUID();
    const digest = randomBytes(32).toString('hex');
    const { householdId, learnerId, subjectId } = scope;
    const ids = [householdId, learnerId, subjectId].map(id => "'" + id + "'").join(',');
    const envelopeSql = JSON.stringify(envelope).replaceAll("'", "''");
    const readScope = database => JSON.parse(query(database,
        `SELECT jsonb_build_object('encrypted',encrypted,'revision',revision,'payload',payload)
          FROM learnforge.learning_scopes WHERE (household_id,learner_id,subject_id) = (${ids});`));
    let sourceCreated = false;
    let restoredCreated = false;
    try {
        postgres('createdb', ['-T', base, source]);
        sourceCreated = true;
        postgres('createdb', [restored]);
        restoredCreated = true;
        query(source, `
            INSERT INTO learnforge.accounts(id,issuer,subject)
                VALUES ('${account}','vault-restore','${account}');
            INSERT INTO learnforge.households(id) VALUES ('${householdId}');
            INSERT INTO learnforge.memberships(household_id,account_id,role)
                VALUES ('${householdId}','${account}','owner');
            INSERT INTO learnforge.sessions(token_digest,account_id,expires_at)
                VALUES (decode('${digest}','hex'),'${account}',now()+interval '1 hour');
            INSERT INTO learnforge.learners(household_id,id) VALUES ('${householdId}','${learnerId}');
            INSERT INTO learnforge.subjects(household_id,learner_id,id) VALUES (${ids});
        `);
        const syncScope = { ...scope, subjectId: randomUUID() };
        query(source, `INSERT INTO learnforge.subjects(household_id,learner_id,id)
            VALUES ('${householdId}','${learnerId}','${syncScope.subjectId}');`);
        await exerciseEncryptedHttpSync({ database: source, scope: syncScope, service, account, query });
        // Vault grants access only to the original household key.
        const browserScope = { householdId, learnerId, subjectId: randomUUID() };
        query(source, `INSERT INTO learnforge.subjects(household_id,learner_id,id)
            VALUES ('${householdId}','${learnerId}','${browserScope.subjectId}');`);
        await exerciseEncryptedBrowserSync({ database: source, scope: browserScope, service, account, query });
        const result = JSON.parse(query(source, `
            BEGIN;
            SET LOCAL ROLE learnforge_app;
            SET LOCAL learnforge.session_digest = '${digest}';
            SELECT learnforge.encrypted_sync_finish(${ids},
                (learnforge.encrypted_sync_snapshot(${ids})->>'epoch')::uuid,
                '${randomUUID()}',0,sha256(convert_to('synthetic vault restore','UTF8')),
                '${envelopeSql}'::jsonb,true);
            COMMIT;
        `));
        assert.deepEqual(result, { status: 'ok', revision: scope.revision });
        const stored = readScope(source);
        assert.deepEqual(stored, { encrypted: true, revision: scope.revision, payload: envelope });
        const archive = postgres('pg_dump', ['-Fc', source]);
        const dumpData = postgres('pg_restore', ['--data-only', '--file=-'], archive).toString('utf8');
        assert.ok(!dumpData.includes(payload.notes[0]), 'Plaintext present in PostgreSQL backup');
        await rotateKey();
        postgres('pg_restore', ['--exit-on-error', '-d', restored], archive);
        const recovered = readScope(restored);
        assert.deepEqual(recovered, stored);
        assert.deepEqual(await service.decrypt(scope, recovered.payload), payload);
        await assert.rejects(service.decrypt({ ...scope, revision: scope.revision + 1 }, recovered.payload));
        await assert.rejects(service.decrypt({ ...scope, householdId: randomUUID() }, recovered.payload));
        await assert.rejects(service.decrypt({ ...scope, subjectId: randomUUID() }, recovered.payload));
    } finally {
        try {
            if (restoredCreated) postgres('dropdb', [restored]);
        } finally {
            if (sourceCreated) postgres('dropdb', [source]);
        }
    }
    console.log('Vault-backed PostgreSQL encrypted restore checks passed');
}
