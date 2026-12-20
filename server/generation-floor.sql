-- Install in a separately administered PostgreSQL instance.
BEGIN;
CREATE SCHEMA generation_floor;
REVOKE ALL ON SCHEMA generation_floor FROM PUBLIC;
CREATE TABLE generation_floor.floors (
    database_id text PRIMARY KEY CHECK (database_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    generation bigint NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991)
);
CREATE FUNCTION generation_floor.accept(p_id text, p_generation bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_generation IS NULL OR p_generation < 1 OR p_generation > 9007199254740991 THEN
        RETURN false;
    END IF;
    -- Lock an unchanged floor against concurrent advances without rewriting it.
    PERFORM 1 FROM generation_floor.floors
    WHERE database_id = p_id AND generation = p_generation FOR SHARE;
    IF FOUND THEN RETURN true; END IF;
    UPDATE generation_floor.floors SET generation = p_generation
    WHERE database_id = p_id AND generation <= p_generation;
    RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION generation_floor.accept(text, bigint) FROM PUBLIC;
CREATE ROLE learnforge_generation_floor_client NOLOGIN;
GRANT USAGE ON SCHEMA generation_floor TO learnforge_generation_floor_client;
GRANT EXECUTE ON FUNCTION generation_floor.accept(text, bigint) TO learnforge_generation_floor_client;
COMMIT;
