import { readRestoreCheckpoint } from './restore-authority.js';
import { createVerifiedPool } from './database-tls.js';
import { createPostgresGenerationFloor } from './generation-floor.js';

let floorPool;

try {
    const floor = process.env.LEARNFORGE_CHECKPOINT_MINIMUM_GENERATION;
    if (!/^[1-9][0-9]*$/.test(floor ?? '')) throw new Error('Missing trusted checkpoint generation floor');
    const result = await readRestoreCheckpoint({
        url: process.env.LEARNFORGE_CHECKPOINT_AUTHORITY_URL,
        databaseId: process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID,
        token: process.env.LEARNFORGE_CHECKPOINT_AUTHORITY_TOKEN,
        minimumGeneration: Number(floor),
    });
    floorPool = createVerifiedPool(process.env.LEARNFORGE_GENERATION_FLOOR_DATABASE_URL, process.env.LEARNFORGE_GENERATION_FLOOR_DATABASE_CA_PATH, { spkiPins: process.env.LEARNFORGE_GENERATION_FLOOR_DATABASE_SPKI_PINS });
    await createPostgresGenerationFloor(floorPool).accept(process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID, result.generation);
    console.log(result.fingerprint);
} catch {
    console.error('Independent checkpoint retrieval failed');
    process.exitCode = 1;
} finally {
    await floorPool?.end();
}
