import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createIdentityService, sessionDigest } from './identity.js';
import { createVerifiedPool } from './database-tls.js';

const clientId = 'learnforge-ci';
const redirectUri = 'https://learnforge.example/auth/callback';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'ci-key', alg: 'RS256', use: 'sig' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const pool = createVerifiedPool(process.env.LEARNFORGE_TEST_IDENTITY_URL, process.env.LEARNFORGE_TEST_DATABASE_CA_PATH, { spkiPins: process.env.LEARNFORGE_TEST_DATABASE_SPKI_PINS });
let issuer;
let authorization;
let consumed = false;
const requests = [];
const server = createServer({ key: readFileSync(process.env.OIDC_TEST_KEY), cert: readFileSync(process.env.OIDC_TEST_CERT) }, async (req, res) => {
    requests.push(req.url);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/.well-known/openid-configuration') {
        return res.end(JSON.stringify({ issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', jwks_uri: issuer + '/jwks', response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['client_secret_post'], code_challenge_methods_supported: ['S256'] }));
    }
    if (req.url === '/jwks') return res.end(JSON.stringify({ keys: [jwk] }));
    if (req.url === '/token' && req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const form = new URLSearchParams(Buffer.concat(chunks).toString());
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!consumed && form.get('code') === 'ci-code' && form.get('redirect_uri') === redirectUri && form.get('client_id') === clientId && form.get('client_secret') === 'synthetic-secret' && challenge === authorization.url.searchParams.get('code_challenge')) {
            consumed = true;
            const now = Math.floor(Date.now() / 1000);
            const unsigned = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode({ iss: issuer, sub: 'ci-oidc-tls', aud: clientId, nonce: authorization.transaction.nonce, iat: now, exp: now + 300 });
            const jwt = unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), keys.privateKey).toString('base64url');
            return res.end(JSON.stringify({ access_token: 'synthetic-access', token_type: 'Bearer', id_token: jwt }));
        }
    }
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'invalid_grant' }));
});
try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    issuer = `https://127.0.0.1:${server.address().port}`;
    const identity = await createIdentityService({ issuer, clientId, clientSecret: 'synthetic-secret', redirectUri, pool });
    authorization = await identity.begin();
    const callback = redirectUri + '?code=ci-code&state=' + encodeURIComponent(authorization.transaction.state);
    const session = await identity.finish(callback, authorization.transaction);
    assert.equal(sessionDigest(session).length, 32);
    await assert.rejects(identity.finish(callback, authorization.transaction));
    await identity.revoke(session);
    assert.ok(requests.includes('/.well-known/openid-configuration'));
    assert.ok(requests.includes('/jwks'));
    assert.equal(requests.filter(path => path === '/token').length, 2);
    console.log('Synthetic OIDC HTTPS and PostgreSQL TLS session integration passed');
} finally {
    server.closeAllConnections();
    await Promise.all([pool.end(), new Promise(resolve => server.close(resolve))]);
}
