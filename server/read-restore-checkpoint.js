import { readRestoreCheckpoint } from './restore-authority.js';

try {
    const floor = process.env.LEARNFORGE_CHECKPOINT_MINIMUM_GENERATION;
    if (!/^[1-9][0-9]*$/.test(floor ?? '')) throw new Error('Missing trusted checkpoint generation floor');
    const result = await readRestoreCheckpoint({
        url: process.env.LEARNFORGE_CHECKPOINT_AUTHORITY_URL,
        databaseId: process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID,
        token: process.env.LEARNFORGE_CHECKPOINT_AUTHORITY_TOKEN,
        minimumGeneration: Number(floor),
    });
    console.log(result.fingerprint);
} catch {
    console.error('Independent checkpoint retrieval failed');
    process.exitCode = 1;
}
