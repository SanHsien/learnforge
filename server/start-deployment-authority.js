import { createAuthorityServer } from './authority-server.js';
import { createVerifiedPool } from './database-tls.js';
import { createDeploymentAuthorityHandler } from './deployment-authority.js';

async function main() {
    const connectionString = process.env.LEARNFORGE_DEPLOYMENT_READER_DATABASE_URL;
    const port = Number(process.env.LEARNFORGE_DEPLOYMENT_PORT ?? 8790);
    if (!connectionString || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Invalid deployment authority configuration');
    }
    const reader = createVerifiedPool(connectionString, process.env.LEARNFORGE_DEPLOYMENT_READER_DATABASE_CA_PATH, { spkiPins: process.env.LEARNFORGE_DEPLOYMENT_READER_DATABASE_SPKI_PINS });
    reader.on('error', () => console.error('Deployment authority database connection failed'));
    try {
        const handler = createDeploymentAuthorityHandler({
            reader,
            databaseId: process.env.LEARNFORGE_CHECKPOINT_DATABASE_ID,
            instanceId: process.env.LEARNFORGE_DEPLOYMENT_INSTANCE_ID,
            token: process.env.LEARNFORGE_DEPLOYMENT_AUTHORITY_TOKEN,
        });
        await reader.query('SELECT cluster_id FROM checkpoint_authority.current_deployments LIMIT 1');
        const server = createAuthorityServer(handler, {
            certPath: process.env.LEARNFORGE_DEPLOYMENT_TLS_CERT_PATH,
            keyPath: process.env.LEARNFORGE_DEPLOYMENT_TLS_KEY_PATH,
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
        console.log('Deployment authority listening on loopback');
    } catch (error) {
        await reader.end();
        throw error;
    }
}

main().catch(() => {
    console.error('Deployment authority startup failed');
    process.exitCode = 1;
});
