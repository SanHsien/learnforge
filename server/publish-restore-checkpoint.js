import { createVerifiedPool } from './database-tls.js';
import { pathToFileURL } from 'node:url';
import { createPostgresCheckpointStore } from './checkpoint-postgres.js';

export async function publishCheckpoint({ store, input, databaseId, expectedGeneration }) {
    if (!/^(0|[1-9][0-9]*)$/.test(expectedGeneration ?? '')) {
        throw new Error('Invalid expected generation');
    }
    let fingerprint = '';
    for await (const chunk of input) {
        fingerprint += chunk.toString('latin1');
        if (fingerprint.length > 65) throw new Error('Invalid checkpoint input');
    }
    if (!/^[0-9a-f]{64}\n?$(?![\s\S])/.test(fingerprint)) throw new Error('Invalid checkpoint input');
    return store.advance(databaseId, Number(expectedGeneration), fingerprint.slice(0, 64));
}

async function main() {
    const connectionString = process.env.LEARNFORGE_CHECKPOINT_WRITER_DATABASE_URL;
    if (!connectionString || process.env.LEARNFORGE_SOURCE_QUIESCED !== 'yes' || process.argv.length !== 2) {
        throw new Error('Invalid checkpoint publisher configuration');
    }
    const writer = createVerifiedPool(connectionString, process.env.LEARNFORGE_CHECKPOINT_WRITER_DATABASE_CA_PATH, { spkiPins: process.env.LEARNFORGE_CHECKPOINT_WRITER_DATABASE_SPKI_PINS, max: 1 });
    writer.on('error', () => console.error('Checkpoint writer connection failed'));
    try {
        const result = await publishCheckpoint({
            store: createPostgresCheckpointStore({ writer }),
            input: process.stdin,
            databaseId: process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID,
            expectedGeneration: process.env.LEARNFORGE_CHECKPOINT_EXPECTED_GENERATION,
        });
        console.log(result.generation);
    } finally {
        await writer.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(() => {
        console.error('Independent checkpoint publication failed');
        process.exitCode = 1;
    });
}
