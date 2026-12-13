import test from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresGenerationFloor } from '../server/generation-floor.js';

test('generation floor requires exactly one explicit true result', async () => {
    const floor = rows => createPostgresGenerationFloor({ query: async (sql, args) => {
        assert.equal(sql, 'SELECT generation_floor.accept($1, $2) AS accepted');
        assert.deepEqual(args, ['synthetic', 5]);
        return { rows };
    } });
    await floor([{ accepted: true }]).accept('synthetic', 5);
    for (const rows of [[], [{ accepted: false }], [{ accepted: 'true' }], [{ accepted: true }, { accepted: true }]]) {
        await assert.rejects(floor(rows).accept('synthetic', 5), /rejected/);
    }
});

test('generation floor rejects invalid arguments and propagates database errors', async () => {
    let calls = 0;
    const floor = createPostgresGenerationFloor({ query: async () => {
        calls++;
        throw new Error('database offline');
    } });
    for (const [id, generation] of [['', 1], ['a b', 1], ['synthetic', 0], ['synthetic', 1.5], ['synthetic', Number.MAX_SAFE_INTEGER + 1]]) {
        await assert.rejects(floor.accept(id, generation), /Invalid/);
    }
    assert.equal(calls, 0);
    await assert.rejects(floor.accept('synthetic', 1), /database offline/);
    assert.equal(calls, 1);
});
