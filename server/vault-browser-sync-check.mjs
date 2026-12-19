import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { randomBytes, randomUUID, createHash, X509Certificate } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createAuthHandler } from './auth-http.js';
import { createDataAccess } from './data-access.js';
import { createVerifiedPool } from './database-tls.js';
import { sessionDigest } from './identity.js';
import { contentHash, validateSyncScope } from '../src/backup-validation.js';

export async function exerciseEncryptedBrowserSync({ database, scope, service, account, query }) {
    const { householdId, learnerId, subjectId } = scope;
    const role = 'lf_browser_' + randomUUID().replaceAll('-', '');
    const password = randomBytes(32).toString('hex');
    const sessions = Array.from({ length: 2 }, () => randomBytes(32).toString('base64url'));
    const marker = 'synthetic-browser-sync-' + randomUUID();
    const createdAt = new Date().toISOString();
    const payload = await validateSyncScope({
        subject: { id: subjectId, learnerId, name: 'Synthetic', material: marker,
            materialVersion: 1, createdAt, concepts: [], questions: [] },
        versions: [{ version: 1, content: marker, source: null,
            contentHash: await contentHash(marker), parserStatus: 'confirmed', createdAt }],
        attempts: [],
    }, learnerId, subjectId);
    const cert = await readFile(process.env.LEARNFORGE_TEST_BROWSER_CERT);
    const key = await readFile(process.env.LEARNFORGE_TEST_BROWSER_KEY);
    const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({
        type: 'spki', format: 'der',
    })).digest('base64');
    const assets = new Map([
        ['/','index.html'], ['/styles.css','styles.css'],
        ['/vendor/mammoth.browser.min.js','vendor/mammoth.browser.min.js'],
        ['/vendor/ocr/tesseract.min.js','vendor/ocr/tesseract.min.js'],
        ...(await readdir('src')).filter(name => name.endsWith('.js')).map(name => ['/src/' + name, 'src/' + name]),
    ]);
    let server, pool, handler;
    query(database, `CREATE ROLE ${role} LOGIN PASSWORD '${password}' IN ROLE learnforge_app;`);
    try {
        for (const token of sessions) {
            query(database, `INSERT INTO learnforge.sessions(token_digest,account_id,expires_at)
                VALUES (decode('${sessionDigest(token).toString('hex')}','hex'),'${account}',now()+interval '1 hour');`);
        }
        pool = createVerifiedPool(`postgresql://${role}:${password}@127.0.0.1/${database}`,
            process.env.LEARNFORGE_TEST_DATABASE_CA_PATH,
            { spkiPins: process.env.LEARNFORGE_TEST_DATABASE_SPKI_PINS });
        const data = createDataAccess(pool, { familyEnvelope: service });
        server = createServer({ cert, key }, async (req, res) => {
            try {
                const path = new URL(req.url, 'https://127.0.0.1').pathname;
                if (path.startsWith('/api/') || path.startsWith('/auth/')) return await handler(req, res);
                const file = assets.get(path);
                if (req.method !== 'GET' || !file) { res.statusCode = 404; return res.end(); }
                res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' :
                    file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8');
                res.end(await readFile(file));
            } catch {
                res.statusCode = 500;
                res.end();
            }
        });
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        const origin = 'https://127.0.0.1:' + server.address().port;
        handler = createAuthHandler({ identity: {}, data, origin, csrfSecret: randomBytes(32) });
        const updated = await new Promise((resolve, reject) => {
            const env = Object.fromEntries(['PATH', 'HOME', 'LANG', 'PLAYWRIGHT_BROWSERS_PATH']
                .filter(name => process.env[name]).map(name => [name, process.env[name]]));
            const child = spawn(process.env.LEARNFORGE_TEST_BROWSER_PYTHON,
                ['tools/vault_cloud_browser_smoke.py'], { env, timeout: 120000 });
            let output = '';
            child.stdout.setEncoding('utf8');
            child.stdout.on('data', chunk => { output += chunk; });
            child.stderr.on('data', chunk => process.stderr.write(chunk));
            child.on('error', reject);
            child.on('close', code => {
                if (code !== 0) return reject(new Error('Browser sync exited: ' + code));
                try { resolve(JSON.parse(output.trim())); } catch (error) { reject(error); }
            });
            child.stdin.on('error', reject);
            child.stdin.end(JSON.stringify({ origin, scope, sessions, marker, payload, spki }));
        });
        const stored = JSON.parse(query(database, `SELECT jsonb_build_object('encrypted',encrypted,'revision',revision,'payload',payload)
            FROM learnforge.learning_scopes WHERE household_id='${householdId}' AND learner_id='${learnerId}' AND subject_id='${subjectId}';`));
        assert.equal(stored.encrypted, true);
        assert.equal(stored.revision, 2);
        assert.ok(!JSON.stringify(stored.payload).includes(marker));
        assert.equal(updated.subject.material, marker + '-2');
        assert.deepEqual(await service.decrypt({ ...scope, revision: 2 }, stored.payload), updated);
    } finally {
        try {
            if (server?.listening) {
                server.closeAllConnections();
                await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
            }
        } finally {
            try { if (pool) await pool.end(); }
            finally {
                for (const token of sessions) {
                    query(database, `DELETE FROM learnforge.sessions WHERE token_digest=decode('${sessionDigest(token).toString('hex')}','hex');`);
                }
                query(database, `DROP ROLE ${role};`);
            }
        }
    }
    console.log('Chromium HTTPS PostgreSQL TLS Vault two-device encrypted synchronization passed');
}
