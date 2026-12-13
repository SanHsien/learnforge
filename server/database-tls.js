import { readFileSync } from 'node:fs';
import { checkServerIdentity } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import pg from 'pg';

export function createVerifiedPool(connectionString, caPath, { max = 5, statementTimeout = 5000 } = {}) {
    if (!connectionString || !caPath) throw new Error('Database URL and trusted CA are required');
    const url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.password || !url.pathname.slice(1) || url.search || url.hash) {
        throw new Error('Invalid database URL; query parameters are forbidden');
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const database = decodeURIComponent(url.pathname.slice(1));
    if (host.includes('%') || host.includes('/') || database.includes('/') || !database) throw new Error('Invalid database target');
    const ca = readFileSync(caPath, 'utf8');
    const certificates = ca.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    if (!certificates?.length || certificates.some(cert => !new X509Certificate(cert).ca)) throw new Error('Invalid trusted database CA');
    return new pg.Pool({
        host, port: Number(url.port || 5432), database,
        user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
        ssl: { ca, rejectUnauthorized: true, minVersion: 'TLSv1.2', checkServerIdentity: (_name, cert) => checkServerIdentity(host, cert) },
        sslnegotiation: 'postgres', max, connectionTimeoutMillis: 5000, statement_timeout: statementTimeout,
    });
}
