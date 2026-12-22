import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { photoKey } from '../src/photos/routes.js';
import { api, auth, jsonPost, registerUser } from './helpers.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

async function pushPhoto(token: string, op: 'upsert' | 'delete' = 'upsert', id: string = crypto.randomUUID()): Promise<string> {
  const record = { id, playId: crypto.randomUUID(), width: 10, height: 10, bytes: 8, takenAt: new Date().toISOString() };
  const init = jsonPost({ mutations: [{ mutationId: crypto.randomUUID(), table: 'play_photos', op, record }] });
  const res = await api('/api/sync/push', { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  return id;
}

function upload(token: string, id: string, body: BodyInit = JPEG): Promise<Response> {
  return api(`/api/photos/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'image/jpeg' },
    body,
  });
}

async function photoRecord(token: string, id: string) {
  const res = await api('/api/sync/pull?since=0', auth(token));
  const body = await res.json<{ changes: Record<string, Record<string, unknown>[]> }>();
  return body.changes['play_photos']!.find((r) => r['id'] === id)!;
}

describe('photo uploads', () => {
  it('stores an upload and marks the record uploaded', async () => {
    const { token, user } = await registerUser();
    const id = await pushPhoto(token);
    const before = await photoRecord(token, id);
    expect((await upload(token, id)).status).toBe(204);
    const stored = await env.PHOTOS.get(photoKey(user.id, id));
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(JPEG);
    const after = await photoRecord(token, id);
    expect(after['uploaded']).toBe(1);
    expect(after['updatedSeq'] as number).toBeGreaterThan(before['updatedSeq'] as number);
  });

  it('replaces an earlier upload', async () => {
    const { token, user } = await registerUser();
    const id = await pushPhoto(token);
    await upload(token, id);
    const second = new Uint8Array([0xff, 0xd8, 0xff, 9]);
    expect((await upload(token, id, second)).status).toBe(204);
    expect(new Uint8Array(await (await env.PHOTOS.get(photoKey(user.id, id)))!.arrayBuffer())).toEqual(second);
  });

  it('refuses a photo with no record', async () => {
    const { token } = await registerUser();
    const res = await upload(token, crypto.randomUUID());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'No such photo' });
  });

  it("refuses another user's photo", async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const id = await pushPhoto(a.token);
    expect((await upload(b.token, id)).status).toBe(404);
  });

  it('refuses a deleted photo', async () => {
    const { token } = await registerUser();
    const id = await pushPhoto(token);
    await pushPhoto(token, 'delete', id);
    const res = await upload(token, id);
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ error: 'This photo was deleted' });
  });

  it('refuses something that is not a JPEG', async () => {
    const { token } = await registerUser();
    const id = await pushPhoto(token);
    const res = await upload(token, id, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Photos must be JPEG' });
  });

  it('refuses a photo over 3 MB', async () => {
    const { token } = await registerUser();
    const id = await pushPhoto(token);
    const big = new Uint8Array(3 * 1024 * 1024 + 1);
    big.set(JPEG);
    const res = await upload(token, id, big);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'Photos must be at most 3 MB' });
  });

  it('refuses an id that is not a UUID', async () => {
    const { token } = await registerUser();
    expect((await upload(token, 'nope')).status).toBe(400);
  });

  it('serves a photo to its owner only', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const id = await pushPhoto(a.token);
    expect((await api(`/api/photos/${id}`, auth(a.token))).status).toBe(404);
    await upload(a.token, id);
    const res = await api(`/api/photos/${id}`, auth(a.token));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    expect((await api(`/api/photos/${id}`, auth(b.token))).status).toBe(404);
  });

  it('requires a login', async () => {
    const id = crypto.randomUUID();
    expect((await api(`/api/photos/${id}`)).status).toBe(401);
    expect((await api(`/api/photos/${id}`, { method: 'PUT', body: JPEG })).status).toBe(401);
  });

  it('limits requests', async () => {
    const { token } = await registerUser();
    const id = crypto.randomUUID();
    let last: Response | undefined;
    for (let i = 0; i < 61; i++) last = await api(`/api/photos/${id}`, auth(token));
    expect(last!.status).toBe(429);
    expect(await last!.json()).toEqual({ error: 'Too many photo requests, try again in a minute' });
  });
});
