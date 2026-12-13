import { createAuthorityServer } from './authority-server.js';
import { createVerifiedPool } from './database-tls.js';
import { createPostgresCheckpointStore } from './checkpoint-postgres.js';
import { createCheckpointHandler } from './checkpoint-http.js';

async function main() {
    const connectionString = process.env.LEARNFORGE_CHECKPOINT_READER_DATABASE_URL;
    const port = Number(process.env.LEARNFORGE_CHECKPOINT_PORT ?? 8789);
    if (!connectionString || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Invalid checkpoint authority configuration');
    }
    const reader = createVerifiedPool(connectionString, process.env.LEARNFORGE_CHECKPOINT_READER_DATABASE_CA_PATH, { spkiPins: process.env.LEARNFORGE_CHECKPOINT_READER_DATABASE_SPKI_PINS });
    reader.on('error', () => console.error('Checkpoint database connection failed'));
    try {
        const handler = createCheckpointHandler({
            store: createPostgresCheckpointStore({ reader }),
            databaseId: process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID,
            token: process.env.LEARNFORGE_CHECKPOINT_AUTHORITY_TOKEN,
        });
        await reader.query('SELECT 1 FROM checkpoint_authority.checkpoints LIMIT 1');
        const server = createAuthorityServer(handler, {
            certPath: process.env.LEARNFORGE_CHECKPOINT_TLS_CERT_PATH,
            keyPath: process.env.LEARNFORGE_CHECKPOINT_TLS_KEY_PATH,
        });
        server.requestTimeout = 10000;
        server.headersTimeout = 5000;
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, '127.0.0.1', resolve);
        });
        const shutdown = () => server.close(() => { void reader.end(); });
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
        console.log('Checkpoint authority listening on loopback');
    } catch (error) {
        await reader.end();
        throw error;
    }
}

main().catch(() => {
    console.error('Checkpoint authority startup failed');
    process.exitCode = 1;
});
