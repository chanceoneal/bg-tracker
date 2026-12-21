import { describe, expect, it } from 'vitest';
import { api, auth, jsonPost, registerUser } from './helpers.js';

type Result = { mutationId: string; status: 'ok' | 'rejected'; reason?: string };

const entry = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  bggId: 295947,
  list: 'owned',
  name: 'Cascadia',
  kind: 'base',
  ...over,
});

async function push(token: string, op: 'upsert' | 'delete', record: Record<string, unknown>): Promise<Result> {
  const mutation = { mutationId: crypto.randomUUID(), table: 'collection_entries', op, record };
  const init = jsonPost({ mutations: [mutation] });
  const res = await api('/api/sync/push', { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  return (await res.json<{ results: Result[] }>()).results[0]!;
}

async function pulled(token: string): Promise<Record<string, unknown>[]> {
  const res = await api('/api/sync/pull?since=0', auth(token));
  const body = await res.json<{ changes: Record<string, Record<string, unknown>[]> }>();
  return body.changes['collection_entries'] ?? [];
}

describe('syncing collection entries', () => {
  it('stores an entry and returns it', async () => {
    const { token } = await registerUser();
    const record = entry();
    expect((await push(token, 'upsert', record)).status).toBe('ok');
    const records = await pulled(token);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ ...record, deleted: false });
  });

  it.each([
    ['a zero bggId', { bggId: 0 }, 'bggId must be positive'],
    ['a fractional bggId', { bggId: 1.5 }, 'bggId must be a whole number'],
    ['an unknown list', { list: 'sold' }, 'list must be owned, wishlist or want_to_play'],
    ['an empty name', { name: '' }, 'Name is required'],
    ['a 301-character name', { name: 'x'.repeat(301) }, 'Name must be at most 300 characters'],
    ['an unknown kind', { kind: 'other' }, 'kind must be base or expansion'],
  ])('refuses %s', async (_label, over, reason) => {
    const { token } = await registerUser();
    expect(await push(token, 'upsert', entry(over))).toMatchObject({ status: 'rejected', reason });
    expect(await pulled(token)).toEqual([]);
  });

  it("refuses another user's entry", async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const record = entry();
    await push(a.token, 'upsert', record);
    const result = await push(b.token, 'upsert', { ...record, name: 'Taken' });
    expect(result).toMatchObject({ status: 'rejected', reason: 'Not yours' });
    expect((await pulled(a.token))[0]).toMatchObject({ name: 'Cascadia', deleted: false });
  });

  it('restores a removed entry', async () => {
    const { token } = await registerUser();
    const record = entry();
    await push(token, 'upsert', record);
    await push(token, 'delete', { id: record.id });
    expect((await pulled(token))[0]).toMatchObject({ id: record.id, deleted: true });
    await push(token, 'upsert', record);
    const records = await pulled(token);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ id: record.id, deleted: false });
  });

  it('hides entries from other users', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    expect((await push(a.token, 'upsert', entry())).status).toBe('ok');
    expect(await pulled(b.token)).toEqual([]);
  });
});
