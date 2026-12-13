-- Explicit storage format prevents treating encrypted scope contents as legacy history.
BEGIN;
ALTER TABLE learnforge.learning_scopes ADD COLUMN encrypted boolean NOT NULL DEFAULT false;
ALTER TABLE learnforge.learning_scopes ADD CONSTRAINT learning_scope_envelope_shape CHECK (
    NOT encrypted OR (
        payload ?& ARRAY['version','keyId','wrappedKey','nonce','tag','ciphertext']
        AND payload - ARRAY['version','keyId','wrappedKey','nonce','tag','ciphertext'] = '{}'::jsonb
        AND payload->'version' = '1'::jsonb
        AND jsonb_typeof(payload->'keyId') = 'string'
        AND jsonb_typeof(payload->'wrappedKey') = 'string'
        AND jsonb_typeof(payload->'nonce') = 'string'
        AND jsonb_typeof(payload->'tag') = 'string'
        AND jsonb_typeof(payload->'ciphertext') = 'string'
    ) IS TRUE
);
CREATE FUNCTION learnforge.reject_scope_encryption_downgrade()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF OLD.encrypted AND (NOT NEW.encrypted OR NEW.payload ? 'subject') THEN
        RAISE EXCEPTION 'Encrypted scope cannot be downgraded' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION learnforge.reject_scope_encryption_downgrade() FROM PUBLIC;
CREATE TRIGGER reject_scope_encryption_downgrade BEFORE UPDATE ON learnforge.learning_scopes
    FOR EACH ROW EXECUTE FUNCTION learnforge.reject_scope_encryption_downgrade();
