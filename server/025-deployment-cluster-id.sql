-- Expose the PostgreSQL cluster identifier to the two admission roles.
BEGIN;
CREATE FUNCTION learnforge.deployment_cluster_id() RETURNS text
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
    AS $$ SELECT system_identifier::text FROM pg_catalog.pg_control_system() $$;
-- PostgreSQL grants direct access to this catalog function by default.
REVOKE EXECUTE ON FUNCTION pg_catalog.pg_control_system() FROM PUBLIC;
REVOKE ALL ON FUNCTION learnforge.deployment_cluster_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION learnforge.deployment_cluster_id()
    TO learnforge_app, learnforge_identity_backend;
COMMIT;
