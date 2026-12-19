-- Newly created households require encrypted learning scopes. Existing households retain their migration state.
BEGIN;
ALTER TABLE learnforge.households ALTER COLUMN encryption_required SET DEFAULT true;
COMMIT;
