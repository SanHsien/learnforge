import { readFileSync } from 'node:fs';
import { checkServerIdentity } from 'node:tls';
import { createHash, X509Certificate } from 'node:crypto';
import pg from 'pg';

export function createVerifiedPool(connectionString, caPath, { spkiPins, max = 5, statementTimeout = 5000 } = {}) {
    if (!connectionString || !caPath) throw new Error('Database URL and trusted CA are required');
    if (typeof spkiPins !== 'string' || !/^[0-9a-f]{64}(,[0-9a-f]{64})?$(?![\s\S])/.test(spkiPins)) {
        throw new Error('One or two trusted database SPKI SHA-256 pins are required');
    }
    const pins = new Set(spkiPins.split(','));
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
        ssl: { ca, rejectUnauthorized: true, minVersion: 'TLSv1.2', checkServerIdentity: (_name, cert) => {
            const error = checkServerIdentity(host, cert);
            if (error) return error;
            const key = new X509Certificate(cert.raw).publicKey.export({ type: 'spki', format: 'der' });
            const fingerprint = createHash('sha256').update(key).digest('hex');
            if (!pins.has(fingerprint)) return new Error('Database TLS public key pin mismatch');
        } },
        sslnegotiation: 'postgres', max, connectionTimeoutMillis: 5000, statement_timeout: statementTimeout,
    });
}
