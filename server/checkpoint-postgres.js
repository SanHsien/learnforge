import { createCheckpointStore } from './checkpoint-store.js';

// Connect to a separate authority database using restricted reader and writer roles.
export function createPostgresCheckpointStore({ reader, writer }) {
    return createCheckpointStore({
        async read(databaseId) {
            const result = await reader.query('SELECT generation, fingerprint FROM checkpoint_authority.checkpoints WHERE database_id = $1', [databaseId]);
            const row = result.rows[0];
            return row && { generation: Number(row.generation), fingerprint: row.fingerprint };
        },
        async compareAndSet(databaseId, expectedGeneration, next) {
            const result = await writer.query('SELECT checkpoint_authority.advance($1, $2, $3) AS advanced', [databaseId, expectedGeneration, next.fingerprint]);
            return result.rows[0]?.advanced === true;
        },
    });
}
