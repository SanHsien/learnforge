-- Synthetic household encryption migration regression.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO learnforge.accounts VALUES
 ('10000000-0000-0000-0000-000000000071','synthetic','migration-owner'),
 ('10000000-0000-0000-0000-000000000072','synthetic','migration-other');
INSERT INTO learnforge.sessions(token_digest,account_id,expires_at) VALUES
 (decode(repeat('71',32),'hex'),'10000000-0000-0000-0000-000000000071',now()+interval '1 hour'),
 (decode(repeat('72',32),'hex'),'10000000-0000-0000-0000-000000000072',now()+interval '1 hour');
INSERT INTO learnforge.households(id,encryption_required) VALUES ('40000000-0000-0000-0000-000000000071',false);
INSERT INTO learnforge.memberships(household_id,account_id,role) VALUES
 ('40000000-0000-0000-0000-000000000071','10000000-0000-0000-0000-000000000071','owner');
INSERT INTO learnforge.learners(household_id,id) VALUES
 ('40000000-0000-0000-0000-000000000071','20000000-0000-0000-0000-000000000071');
INSERT INTO learnforge.subjects(household_id,learner_id,id) VALUES
 ('40000000-0000-0000-0000-000000000071','20000000-0000-0000-0000-000000000071','30000000-0000-0000-0000-000000000071');
INSERT INTO learnforge.subjects(household_id,learner_id,id) VALUES
 ('40000000-0000-0000-0000-000000000071','20000000-0000-0000-0000-000000000071','30000000-0000-0000-0000-000000000072');
INSERT INTO learnforge.learning_scopes(household_id,learner_id,subject_id,payload,revision) VALUES
 ('40000000-0000-0000-0000-000000000071','20000000-0000-0000-0000-000000000071','30000000-0000-0000-0000-000000000071','{"subject":{"name":"synthetic-private"}}',4);
SET LOCAL ROLE learnforge_app;
DO $$
DECLARE
    home uuid := '40000000-0000-0000-0000-000000000071';
    learner uuid := '20000000-0000-0000-0000-000000000071';
    subject uuid := '30000000-0000-0000-0000-000000000071';
    empty_subject uuid := '30000000-0000-0000-0000-000000000072';
    old_epoch uuid;
    new_epoch uuid;
    envelope jsonb := '{"version":1,"keyId":"synthetic","wrappedKey":"YQ==","nonce":"YQ==","tag":"YQ==","ciphertext":"YQ=="}';
    entries jsonb;
    outcome jsonb;
BEGIN
    PERFORM set_config('learnforge.session_digest',repeat('71',32),true);
    IF learnforge.read_account()->'households' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',home,'role','owner','encryptionRequired',false))
    THEN RAISE EXCEPTION 'Legacy household status missing'; END IF;
    old_epoch := (learnforge.encrypted_sync_snapshot(home,learner,subject)->>'epoch')::uuid;
    outcome := learnforge.prepare_household_encryption(home);
    IF outcome->>'status' IS DISTINCT FROM 'ok' OR outcome->'required' IS DISTINCT FROM 'false'::jsonb
       OR outcome->'scopes'->0->'revision' IS DISTINCT FROM '4'::jsonb
       OR outcome->'scopes'->0->'payload'->'subject'->>'name' IS DISTINCT FROM 'synthetic-private'
    THEN RAISE EXCEPTION 'migration preparation failed: %',outcome; END IF;
    BEGIN
        PERFORM learnforge.finish_household_encryption(home,'[]'::jsonb);
        RAISE EXCEPTION 'incomplete migration accepted';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
    PERFORM set_config('learnforge.session_digest',repeat('72',32),true);
    IF learnforge.read_account()->'households' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'Unrelated account can discover encryption status'; END IF;
    IF learnforge.prepare_household_encryption(home)->>'status' IS DISTINCT FROM 'forbidden'
       OR learnforge.finish_household_encryption(home,'[]'::jsonb)->>'status' IS DISTINCT FROM 'forbidden'
    THEN RAISE EXCEPTION 'unauthorized migration accepted'; END IF;
    PERFORM set_config('learnforge.session_digest',repeat('71',32),true);
    entries := jsonb_build_array(jsonb_build_object('learnerId',learner,'subjectId',subject,'revision',4,'envelope',envelope));
    IF learnforge.finish_household_encryption(home,entries)->>'status' IS DISTINCT FROM 'ok'
    THEN RAISE EXCEPTION 'migration finalization failed'; END IF;
    IF learnforge.read_account()->'households' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',home,'role','owner','encryptionRequired',true))
    THEN RAISE EXCEPTION 'Migrated household status missing'; END IF;
    outcome := learnforge.encrypted_sync_snapshot(home,learner,subject);
    new_epoch := (outcome->>'epoch')::uuid;
    IF outcome->'payload' IS DISTINCT FROM envelope OR outcome->'revision' IS DISTINCT FROM '4'::jsonb
       OR outcome->'encrypted' IS DISTINCT FROM 'true'::jsonb OR new_epoch IS NULL OR new_epoch=old_epoch
    THEN RAISE EXCEPTION 'migration snapshot failed: %',outcome; END IF;
    IF learnforge.encrypted_sync_prepare(home,learner,subject,old_epoch,gen_random_uuid(),4,sha256(convert_to('old','UTF8')))->>'status'
       IS DISTINCT FROM 'resnapshot_required' THEN RAISE EXCEPTION 'old epoch accepted'; END IF;
    BEGIN
        PERFORM learnforge.sync_snapshot(home,learner,empty_subject);
        RAISE EXCEPTION 'legacy empty scope read accepted';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    BEGIN
        PERFORM learnforge.sync_scope_epoch(home,learner,empty_subject,new_epoch,gen_random_uuid(),0,'{}'::jsonb);
        RAISE EXCEPTION 'legacy empty scope write accepted';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    IF learnforge.finish_household_encryption(home,'[]'::jsonb)->>'status' IS DISTINCT FROM 'ok'
       OR (learnforge.encrypted_sync_snapshot(home,learner,subject)->>'epoch')::uuid IS DISTINCT FROM new_epoch
    THEN RAISE EXCEPTION 'repeat migration rotated epoch'; END IF;
END;
$$;
RESET ROLE;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM learnforge.households WHERE id='40000000-0000-0000-0000-000000000071' AND encryption_required)
    THEN RAISE EXCEPTION 'household activation missing'; END IF;
    BEGIN
        INSERT INTO learnforge.learning_scopes(household_id,learner_id,subject_id,payload,revision) VALUES
         ('40000000-0000-0000-0000-000000000071','20000000-0000-0000-0000-000000000071','30000000-0000-0000-0000-000000000072','{}',1);
        RAISE EXCEPTION 'plaintext insertion accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$$;
ROLLBACK;
