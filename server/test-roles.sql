-- Verify role separation and least-privilege grants on a fresh CI database.
\set ON_ERROR_STOP on
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles
        WHERE rolname = 'learnforge_app' AND NOT rolcanlogin
          AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls
    ) THEN
        RAISE EXCEPTION 'Application role is not restricted';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles
        WHERE rolname = 'learnforge_identity_backend' AND NOT rolcanlogin
          AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls
    ) THEN
        RAISE EXCEPTION 'Identity role is not restricted';
    END IF;

    IF NOT has_table_privilege('learnforge_app', 'learnforge.learners', 'SELECT')
       OR NOT has_table_privilege('learnforge_app', 'learnforge.subjects', 'SELECT')
       OR NOT has_function_privilege('learnforge_app', 'learnforge.can_access_learner(uuid, uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Application read privileges are incomplete';
    END IF;
    IF has_table_privilege('learnforge_app', 'learnforge.accounts', 'SELECT')
       OR has_table_privilege('learnforge_app', 'learnforge.memberships', 'SELECT')
       OR has_table_privilege('learnforge_app', 'learnforge.sessions', 'SELECT') THEN
        RAISE EXCEPTION 'Application can read identity tables';
    END IF;
    IF has_table_privilege('learnforge_app', 'learnforge.learners', 'INSERT')
       OR has_table_privilege('learnforge_app', 'learnforge.learners', 'UPDATE')
       OR has_table_privilege('learnforge_app', 'learnforge.learners', 'DELETE')
       OR has_table_privilege('learnforge_app', 'learnforge.subjects', 'INSERT')
       OR has_table_privilege('learnforge_app', 'learnforge.subjects', 'UPDATE')
       OR has_table_privilege('learnforge_app', 'learnforge.subjects', 'DELETE') THEN
        RAISE EXCEPTION 'Application write privileges were granted prematurely';
    END IF;
    IF has_function_privilege('learnforge_app', 'learnforge.issue_session(text, text, bytea)', 'EXECUTE')
       OR has_function_privilege('learnforge_app', 'learnforge.revoke_session(bytea)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Application can administer sessions';
    END IF;

    IF has_function_privilege('learnforge_identity_backend',
        'learnforge.issue_session(text, text, bytea)', 'EXECUTE')
       OR NOT has_function_privilege('learnforge_identity_backend', 'learnforge.rotate_session(text, text, bytea, bytea)', 'EXECUTE')
       OR has_function_privilege('learnforge_app', 'learnforge.rotate_session(text, text, bytea, bytea)', 'EXECUTE')
       OR NOT has_function_privilege('learnforge_identity_backend',
        'learnforge.revoke_session(bytea)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Identity backend cannot administer sessions';
    END IF;
    IF has_table_privilege('learnforge_identity_backend', 'learnforge.accounts', 'SELECT')
       OR has_table_privilege('learnforge_identity_backend', 'learnforge.sessions', 'SELECT') THEN
        RAISE EXCEPTION 'Identity backend has direct identity-table access';
    END IF;
END
$$;

-- Check effective grants after every migration, including inherited privileges.
DO $$
DECLARE
    relation record;
    role_name text;
BEGIN
    FOR relation IN
        SELECT oid, relname, relrowsecurity FROM pg_class
        WHERE relnamespace = 'learnforge'::regnamespace AND relkind IN ('r','p')
    LOOP
        FOREACH role_name IN ARRAY ARRAY['learnforge_app','learnforge_identity_backend','learnforge_epoch_maintenance']
        LOOP
            IF has_table_privilege(role_name, relation.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
               OR has_any_column_privilege(role_name, relation.oid, 'INSERT,UPDATE,REFERENCES') THEN
                RAISE EXCEPTION 'Unexpected direct write grant: % on %', role_name, relation.relname;
            END IF;
            IF has_any_column_privilege(role_name, relation.oid, 'SELECT')
               AND NOT (role_name = 'learnforge_app' AND relation.relrowsecurity
                        AND relation.relname IN ('learners','subjects','learning_scopes')) THEN
                RAISE EXCEPTION 'Unexpected direct read grant: % on %', role_name, relation.relname;
            END IF;
        END LOOP;
    END LOOP;
END
$$;

DO $$
DECLARE routine regprocedure;
BEGIN
    FOR routine IN SELECT oid::regprocedure FROM pg_proc
        WHERE pronamespace='learnforge'::regnamespace AND prosecdef
    LOOP
        IF has_function_privilege('learnforge_identity_backend', routine, 'EXECUTE')
           AND routine NOT IN ('learnforge.rotate_session(text,text,bytea,bytea)'::regprocedure,
                               'learnforge.revoke_session(bytea)'::regprocedure,
                               'learnforge.deployment_cluster_id()'::regprocedure) THEN
            RAISE EXCEPTION 'Unexpected identity backend permission: %', routine;
        END IF;
        IF has_function_privilege('learnforge_epoch_maintenance', routine, 'EXECUTE')
           AND routine NOT IN ('learnforge.purge_expired_sync_epochs(integer)'::regprocedure,
                               'learnforge.purge_expired_sessions(integer)'::regprocedure) THEN
            RAISE EXCEPTION 'Unexpected epoch maintenance permission: %', routine;
        END IF;
    END LOOP;
END
$$;
