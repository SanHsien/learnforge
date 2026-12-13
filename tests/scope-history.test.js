import test from 'node:test';
import assert from 'node:assert/strict';
import { preservesScopeHistory } from '../server/scope-history.js';

const current = {
    attempts: [{ id: 'a', score: 1 }],
    versions: [{ version: 1, content: 'original', source: { name: 'file', type: 'text', legacy: true }, legacy: true }],
};

test('decrypted history permits append and legacy metadata normalization', () => {
    const proposed = {
        attempts: [{ score: 1, id: 'a' }, { id: 'b', score: 2 }],
        versions: [{ version: 1, content: 'original', source: { type: 'text', name: 'file' } }, { version: 2 }],
    };
    assert.equal(preservesScopeHistory(current, proposed), true);
    assert.equal(preservesScopeHistory(null, proposed), true);
    assert.equal(preservesScopeHistory({ attempts: [], versions: [{ version: 1 }] },
        { attempts: [], versions: [{ version: 1, source: null }] }), true);
});

test('decrypted history rejects changed or removed material and attempts', () => {
    for (const proposed of [
        { ...current, attempts: [] },
        { ...current, attempts: [{ id: 'a', score: 2 }] },
        { ...current, versions: [] },
        { ...current, versions: [{ ...current.versions[0], content: 'changed' }] },
        { ...current, versions: [{ ...current.versions[0], source: { name: 'other', type: 'text' } }] },
    ]) assert.equal(preservesScopeHistory(current, proposed), false);
    assert.throws(() => preservesScopeHistory({}, current), /Invalid synchronization history/);
});
