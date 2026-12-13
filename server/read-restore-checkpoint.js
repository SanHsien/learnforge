import { readRestoreCheckpoint } from './restore-authority.js';

try {
    const result = await readRestoreCheckpoint({
        url: process.env.LEARNFORGE_CHECKPOINT_AUTHORITY_URL,
        databaseId: process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID,
        token: process.env.LEARNFORGE_CHECKPOINT_AUTHORITY_TOKEN,
    });
    console.log(result.fingerprint);
} catch {
    console.error('Independent checkpoint retrieval failed');
    process.exitCode = 1;
}
