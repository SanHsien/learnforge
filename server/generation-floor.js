export function createPostgresGenerationFloor(pool) {
    return {
        async accept(databaseId, generation) {
            if (typeof databaseId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(databaseId) ||
                !Number.isSafeInteger(generation) || generation < 1) {
                throw new Error('Invalid generation floor input');
            }
            const result = await pool.query('SELECT generation_floor.accept($1, $2) AS accepted', [databaseId, generation]);
            if (result.rows.length !== 1 || result.rows[0]?.accepted !== true) {
                throw new Error('Generation floor rejected admission');
            }
        },
    };
}
