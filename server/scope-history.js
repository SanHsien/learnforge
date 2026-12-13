import { isDeepStrictEqual } from 'node:util';

// Match canonical_sync_version: retain recognized fields, normalize absent source.
function canonicalVersion(entry) {
    const canonical = {};
    for (const field of ['version', 'content', 'contentHash', 'parserStatus', 'createdAt']) {
        if (Object.hasOwn(entry, field)) canonical[field] = entry[field];
    }
    const source = entry.source;
    if (source !== null && typeof source === 'object' && !Array.isArray(source)) {
        canonical.source = {};
        for (const field of ['name', 'type']) {
            if (Object.hasOwn(source, field)) canonical.source[field] = source[field];
        }
    } else {
        canonical.source = source ?? null;
    }
    return canonical;
}

// A decrypted scope must retain every prior attempt and material version.
export function preservesScopeHistory(current, proposed) {
    if (current === null) return true;
    if (![current.attempts, current.versions, proposed.attempts, proposed.versions].every(Array.isArray)) {
        throw new Error('Invalid synchronization history');
    }
    const attempts = new Map(proposed.attempts.map(entry => [entry.id, entry]));
    const versions = new Map(proposed.versions.map(entry => [entry.version, canonicalVersion(entry)]));
    return current.attempts.every(entry => isDeepStrictEqual(entry, attempts.get(entry.id))) &&
        current.versions.every(entry => isDeepStrictEqual(canonicalVersion(entry), versions.get(entry.version)));
}
