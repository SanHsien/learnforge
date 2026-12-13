-- Apply only to the independently administered checkpoint authority database.
BEGIN;
CREATE TABLE checkpoint_authority.deployments (
    database_id text PRIMARY KEY REFERENCES checkpoint_authority.checkpoints(database_id),
    instance_id text NOT NULL CHECK (instance_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    generation bigint NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
    database_name text NOT NULL CHECK (length(database_name) BETWEEN 1 AND 128),
    server_address text NOT NULL CHECK (length(server_address) BETWEEN 1 AND 128),
    server_port integer NOT NULL CHECK (server_port BETWEEN 1 AND 65535),
    cluster_id text NOT NULL CHECK (cluster_id ~ '^[1-9][0-9]{0,19}$')
);
CREATE VIEW checkpoint_authority.current_deployments AS
SELECT d.* FROM checkpoint_authority.deployments d
JOIN checkpoint_authority.checkpoints c USING (database_id, generation);
CREATE ROLE learnforge_deployment_reader NOLOGIN;
GRANT USAGE ON SCHEMA checkpoint_authority TO learnforge_deployment_reader;
GRANT SELECT ON checkpoint_authority.current_deployments TO learnforge_deployment_reader;
COMMIT;
