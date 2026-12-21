import { env } from 'cloudflare:workers';
import * as v from 'valibot';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pull, push } from '../src/sync/service.js';
import { SYNCED_TABLES, type SyncedTable } from '../src/sync/tables.js';

const NAME = 'test_json_things';

const table: SyncedTable = {
  name: NAME,
  fields: { label: 'label', items: 'items' },
  json: ['items'],
  serverFields: { stamped: 'stamped' },
  schema: v.object({
    id: v.string(),
    label: v.string(),
    items: v.array(v.object({ a: v.number('a must be a number') })),
  }),
  canWrite: (userId, existing) => !existing || existing.user_id === userId,
  visibility: { sql: 'user_id = ?', params: (userId) => [userId] },
};

beforeAll(async () => {
  await env.DB.prepare(
    `CREATE TABLE ${NAME} (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL, items TEXT NOT NULL,
     stamped INTEGER NOT NULL DEFAULT 0, updated_seq INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  ).run();
  SYNCED_TABLES[NAME] = table;
});

afterAll(async () => {
  delete SYNCED_TABLES[NAME];
  await env.DB.prepare(`DROP TABLE ${NAME}`).run();
});

const upsert = (record: Record<string, unknown>) => ({
  mutationId: crypto.randomUUID(),
  table: NAME,
  op: 'upsert' as const,
  record: record as { id: string } & Record<string, unknown>,
});

async function pulled(userId: string) {
  return (await pull(env.DB, userId, 0)).changes[NAME] ?? [];
}

describe('JSON and server-set fields', () => {
  it('stores a JSON field and returns it parsed', async () => {
    const userId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const [result] = await push(env.DB, userId, [upsert({ id, label: 'x', items: [{ a: 1 }] })]);
    expect(result).toMatchObject({ status: 'ok' });
    const row = await env.DB.prepare(`SELECT items FROM ${NAME} WHERE id = ?`).bind(id).first<{ items: string }>();
    expect(row?.items).toBe('[{"a":1}]');
    expect((await pulled(userId))[0]).toMatchObject({ id, items: [{ a: 1 }] });
  });

  it("validates the JSON field's shape", async () => {
    const [result] = await push(env.DB, crypto.randomUUID(), [upsert({ id: crypto.randomUUID(), label: 'x', items: [{ a: 'no' }] })]);
    expect(result).toMatchObject({ status: 'rejected', reason: 'a must be a number' });
  });

  it('returns server fields on pull', async () => {
    const userId = crypto.randomUUID();
    const id = crypto.randomUUID();
    await push(env.DB, userId, [upsert({ id, label: 'x', items: [] })]);
    await env.DB.prepare(`UPDATE ${NAME} SET stamped = 1 WHERE id = ?`).bind(id).run();
    expect((await pulled(userId))[0]).toMatchObject({ id, stamped: 1 });
  });

  it('never writes a server field from a push', async () => {
    const userId = crypto.randomUUID();
    const id = crypto.randomUUID();
    await push(env.DB, userId, [upsert({ id, label: 'x', items: [], stamped: 5 })]);
    expect((await pulled(userId))[0]).toMatchObject({ stamped: 0 });
    await env.DB.prepare(`UPDATE ${NAME} SET stamped = 1 WHERE id = ?`).bind(id).run();
    await push(env.DB, userId, [upsert({ id, label: 'y', items: [], stamped: 0 })]);
    expect((await pulled(userId))[0]).toMatchObject({ label: 'y', stamped: 1 });
  });
});
