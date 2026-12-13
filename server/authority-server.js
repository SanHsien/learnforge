import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { readFileSync } from 'node:fs';

export function createAuthorityServer(handler, { certPath, keyPath } = {}) {
    if (certPath === undefined && keyPath === undefined) {
        return createHttpServer(handler);
    }
    if (!certPath || !keyPath) {
        throw new Error('Both authority TLS certificate and key paths are required');
    }
    return createHttpsServer({
        cert: readFileSync(certPath),
        key: readFileSync(keyPath),
        minVersion: 'TLSv1.2',
    }, handler);
}
