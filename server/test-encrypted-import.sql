-- Synthetic household encryption import regression.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO learnforge.accounts VALUES
 ('10000000-0000-0000-0000-000000000081','synthetic','import-owner'),
 ('10000000-0000-0000-0000-000000000082','synthetic','import-other');
INSERT INTO learnforge.sessions(token_digest,account_id,expires_at) VALUES
 (decode(repeat('81',32),'hex'),'10000000-0000-0000-0000-000000000081',now()+interval '1 hour'),
 (decode(repeat('82',32),'hex'),'10000000-0000-0000-0000-000000000082',now()+interval '1 hour');
INSERT INTO learnforge.households(id,encryption_required) VALUES ('40000000-0000-0000-0000-000000000081',false);
INSERT INTO learnforge.memberships(household_id,account_id,role) VALUES
 ('40000000-0000-0000-0000-000000000081','10000000-0000-0000-0000-000000000081','owner');

SET LOCAL ROLE learnforge_app;
DO $$
DECLARE
    home uuid := '40000000-0000-0000-0000-000000000081';
    learner uuid := gen_random_uuid();
    subject uuid := gen_random_uuid();
    extra_learner uuid := gen_random_uuid();
    envelope jsonb := '{"version":1,"keyId":"synthetic","wrappedKey":"YQ==","nonce":"YQ==","tag":"YQ==","ciphertext":"YQ=="}';
    groups jsonb;
    outcome jsonb;
BEGIN
    PERFORM set_config('learnforge.session_digest',repeat('81',32),true);
    outcome := learnforge.finish_household_encryption(home,'[]'::jsonb);
    IF outcome->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'activation failed'; END IF;
    IF learnforge.prepare_household_import(home)->'required' IS DISTINCT FROM 'true'::jsonb
    THEN RAISE EXCEPTION 'encryption requirement missing'; END IF;
    IF has_function_privilege(current_user,'learnforge.import_plaintext_household(uuid,jsonb)','EXECUTE')
    THEN RAISE EXCEPTION 'internal plaintext import executable'; END IF;
    BEGIN
        PERFORM learnforge.import_household(home,'[]'::jsonb);
        RAISE EXCEPTION 'legacy import accepted';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
    groups := jsonb_build_array(jsonb_build_object('learner',jsonb_build_object('id',learner,'name','Learner'),
        'scopes',jsonb_build_array(jsonb_build_object('subject',jsonb_build_object('id',subject,'learnerId',learner,'name','Subject'),'envelope',envelope))));
    PERFORM set_config('learnforge.session_digest',repeat('82',32),true);
    IF learnforge.prepare_household_import(home)->>'status' IS DISTINCT FROM 'forbidden'
        OR learnforge.import_encrypted_household(home,groups)->>'status' IS DISTINCT FROM 'forbidden'
    THEN RAISE EXCEPTION 'cross-household import authorized'; END IF;
    PERFORM set_config('learnforge.session_digest',repeat('81',32),true);
    outcome := learnforge.import_encrypted_household(home,groups);
    IF outcome IS DISTINCT FROM jsonb_build_object('status','created','groups',jsonb_build_array(
        jsonb_build_object('learnerId',learner,'subjectIds',jsonb_build_array(subject))))
    THEN RAISE EXCEPTION 'incorrect mapping: %',outcome; END IF;
    outcome := learnforge.encrypted_sync_snapshot(home,learner,subject);
    IF outcome->'payload' IS DISTINCT FROM envelope OR outcome->'revision' IS DISTINCT FROM '1'::jsonb
        OR outcome->'encrypted' IS DISTINCT FROM 'true'::jsonb
    THEN RAISE EXCEPTION 'incorrect encrypted snapshot: %',outcome; END IF;
    groups := jsonb_set(groups,'{0,learner,id}',to_jsonb(extra_learner));
    groups := jsonb_set(groups,'{0,scopes,0,subject,learnerId}',to_jsonb(extra_learner));
    groups := jsonb_set(groups,'{0,scopes,0,envelope}','{}'::jsonb);
    BEGIN
        PERFORM learnforge.import_encrypted_household(home,groups);
        RAISE EXCEPTION 'invalid envelope accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF EXISTS (SELECT 1 FROM learnforge.learners WHERE household_id=home AND id=extra_learner)
    THEN RAISE EXCEPTION 'failed import left learner'; END IF;
END;
$$;
RESET ROLE;
ROLLBACK;
