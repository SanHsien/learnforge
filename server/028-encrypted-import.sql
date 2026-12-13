-- Authorize encrypted imports before the application invokes its KMS.
BEGIN;
CREATE FUNCTION learnforge.prepare_household_import(target_household uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; encryption_enabled boolean;
BEGIN
    SELECT encryption_required INTO encryption_enabled FROM learnforge.households WHERE id=target_household FOR UPDATE;
    actor := learnforge.lock_current_account();
    IF actor IS NULL THEN RETURN jsonb_build_object('status','unauthenticated'); END IF;
    IF NOT EXISTS (SELECT 1 FROM learnforge.memberships WHERE household_id=target_household
        AND account_id=actor AND role='owner' AND revoked_at IS NULL)
    THEN RETURN jsonb_build_object('status','forbidden'); END IF;
    RETURN jsonb_build_object('status','ok','required',encryption_enabled);
END;
$$;
REVOKE ALL ON FUNCTION learnforge.prepare_household_import(uuid) FROM PUBLIC, learnforge_identity_backend;
GRANT EXECUTE ON FUNCTION learnforge.prepare_household_import(uuid) TO learnforge_app;

ALTER FUNCTION learnforge.import_household(uuid,jsonb) RENAME TO import_plaintext_household;
REVOKE ALL ON FUNCTION learnforge.import_plaintext_household(uuid,jsonb) FROM PUBLIC,learnforge_app,learnforge_identity_backend;
CREATE FUNCTION learnforge.import_household(target_household uuid, groups jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prepared jsonb;
BEGIN
    prepared := learnforge.prepare_household_import(target_household);
    IF prepared->>'status' <> 'ok' THEN RETURN prepared; END IF;
    IF (prepared->>'required')::boolean THEN
        RAISE EXCEPTION 'Encrypted household requires KMS' USING ERRCODE='55000';
    END IF;
    RETURN learnforge.import_plaintext_household(target_household,groups);
END;
$$;
REVOKE ALL ON FUNCTION learnforge.import_household(uuid,jsonb) FROM PUBLIC,learnforge_identity_backend;
GRANT EXECUTE ON FUNCTION learnforge.import_household(uuid,jsonb) TO learnforge_app;

CREATE FUNCTION learnforge.import_encrypted_household(target_household uuid, groups jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prepared jsonb; entry jsonb; scope jsonb; learner_id uuid; subject_id uuid;
    mapping jsonb := '[]'::jsonb; subject_ids jsonb;
BEGIN
    prepared := learnforge.prepare_household_import(target_household);
    IF prepared->>'status' <> 'ok' THEN RETURN prepared; END IF;
    IF jsonb_typeof(groups) IS DISTINCT FROM 'array' OR jsonb_array_length(groups)>1000
    THEN RAISE EXCEPTION 'Invalid import groups' USING ERRCODE='22023'; END IF;
    FOR entry IN SELECT value FROM jsonb_array_elements(groups) LOOP
        learner_id := (entry->'learner'->>'id')::uuid;
        IF entry->'learner'->>'name' IS NULL OR jsonb_typeof(entry->'scopes') IS DISTINCT FROM 'array'
        THEN RAISE EXCEPTION 'Invalid learner group' USING ERRCODE='22023'; END IF;
        INSERT INTO learnforge.learners(household_id,id,name)
            VALUES(target_household,learner_id,entry->'learner'->>'name');
        subject_ids := '[]'::jsonb;
        FOR scope IN SELECT value FROM jsonb_array_elements(entry->'scopes') LOOP
            subject_id := (scope->'subject'->>'id')::uuid;
            IF (scope->'subject'->>'learnerId')::uuid IS DISTINCT FROM learner_id
                OR scope->'subject'->>'name' IS NULL OR NOT scope ? 'envelope'
                OR scope - ARRAY['subject','envelope'] <> '{}'::jsonb
            THEN RAISE EXCEPTION 'Invalid encrypted scope' USING ERRCODE='22023'; END IF;
            INSERT INTO learnforge.subjects(household_id,learner_id,id,name)
                VALUES(target_household,learner_id,subject_id,scope->'subject'->>'name');
            INSERT INTO learnforge.learning_scopes(household_id,learner_id,subject_id,payload,revision,encrypted)
                VALUES(target_household,learner_id,subject_id,scope->'envelope',1,true);
            subject_ids := subject_ids || jsonb_build_array(subject_id);
        END LOOP;
        mapping := mapping || jsonb_build_array(jsonb_build_object('learnerId',learner_id,'subjectIds',subject_ids));
    END LOOP;
    RETURN jsonb_build_object('status','created','groups',mapping);
END;
$$;
REVOKE ALL ON FUNCTION learnforge.import_encrypted_household(uuid,jsonb) FROM PUBLIC,learnforge_identity_backend;
GRANT EXECUTE ON FUNCTION learnforge.import_encrypted_household(uuid,jsonb) TO learnforge_app;
COMMIT;
