-- Install in an independently administered authority database only.
BEGIN;
CREATE SCHEMA checkpoint_authority;
REVOKE ALL ON SCHEMA checkpoint_authority FROM PUBLIC;
CREATE TABLE checkpoint_authority.checkpoints (
    database_id text PRIMARY KEY CHECK (database_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    generation bigint NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$')
);
CREATE FUNCTION checkpoint_authority.advance(p_id text, p_expected bigint, p_fingerprint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_expected IS NULL OR p_expected < 0 OR p_expected >= 9007199254740991 THEN
        RAISE EXCEPTION 'Invalid expected generation';
    END IF;
    IF p_expected = 0 THEN
        INSERT INTO checkpoint_authority.checkpoints VALUES (p_id, 1, p_fingerprint)
        ON CONFLICT (database_id) DO NOTHING;
    ELSE
        UPDATE checkpoint_authority.checkpoints SET generation = p_expected + 1, fingerprint = p_fingerprint
        WHERE database_id = p_id AND generation = p_expected;
    END IF;
    RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION checkpoint_authority.advance(text, bigint, text) FROM PUBLIC;
CREATE ROLE learnforge_checkpoint_reader NOLOGIN;
CREATE ROLE learnforge_checkpoint_writer NOLOGIN;
GRANT USAGE ON SCHEMA checkpoint_authority TO learnforge_checkpoint_reader, learnforge_checkpoint_writer;
GRANT SELECT ON checkpoint_authority.checkpoints TO learnforge_checkpoint_reader;
GRANT EXECUTE ON FUNCTION checkpoint_authority.advance(text, bigint, text) TO learnforge_checkpoint_writer;
COMMIT;
