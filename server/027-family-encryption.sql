-- Household-wide encryption is irreversible through application roles.
BEGIN;
ALTER TABLE learnforge.households ADD COLUMN encryption_required boolean NOT NULL DEFAULT false;

CREATE FUNCTION learnforge.enforce_household_scope_encryption()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT NEW.encrypted AND EXISTS (
        SELECT 1 FROM learnforge.households WHERE id=NEW.household_id AND encryption_required
    ) THEN
        RAISE EXCEPTION 'Household requires encrypted scopes' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION learnforge.enforce_household_scope_encryption() FROM PUBLIC;
CREATE TRIGGER enforce_household_scope_encryption BEFORE INSERT OR UPDATE ON learnforge.learning_scopes
FOR EACH ROW EXECUTE FUNCTION learnforge.enforce_household_scope_encryption();

CREATE FUNCTION learnforge.prepare_household_encryption(target_household uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; required boolean;
BEGIN
    SELECT encryption_required INTO required FROM learnforge.households WHERE id=target_household FOR UPDATE;
    actor := learnforge.lock_current_account();
    IF actor IS NULL THEN RETURN jsonb_build_object('status','unauthenticated'); END IF;
    IF NOT EXISTS (SELECT 1 FROM learnforge.memberships WHERE household_id=target_household
        AND account_id=actor AND role='owner' AND revoked_at IS NULL)
    THEN RETURN jsonb_build_object('status','forbidden'); END IF;
    RETURN jsonb_build_object('status','ok','required',required,'scopes',
        COALESCE((SELECT jsonb_agg(jsonb_build_object('learnerId',learner_id,'subjectId',subject_id,
            'revision',revision,'payload',payload) ORDER BY learner_id,subject_id)
            FROM learnforge.learning_scopes WHERE household_id=target_household AND NOT encrypted),'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION learnforge.prepare_household_encryption(uuid) FROM PUBLIC, learnforge_identity_backend;
GRANT EXECUTE ON FUNCTION learnforge.prepare_household_encryption(uuid) TO learnforge_app;

CREATE FUNCTION learnforge.finish_household_encryption(target_household uuid, envelopes jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prepared jsonb; entry jsonb; changed integer;
BEGIN
    prepared := learnforge.prepare_household_encryption(target_household);
    IF prepared->>'status' <> 'ok' THEN RETURN prepared; END IF;
    IF jsonb_typeof(envelopes) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid migration envelopes' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(envelopes) <> jsonb_array_length(prepared->'scopes') THEN
        RAISE EXCEPTION 'Incomplete migration' USING ERRCODE='22023';
    END IF;
    FOR entry IN SELECT value FROM jsonb_array_elements(envelopes) LOOP
        UPDATE learnforge.learning_scopes SET payload=entry->'envelope',encrypted=true
        WHERE household_id=target_household AND learner_id=(entry->>'learnerId')::uuid
            AND subject_id=(entry->>'subjectId')::uuid AND revision=(entry->>'revision')::bigint AND NOT encrypted;
        GET DIAGNOSTICS changed=ROW_COUNT;
        IF changed<>1 THEN RAISE EXCEPTION 'Migration scope changed' USING ERRCODE='40001'; END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM learnforge.learning_scopes WHERE household_id=target_household AND NOT encrypted) THEN
        RAISE EXCEPTION 'Incomplete migration' USING ERRCODE='23514';
    END IF;
    IF NOT (prepared->>'required')::boolean THEN
        UPDATE learnforge.households SET encryption_required=true WHERE id=target_household;
        DELETE FROM learnforge.sync_operations WHERE household_id=target_household;
        INSERT INTO learnforge.sync_epochs(household_id) VALUES(target_household)
        ON CONFLICT (household_id) DO UPDATE SET epoch=gen_random_uuid(),expires_at=clock_timestamp()+interval '90 days';
    END IF;
    RETURN jsonb_build_object('status','ok');
END;
$$;
REVOKE ALL ON FUNCTION learnforge.finish_household_encryption(uuid,jsonb) FROM PUBLIC, learnforge_identity_backend;
GRANT EXECUTE ON FUNCTION learnforge.finish_household_encryption(uuid,jsonb) TO learnforge_app;

CREATE OR REPLACE FUNCTION learnforge.sync_snapshot(target_household uuid,target_learner uuid,target_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE snapshot jsonb;
BEGIN
    snapshot := learnforge.sync_storage_snapshot(target_household,target_learner,target_subject);
    IF snapshot->>'status' = 'ok' AND (
        EXISTS (SELECT 1 FROM learnforge.households WHERE id=target_household AND encryption_required)
        OR EXISTS (SELECT 1 FROM learnforge.learning_scopes WHERE household_id=target_household
            AND learner_id=target_learner AND subject_id=target_subject AND encrypted)
    ) THEN RAISE EXCEPTION 'Encrypted household requires KMS' USING ERRCODE='55000'; END IF;
    RETURN snapshot;
END;
$$;
COMMIT;
