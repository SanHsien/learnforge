-- Let owners invite revoked members again, and delete long-expired sessions.
-- Revocation already removed assignments and sessions, so only the new invitation grants access.
BEGIN;
CREATE OR REPLACE FUNCTION learnforge.invite_member(target_household uuid,target_account uuid,member_role text,target_learner uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid; invitation uuid;
BEGIN
    PERFORM 1 FROM learnforge.households WHERE id=target_household FOR UPDATE;
    actor := learnforge.lock_current_account(target_account);
    IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM learnforge.memberships
        WHERE household_id=target_household AND account_id=actor AND role='owner' AND revoked_at IS NULL)
       OR member_role IS NULL OR member_role NOT IN ('guardian','learner') OR target_account=actor
       OR NOT EXISTS (SELECT 1 FROM learnforge.accounts WHERE id=target_account)
       OR EXISTS (SELECT 1 FROM learnforge.memberships WHERE household_id=target_household AND account_id=target_account AND revoked_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM learnforge.learners WHERE household_id=target_household AND id=target_learner)
       OR EXISTS (SELECT 1 FROM learnforge.membership_invitations WHERE household_id=target_household
           AND account_id=target_account AND accepted_at IS NULL AND cancelled_at IS NULL AND expires_at > statement_timestamp())
    THEN RETURN NULL; END IF;
    INSERT INTO learnforge.membership_invitations(household_id,account_id,invited_by,role,learner_id)
    VALUES(target_household,target_account,actor,member_role,target_learner) RETURNING id INTO invitation;
    INSERT INTO learnforge.membership_audit(household_id,actor_id,target_id,operation,result)
    VALUES(target_household,actor,target_account,'invite_member','created');
    RETURN invitation;
END;
$$;

CREATE OR REPLACE FUNCTION learnforge.accept_invitation(invitation_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid; home uuid; invitation learnforge.membership_invitations%ROWTYPE;
BEGIN
    SELECT household_id INTO home FROM learnforge.membership_invitations WHERE id=invitation_id;
    PERFORM 1 FROM learnforge.households WHERE id=home FOR UPDATE;
    actor := learnforge.lock_current_account();
    IF actor IS NULL THEN RETURN 'unauthenticated'; END IF;
    SELECT * INTO invitation FROM learnforge.membership_invitations WHERE id=invitation_id AND account_id=actor
        AND accepted_at IS NULL AND cancelled_at IS NULL AND expires_at > statement_timestamp() FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM learnforge.memberships WHERE household_id=home
        AND account_id=invitation.invited_by AND role='owner' AND revoked_at IS NULL)
    THEN RETURN 'forbidden'; END IF;
    INSERT INTO learnforge.memberships(household_id,account_id,role)
    VALUES(home,actor,invitation.role) ON CONFLICT (household_id,account_id) DO UPDATE
    SET role=EXCLUDED.role,revoked_at=NULL WHERE memberships.revoked_at IS NOT NULL;
    IF NOT FOUND THEN RETURN 'forbidden'; END IF;
    INSERT INTO learnforge.learner_assignments(household_id,account_id,learner_id)
    VALUES(home,actor,invitation.learner_id);
    UPDATE learnforge.membership_invitations SET accepted_at=statement_timestamp() WHERE id=invitation_id;
    INSERT INTO learnforge.membership_audit(household_id,actor_id,target_id,operation,result)
    VALUES(home,actor,actor,'enroll_member','created');
    RETURN 'created';
END;
$$;

CREATE INDEX sessions_expiry_idx ON learnforge.sessions(expires_at);
-- Expired sessions grant nothing. Keep them one week so recent replays stay recognizable.
CREATE FUNCTION learnforge.purge_expired_sessions(batch_size integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE purged integer;
BEGIN
    IF batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'batch_size must be between 1 and 1000';
    END IF;
    DELETE FROM learnforge.sessions WHERE token_digest IN (
        SELECT token_digest FROM learnforge.sessions
        WHERE expires_at <= statement_timestamp() - interval '7 days'
        ORDER BY expires_at LIMIT batch_size FOR UPDATE SKIP LOCKED
    );
    GET DIAGNOSTICS purged = ROW_COUNT;
    RETURN purged;
END;
$$;
REVOKE ALL ON FUNCTION learnforge.purge_expired_sessions(integer)
    FROM PUBLIC, learnforge_app, learnforge_identity_backend;
GRANT EXECUTE ON FUNCTION learnforge.purge_expired_sessions(integer) TO learnforge_epoch_maintenance;
COMMIT;