-- Hold the same authorization and household locks until the application commits.
-- Keep the internal snapshot available to the encrypted path, but reject legacy
-- reads and writes for encrypted rows before returning any stored payload.
ALTER FUNCTION learnforge.sync_snapshot(uuid,uuid,uuid) RENAME TO sync_storage_snapshot;
REVOKE ALL ON FUNCTION learnforge.sync_storage_snapshot(uuid,uuid,uuid) FROM PUBLIC, learnforge_app, learnforge_identity_backend;
CREATE FUNCTION learnforge.sync_snapshot(target_household uuid,target_learner uuid,target_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE snapshot jsonb;
BEGIN
    snapshot := learnforge.sync_storage_snapshot(target_household,target_learner,target_subject);
    IF snapshot->>'status' = 'ok' AND EXISTS (
        SELECT 1 FROM learnforge.learning_scopes WHERE household_id=target_household
            AND learner_id=target_learner AND subject_id=target_subject AND encrypted
    ) THEN RAISE EXCEPTION 'Encrypted scope requires KMS' USING ERRCODE='55000'; END IF;
    RETURN snapshot;
END;
$$;
REVOKE ALL ON FUNCTION learnforge.sync_snapshot(uuid,uuid,uuid) FROM PUBLIC, learnforge_identity_backend;
GRANT EXECUTE ON FUNCTION learnforge.sync_snapshot(uuid,uuid,uuid) TO learnforge_app;

ALTER FUNCTION learnforge.sync_scope_epoch(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) RENAME TO sync_plaintext_epoch;
REVOKE ALL ON FUNCTION learnforge.sync_plaintext_epoch(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC, learnforge_app, learnforge_identity_backend;
CREATE FUNCTION learnforge.sync_scope_epoch(target_household uuid,target_learner uuid,target_subject uuid,
    supplied_epoch uuid,op_id uuid,expected_revision bigint,proposed jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE snapshot jsonb;
BEGIN
    snapshot := learnforge.sync_snapshot(target_household,target_learner,target_subject);
    IF snapshot->>'status' <> 'ok' THEN RETURN snapshot; END IF;
    RETURN learnforge.sync_plaintext_epoch(target_household,target_learner,target_subject,
        supplied_epoch,op_id,expected_revision,proposed);
END;
$$;
REVOKE ALL ON FUNCTION learnforge.sync_scope_epoch(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC, learnforge_identity_backend;
GRANT EXECUTE ON FUNCTION learnforge.sync_scope_epoch(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) TO learnforge_app;

CREATE FUNCTION learnforge.encrypted_sync_prepare(target_household uuid, target_learner uuid, target_subject uuid,
    supplied_epoch uuid, op_id uuid, expected_revision bigint, digest bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE snapshot jsonb; actor uuid; previous learnforge.sync_operations%ROWTYPE; storage_encrypted boolean;
BEGIN
    snapshot := learnforge.sync_storage_snapshot(target_household,target_learner,target_subject);
    IF snapshot->>'status' <> 'ok' THEN RETURN snapshot; END IF;
    IF supplied_epoch IS DISTINCT FROM (snapshot->>'epoch')::uuid THEN
        RETURN jsonb_build_object('status','resnapshot_required');
    END IF;
    IF op_id IS NULL OR expected_revision IS NULL OR expected_revision<0
        OR octet_length(digest) IS DISTINCT FROM 32 THEN
        RETURN jsonb_build_object('status','invalid');
    END IF;
    actor := learnforge.lock_current_account();
    SELECT encrypted INTO storage_encrypted FROM learnforge.learning_scopes
    WHERE household_id=target_household AND learner_id=target_learner AND subject_id=target_subject;
    SELECT * INTO previous FROM learnforge.sync_operations
    WHERE household_id=target_household AND learner_id=target_learner
        AND subject_id=target_subject AND actor_id=actor AND operation_id=op_id;
    IF FOUND THEN
        IF previous.base_revision IS DISTINCT FROM expected_revision
            OR previous.request_digest IS DISTINCT FROM digest THEN
            RETURN jsonb_build_object('status','operation_mismatch');
        END IF;
        IF previous.result->>'status' = 'conflict' THEN
            RETURN snapshot || jsonb_build_object('status','conflict','encrypted',COALESCE(storage_encrypted,false));
        END IF;
        RETURN previous.result;
    END IF;
    RETURN snapshot || jsonb_build_object('status','prepared','encrypted',COALESCE(storage_encrypted,false));
END;
$$;
REVOKE ALL ON FUNCTION learnforge.encrypted_sync_prepare(uuid,uuid,uuid,uuid,uuid,bigint,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION learnforge.encrypted_sync_prepare(uuid,uuid,uuid,uuid,uuid,bigint,bytea) TO learnforge_app;

-- A fresh authorization and replay check precede every encrypted write.
CREATE FUNCTION learnforge.encrypted_sync_finish(target_household uuid, target_learner uuid, target_subject uuid,
    supplied_epoch uuid, op_id uuid, expected_revision bigint, digest bytea, envelope jsonb, history_preserved boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE prepared jsonb; actor uuid; current_revision bigint; outcome jsonb;
BEGIN
    prepared := learnforge.encrypted_sync_prepare(target_household,target_learner,target_subject,
        supplied_epoch,op_id,expected_revision,digest);
    IF prepared->>'status' <> 'prepared' THEN RETURN prepared; END IF;
    current_revision := (prepared->>'revision')::bigint;
    actor := learnforge.lock_current_account();
    IF current_revision <> expected_revision THEN
        outcome := jsonb_build_object('status','conflict','revision',current_revision);
    ELSIF history_preserved IS DISTINCT FROM true THEN
        outcome := jsonb_build_object('status','immutable_history','revision',current_revision);
    ELSE
        INSERT INTO learnforge.learning_scopes(household_id,learner_id,subject_id,payload,revision,encrypted)
        VALUES(target_household,target_learner,target_subject,envelope,current_revision+1,true)
        ON CONFLICT (household_id,learner_id,subject_id) DO UPDATE
        SET payload=EXCLUDED.payload,revision=EXCLUDED.revision,encrypted=true;
        outcome := jsonb_build_object('status','ok','revision',current_revision+1);
    END IF;
    INSERT INTO learnforge.sync_operations(household_id,learner_id,subject_id,actor_id,operation_id,base_revision,request_digest,result)
    VALUES(target_household,target_learner,target_subject,actor,op_id,expected_revision,digest,outcome);
    IF outcome->>'status' = 'conflict' THEN
        RETURN prepared || outcome;
    END IF;
    RETURN outcome;
END;
$$;
REVOKE ALL ON FUNCTION learnforge.encrypted_sync_finish(uuid,uuid,uuid,uuid,uuid,bigint,bytea,jsonb,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION learnforge.encrypted_sync_finish(uuid,uuid,uuid,uuid,uuid,bigint,bytea,jsonb,boolean) TO learnforge_app;

CREATE FUNCTION learnforge.encrypted_sync_snapshot(target_household uuid, target_learner uuid, target_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE snapshot jsonb; storage_encrypted boolean;
BEGIN
    snapshot := learnforge.sync_storage_snapshot(target_household,target_learner,target_subject);
    IF snapshot->>'status' <> 'ok' THEN RETURN snapshot; END IF;
    SELECT encrypted INTO storage_encrypted FROM learnforge.learning_scopes
    WHERE household_id=target_household AND learner_id=target_learner AND subject_id=target_subject;
    RETURN snapshot || jsonb_build_object('encrypted',COALESCE(storage_encrypted,false));
END;
$$;
REVOKE ALL ON FUNCTION learnforge.encrypted_sync_snapshot(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION learnforge.encrypted_sync_snapshot(uuid,uuid,uuid) TO learnforge_app;
COMMIT;
