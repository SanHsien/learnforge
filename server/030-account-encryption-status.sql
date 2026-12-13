-- Return encryption policy only for active household memberships.
BEGIN;
CREATE OR REPLACE FUNCTION learnforge.read_account()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
      'accountId', s.account_id,
      'households', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id',m.household_id,'role',m.role,'encryptionRequired',h.encryption_required) ORDER BY m.household_id)
        FROM learnforge.memberships m JOIN learnforge.households h ON h.id=m.household_id WHERE m.account_id=s.account_id AND m.revoked_at IS NULL
      ),'[]'::jsonb),
      'members', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('householdId',m.household_id,'accountId',m.account_id,'role',m.role)
          ORDER BY m.household_id,m.account_id)
        FROM learnforge.memberships m
        WHERE m.revoked_at IS NULL AND EXISTS (
          SELECT 1 FROM learnforge.memberships own WHERE own.household_id=m.household_id
            AND own.account_id=s.account_id AND own.role='owner' AND own.revoked_at IS NULL)
      ),'[]'::jsonb),
      'assignments', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('householdId',a.household_id,'accountId',a.account_id,
          'learnerId',a.learner_id) ORDER BY a.household_id,a.account_id,a.learner_id)
        FROM learnforge.learner_assignments a
        JOIN learnforge.memberships m ON m.household_id=a.household_id AND m.account_id=a.account_id
        WHERE m.revoked_at IS NULL AND (a.account_id=s.account_id OR EXISTS (
          SELECT 1 FROM learnforge.memberships own WHERE own.household_id=a.household_id
            AND own.account_id=s.account_id AND own.role='owner' AND own.revoked_at IS NULL))
      ),'[]'::jsonb),
      'invitations', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id',i.id,'householdId',i.household_id,
          'accountId',i.account_id,'role',i.role,'learnerId',i.learner_id,'expiresAt',i.expires_at)
          ORDER BY i.id)
        FROM learnforge.membership_invitations i
        WHERE i.accepted_at IS NULL AND i.cancelled_at IS NULL AND i.expires_at > statement_timestamp()
          AND (i.account_id=s.account_id OR EXISTS (
            SELECT 1 FROM learnforge.memberships m WHERE m.household_id=i.household_id
              AND m.account_id=s.account_id AND m.role='owner' AND m.revoked_at IS NULL))
      ),'[]'::jsonb)
    )
    FROM learnforge.sessions s
    WHERE encode(s.token_digest,'hex')=current_setting('learnforge.session_digest',true)
      AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
$$;
COMMIT;
