-- Synthetic encrypted scope persistence regression.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO learnforge.accounts VALUES
 ('10000000-0000-0000-0000-000000000061','synthetic','sync-owner'),
 ('10000000-0000-0000-0000-000000000062','synthetic','sync-other');
INSERT INTO learnforge.sessions(token_digest,account_id,expires_at) VALUES
 (decode(repeat('61',32),'hex'),'10000000-0000-0000-0000-000000000061',now()+interval '1 hour'),
 (decode(repeat('62',32),'hex'),'10000000-0000-0000-0000-000000000062',now()+interval '1 hour');
INSERT INTO learnforge.households(id,encryption_required) VALUES ('40000000-0000-0000-0000-000000000061',false);
INSERT INTO learnforge.memberships(household_id,account_id,role) VALUES
 ('40000000-0000-0000-0000-000000000061','10000000-0000-0000-0000-000000000061','owner');
INSERT INTO learnforge.learners(household_id,id) VALUES
 ('40000000-0000-0000-0000-000000000061','20000000-0000-0000-0000-000000000061');
INSERT INTO learnforge.subjects(household_id,learner_id,id) VALUES
 ('40000000-0000-0000-0000-000000000061','20000000-0000-0000-0000-000000000061','30000000-0000-0000-0000-000000000061');
SET LOCAL ROLE learnforge_app;
DO $$
DECLARE
    home uuid := '40000000-0000-0000-0000-000000000061';
    learner uuid := '20000000-0000-0000-0000-000000000061';
    subject uuid := '30000000-0000-0000-0000-000000000061';
    op uuid := gen_random_uuid();
    stale_op uuid := gen_random_uuid();
    epoch uuid;
    digest bytea := sha256(convert_to('synthetic request','UTF8'));
    envelope jsonb := '{"version":1,"keyId":"synthetic","wrappedKey":"YQ==","nonce":"YQ==","tag":"YQ==","ciphertext":"YQ=="}';
    outcome jsonb;
BEGIN
    PERFORM set_config('learnforge.session_digest',repeat('61',32),true);
    epoch := (learnforge.encrypted_sync_snapshot(home,learner,subject)->>'epoch')::uuid;
    outcome := learnforge.encrypted_sync_prepare(home,learner,subject,epoch,op,0,digest);
    IF outcome->>'status' IS DISTINCT FROM 'prepared' THEN RAISE EXCEPTION 'prepare failed: %',outcome; END IF;
    outcome := learnforge.encrypted_sync_finish(home,learner,subject,epoch,op,0,digest,envelope,true);
    IF outcome IS DISTINCT FROM '{"status":"ok","revision":1}'::jsonb THEN RAISE EXCEPTION 'finish failed: %',outcome; END IF;
    IF learnforge.encrypted_sync_prepare(home,learner,subject,epoch,op,0,digest) IS DISTINCT FROM outcome THEN
        RAISE EXCEPTION 'replay changed';
    END IF;
    IF learnforge.encrypted_sync_prepare(home,learner,subject,epoch,op,0,sha256(convert_to('different','UTF8')))->>'status' IS DISTINCT FROM 'operation_mismatch' THEN
        RAISE EXCEPTION 'operation mismatch accepted';
    END IF;
    outcome := learnforge.encrypted_sync_finish(home,learner,subject,epoch,stale_op,0,digest,NULL,false);
    IF outcome->>'status' IS DISTINCT FROM 'conflict' OR outcome->'payload' IS DISTINCT FROM envelope OR outcome->'encrypted' IS DISTINCT FROM 'true'::jsonb THEN
        RAISE EXCEPTION 'conflict failed: %',outcome;
    END IF;
    BEGIN
        PERFORM learnforge.sync_snapshot(home,learner,subject);
        RAISE EXCEPTION 'legacy read accepted';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    BEGIN
        PERFORM learnforge.sync_scope_epoch(home,learner,subject,epoch,gen_random_uuid(),1,'{}'::jsonb);
        RAISE EXCEPTION 'legacy write accepted';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    IF has_function_privilege(current_user,'learnforge.sync_storage_snapshot(uuid,uuid,uuid)','EXECUTE')
       OR has_function_privilege(current_user,'learnforge.sync_plaintext_epoch(uuid,uuid,uuid,uuid,uuid,bigint,jsonb)','EXECUTE') THEN
        RAISE EXCEPTION 'internal function exposed';
    END IF;
    PERFORM set_config('learnforge.session_digest',repeat('62',32),true);
    IF learnforge.encrypted_sync_snapshot(home,learner,subject)->>'status' IS DISTINCT FROM 'not_found' THEN
        RAISE EXCEPTION 'cross-household access accepted';
    END IF;
END;
$$;
RESET ROLE;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM learnforge.learning_scopes WHERE household_id='40000000-0000-0000-0000-000000000061' AND encrypted AND revision=1 AND NOT payload ? 'subject') THEN
        RAISE EXCEPTION 'encrypted scope missing';
    END IF;
    BEGIN
        UPDATE learnforge.learning_scopes SET encrypted=false WHERE household_id='40000000-0000-0000-0000-000000000061';
        RAISE EXCEPTION 'downgrade accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$$;
ROLLBACK;
