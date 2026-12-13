-- Upgrade an existing deployment authority. Old registrations remain inactive
-- until the independent operator supplies the observed cluster identifier.
BEGIN;
ALTER TABLE checkpoint_authority.deployments
    ADD COLUMN cluster_id text CHECK (cluster_id ~ '^[1-9][0-9]{0,19}$');
CREATE OR REPLACE VIEW checkpoint_authority.current_deployments AS
SELECT d.* FROM checkpoint_authority.deployments d
JOIN checkpoint_authority.checkpoints c USING (database_id, generation)
WHERE d.cluster_id IS NOT NULL;
COMMIT;
