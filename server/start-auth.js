import { createServer } from 'node:http';
import { createVerifiedPool } from './database-tls.js';
import { createPostgresGenerationFloor } from './generation-floor.js';
import { createIdentityService } from './identity.js';
import { createAuthHandler } from './auth-http.js';
import { createDataAccess } from './data-access.js';
import { createFamilyEnvelope } from './family-envelope.js';
import { createVaultKms } from './vault-kms.js';
import { createDeploymentAdmission, requireDeploymentAdmission } from './deployment-admission.js';

// A 32 MiB household backup needs about 2.3 Mbit/s to arrive within this limit.
const REQUEST_TIMEOUT_MS = 120000;

const required = name => {
    const value = process.env[name];
    if (!value) throw new Error(`Missing ${name}`);
    return value;
};

async function main() {
    const origin = required('LEARNFORGE_ORIGIN');
    const familyEnvelope = createFamilyEnvelope(createVaultKms({ url: required('LEARNFORGE_VAULT_URL'), token: required('LEARNFORGE_VAULT_TOKEN') }));
    const secret = required('LEARNFORGE_CSRF_SECRET');
    if (!/^[0-9a-f]{64}$/i.test(secret)) throw new Error('CSRF secret must be 32 random bytes in hexadecimal');
    const port = Number(process.env.LEARNFORGE_AUTH_PORT ?? 8788);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid auth port');
    const appUrl = required('LEARNFORGE_APP_DATABASE_URL');
    const pool = createVerifiedPool(required('LEARNFORGE_IDENTITY_DATABASE_URL'), required('LEARNFORGE_IDENTITY_DATABASE_CA_PATH'), { spkiPins: required('LEARNFORGE_IDENTITY_DATABASE_SPKI_PINS'), statementTimeout: 10000 });
    const appPool = createVerifiedPool(appUrl, required('LEARNFORGE_APP_DATABASE_CA_PATH'), { spkiPins: required('LEARNFORGE_APP_DATABASE_SPKI_PINS'), statementTimeout: 10000 });
    appPool.on('error', () => console.error('Application database connection failed'));
    pool.on('error', () => console.error('Identity database connection failed'));
    let floorPool;
    let admissionIdentityPool;
    let admissionAppPool;
    try {
        floorPool = createVerifiedPool(required('LEARNFORGE_GENERATION_FLOOR_DATABASE_URL'), required('LEARNFORGE_GENERATION_FLOOR_DATABASE_CA_PATH'), { spkiPins: required('LEARNFORGE_GENERATION_FLOOR_DATABASE_SPKI_PINS') });
        floorPool.on('error', () => console.error('Generation floor database connection failed'));
        const floor = required('LEARNFORGE_CHECKPOINT_MINIMUM_GENERATION');
        if (!/^[1-9][0-9]*$/.test(floor)) throw new Error('Invalid trusted generation floor');
        admissionIdentityPool = createVerifiedPool(required('LEARNFORGE_IDENTITY_DATABASE_URL'), required('LEARNFORGE_IDENTITY_DATABASE_CA_PATH'), { spkiPins: required('LEARNFORGE_IDENTITY_DATABASE_SPKI_PINS'), max: 1 });
        admissionAppPool = createVerifiedPool(appUrl, required('LEARNFORGE_APP_DATABASE_CA_PATH'), { spkiPins: required('LEARNFORGE_APP_DATABASE_SPKI_PINS'), max: 1 });
        admissionIdentityPool.on('error', () => console.error('Identity admission database connection failed'));
        admissionAppPool.on('error', () => console.error('Application admission database connection failed'));
        const revalidate = createDeploymentAdmission({
            url: required('LEARNFORGE_DEPLOYMENT_AUTHORITY_URL'),
            token: required('LEARNFORGE_DEPLOYMENT_AUTHORITY_TOKEN'),
            databaseId: required('LEARNFORGE_CHECKPOINT_DATABASE_ID'),
            instanceId: required('LEARNFORGE_DEPLOYMENT_INSTANCE_ID'),
            minimumGeneration: Number(floor), identityPool: admissionIdentityPool, appPool: admissionAppPool,
            generationFloor: createPostgresGenerationFloor(floorPool),
        });
        await revalidate();
        const identity = await createIdentityService({
            issuer: required('LEARNFORGE_OIDC_ISSUER'),
            clientId: required('LEARNFORGE_OIDC_CLIENT_ID'),
            clientSecret: required('LEARNFORGE_OIDC_CLIENT_SECRET'),
            redirectUri: new URL('/auth/callback', origin).href,
            pool, beforeCommit: client => revalidate({ transaction: { client, kind: 'identity' } }),
        });
        const handler = createAuthHandler({ identity, data: createDataAccess(appPool, { familyEnvelope, beforeCommit: client => revalidate({ transaction: { client, kind: 'app' } }) }), origin, csrfSecret: Buffer.from(secret, 'hex') });
        const server = createServer(requireDeploymentAdmission(handler, revalidate));
        server.requestTimeout = REQUEST_TIMEOUT_MS;
        server.headersTimeout = 10000;
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, '127.0.0.1', resolve);
        });
        const shutdown = () => server.close(() => { void Promise.all([pool.end(), appPool.end(), floorPool?.end(), admissionIdentityPool?.end(), admissionAppPool?.end()]); });
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
        console.log(`LearnForge identity service listening on loopback port ${port}`);
    } catch (error) {
        await Promise.all([pool.end(), appPool.end(), floorPool?.end(), admissionIdentityPool?.end(), admissionAppPool?.end()]);
        throw error;
    }
}

main().catch(() => {
    console.error('LearnForge identity service startup failed; check configuration and provider connectivity');
    process.exitCode = 1;
});
