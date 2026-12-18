import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { api, auth, jsonPost, registerUser } from './helpers.js';

type Row = { id: string; user_id: string; name: string; matched_bgg_id: number | null; updated_seq: number; deleted: number };

const upsert = (id: string, name = 'Cascadia?', extra: object = {}, mutationId = crypto.randomUUID()) => ({
  mutationId,
  table: 'placeholder_games',
  op: 'upsert' as const,
  record: { id, name, matchedBggId: null, ...extra },
});

async function push(token: string, mutations: unknown[]) {
  const res = await api('/api/sync/push', { ...jsonPost({ mutations }), headers: { ...jsonPost({}).headers, Authorization: `Bearer ${token}` } });
  return res;
}

const row = (id: string) => env.DB.prepare('SELECT * FROM placeholder_games WHERE id = ?').bind(id).first<Row>();

describe('POST /api/sync/push', () => {
  it('requires a login', async () => {
    const res = await api('/api/sync/push', jsonPost({ mutations: [] }));
    expect(res.status).toBe(401);
  });

  it('upserts a placeholder and assigns increasing sequence numbers', async () => {
    const { token, user } = await registerUser();
    const a = crypto.randomUUID();
    const b = crypto.randomUUID();
    const res = await push(token, [upsert(a, 'One'), upsert(b, 'Two')]);
    expect(res.status).toBe(200);
    const { results } = await res.json<{ results: { status: string }[] }>();
    expect(results.map((r) => r.status)).toEqual(['ok', 'ok']);
    const [ra, rb] = [await row(a), await row(b)];
    expect(ra).toMatchObject({ user_id: user.id, name: 'One', deleted: 0 });
    expect(rb!.updated_seq).toBe(ra!.updated_seq + 1);
  });

  it('updates an existing record and bumps its sequence number', async () => {
    const { token } = await registerUser();
    const id = crypto.randomUUID();
    await push(token, [upsert(id, 'Old')]);
    const before = await row(id);
    await push(token, [upsert(id, 'New', { matchedBggId: 5 })]);
    const after = await row(id);
    expect(after).toMatchObject({ name: 'New', matched_bgg_id: 5 });
    expect(after!.updated_seq).toBeGreaterThan(before!.updated_seq);
  });

  it('applies a resent mutationId once', async () => {
    const { token } = await registerUser();
    const id = crypto.randomUUID();
    const mutation = upsert(id, 'Once');
    const first = await (await push(token, [mutation])).json<{ results: { status: string }[] }>();
    const seq = (await row(id))!.updated_seq;
    const second = await (await push(token, [{ ...mutation, record: { ...mutation.record, name: 'Changed' } }])).json<{
      results: { status: string }[];
    }>();
    expect(first.results[0].status).toBe('ok');
    expect(second.results[0].status).toBe('ok');
    expect(await row(id)).toMatchObject({ updated_seq: seq, name: 'Once' });
  });

  it('deletes by keeping a tombstone', async () => {
    const { token } = await registerUser();
    const id = crypto.randomUUID();
    await push(token, [upsert(id)]);
    const seq = (await row(id))!.updated_seq;
    const res = await push(token, [{ mutationId: crypto.randomUUID(), table: 'placeholder_games', op: 'delete', record: { id } }]);
    expect((await res.json<{ results: { status: string }[] }>()).results[0].status).toBe('ok');
    const after = await row(id);
    expect(after!.deleted).toBe(1);
    expect(after!.updated_seq).toBeGreaterThan(seq);
  });

  it('acknowledges a delete of a missing row and records the mutation', async () => {
    const { token, user } = await registerUser();
    const mutationId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const res = await push(token, [{ mutationId, table: 'placeholder_games', op: 'delete', record: { id } }]);
    expect((await res.json<{ results: { status: string }[] }>()).results[0].status).toBe('ok');
    expect(await row(id)).toBeNull();
    const seen = await env.DB.prepare('SELECT 1 AS x FROM sync_mutations WHERE user_id = ? AND mutation_id = ?').bind(user.id, mutationId).first();
    expect(seen).not.toBeNull();
  });

  it("rejects writes to another user's record and leaves it unchanged", async () => {
    const owner = await registerUser();
    const other = await registerUser();
    const id = crypto.randomUUID();
    await push(owner.token, [upsert(id, 'Mine')]);
    const before = await row(id);
    const res = await push(other.token, [
      upsert(id, 'Stolen'),
      { mutationId: crypto.randomUUID(), table: 'placeholder_games', op: 'delete', record: { id } },
    ]);
    const { results } = await res.json<{ results: { status: string; reason?: string }[] }>();
    expect(results).toMatchObject([
      { status: 'rejected', reason: 'Not yours' },
      { status: 'rejected', reason: 'Not yours' },
    ]);
    expect(await row(id)).toEqual(before);
  });

  it('rejects an invalid record with the validation message', async () => {
    const { token } = await registerUser();
    const id = crypto.randomUUID();
    const res = await push(token, [upsert(id, '')]);
    const { results } = await res.json<{ results: { status: string; reason?: string }[] }>();
    expect(results[0].status).toBe('rejected');
    expect(results[0].reason).toBeTruthy();
    expect(await row(id)).toBeNull();
  });

  it('rejects an unknown table', async () => {
    const { token } = await registerUser();
    const res = await push(token, [{ mutationId: crypto.randomUUID(), table: 'users', op: 'delete', record: { id: 'x' } }]);
    const { results } = await res.json<{ results: unknown[] }>();
    expect(results).toMatchObject([{ status: 'rejected', reason: 'Unknown table' }]);
  });

  it('ignores device-sent userId and updatedSeq', async () => {
    const victim = await registerUser();
    const { token, user } = await registerUser();
    const id = crypto.randomUUID();
    const res = await push(token, [upsert(id, 'Mine', { userId: victim.user.id, updatedSeq: 999, user_id: victim.user.id })]);
    expect((await res.json<{ results: { status: string }[] }>()).results[0].status).toBe('ok');
    const r = await row(id);
    expect(r!.user_id).toBe(user.id);
    expect(r!.updated_seq).not.toBe(999);
  });

  it('rejects more than 100 mutations', async () => {
    const { token } = await registerUser();
    const res = await push(token, Array.from({ length: 101 }, () => upsert(crypto.randomUUID())));
    expect(res.status).toBe(400);
    expect((await res.json<{ error: string }>()).error).toBeTruthy();
  });

  it('rejects an empty or malformed request', async () => {
    const { token } = await registerUser();
    expect((await push(token, [])).status).toBe(400);
    expect((await push(token, [{ nope: true }])).status).toBe(400);
  });
});
