import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { pull } from '../src/sync/service.js';
import { api, auth, jsonPost, registerUser } from './helpers.js';

type Pulled = {
  changes: Record<string, Record<string, unknown>[]>;
  cursor: number;
  hasMore: boolean;
};

const mutation = (op: 'upsert' | 'delete', id: string, name = 'Game') => ({
  mutationId: crypto.randomUUID(),
  table: 'placeholder_games',
  op,
  record: op === 'upsert' ? { id, name, matchedBggId: null } : { id },
});

async function push(token: string, mutations: unknown[]) {
  const res = await api('/api/sync/push', {
    ...jsonPost({ mutations }),
    headers: { ...jsonPost({}).headers, Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
}

const getPull = (token: string, since: string) => api(`/api/sync/pull?since=${since}`, auth(token));

describe('GET /api/sync/pull', () => {
  it('requires a login', async () => {
    expect((await api('/api/sync/pull?since=0')).status).toBe(401);
  });

  it('returns everything visible with since=0, tombstones included', async () => {
    const { token, user } = await registerUser();
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    await push(token, [mutation('upsert', a, 'Alive'), mutation('upsert', b, 'Gone'), mutation('delete', b)]);
    const res = await getPull(token, '0');
    expect(res.status).toBe(200);
    const body = await res.json<Pulled>();
    const records = body.changes['placeholder_games'];
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ id: a, userId: user.id, name: 'Alive', matchedBggId: null, deleted: false });
    expect(records[1]).toMatchObject({ id: b, deleted: true });
    expect(typeof records[0]['updatedSeq']).toBe('number');
    expect(typeof records[0]['createdAt']).toBe('string');
    expect(typeof records[0]['updatedAt']).toBe('string');
    expect(records[0]['updatedSeq'] as number).toBeLessThan(records[1]['updatedSeq'] as number);
    expect(body.cursor).toBe(records[1]['updatedSeq']);
    expect(body.hasMore).toBe(false);
  });

  it("never returns another user's records", async () => {
    const mine = await registerUser();
    const theirs = await registerUser();
    const theirId = crypto.randomUUID();
    await push(theirs.token, [mutation('upsert', theirId, 'Secret')]);
    const body = await (await getPull(mine.token, '0')).json<Pulled>();
    expect(body.changes['placeholder_games']).toEqual([]);
  });

  it('only returns records after the cursor', async () => {
    const { token } = await registerUser();
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    await push(token, [mutation('upsert', a)]);
    const first = await (await getPull(token, '0')).json<Pulled>();
    await push(token, [mutation('upsert', b)]);
    const second = await (await getPull(token, String(first.cursor))).json<Pulled>();
    expect(second.changes['placeholder_games'].map((r) => r['id'])).toEqual([b]);
  });

  it('pages with hasMore and a cursor', async () => {
    const { token, user } = await registerUser();
    const ids = Array.from({ length: 5 }, () => crypto.randomUUID());
    await push(token, ids.map((id) => mutation('upsert', id)));
    const pages: { ids: unknown[]; cursor: number; hasMore: boolean }[] = [];
    let since = 0;
    for (let i = 0; i < 5; i++) {
      const page = await pull(env.DB, user.id, since, 2);
      pages.push({ ids: page.changes['placeholder_games'].map((r) => r.id), cursor: page.cursor, hasMore: page.hasMore });
      since = page.cursor;
      if (!page.hasMore) break;
    }
    expect(pages.map((p) => p.ids)).toEqual([ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)]);
    expect(pages.map((p) => p.hasMore)).toEqual([true, true, false]);
    expect(pages[1].cursor).toBeGreaterThan(pages[0].cursor);
    expect(pages[2].cursor).toBeGreaterThan(pages[1].cursor);
  });

  it('returns the current sequence as cursor when nothing changed', async () => {
    const { token } = await registerUser();
    await push(token, [mutation('upsert', crypto.randomUUID())]);
    const { seq } = (await env.DB.prepare('SELECT seq FROM sync_seq').first<{ seq: number }>())!;
    const body = await (await getPull(token, String(seq))).json<Pulled>();
    expect(body).toEqual({ changes: { placeholder_games: [], collection_entries: [], plays: [], guests: [], ratings: [], scoresheets: [], play_photos: [], play_marks: [], friend_links: [], shared_plays: [] }, cursor: seq, hasMore: false });
  });

  it('rejects a negative or non-numeric since', async () => {
    const { token } = await registerUser();
    for (const since of ['-1', 'abc', '1.5', '']) {
      const res = await getPull(token, since);
      expect(res.status, since).toBe(400);
      expect(await res.json()).toEqual({ error: 'Invalid cursor' });
    }
    expect((await api('/api/sync/pull', auth(token))).status).toBe(400);
  });
});
