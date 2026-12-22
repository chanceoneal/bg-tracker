import { expect } from 'vitest';
import { api, auth, jsonPost, registerUser } from './helpers.js';

export type Person = Awaited<ReturnType<typeof registerUser>>;
export type Rec = Record<string, any>;

export function post(who: Person | null, path: string, body: unknown = {}, method = 'POST'): Promise<Response> {
  const init = jsonPost(body);
  return api(path, { ...init, method, headers: { ...init.headers, ...(who ? { Authorization: `Bearer ${who.token}` } : {}) } });
}

export async function pushAll(who: Person, ...changes: [table: string, record: Rec, op?: 'upsert' | 'delete'][]) {
  const mutations = changes.map(([table, record, op = 'upsert']) => ({ mutationId: crypto.randomUUID(), table, op, record }));
  const res = await post(who, '/api/sync/push', { mutations });
  expect(res.status).toBe(200);
  return (await res.json<{ results: { status: string; reason?: string }[] }>()).results;
}

export async function pull(who: Person, since = 0) {
  const res = await api(`/api/sync/pull?since=${since}`, auth(who.token));
  return res.json<{ changes: Record<string, Rec[]>; cursor: number; hasMore: boolean }>();
}

export const links = async (who: Person) => (await pull(who)).changes['friend_links']!.filter((l) => !l['deleted']);
export const shared = async (who: Person) => (await pull(who)).changes['shared_plays']!.filter((p) => !p['deleted']);

export async function befriend(a: Person, b: Person) {
  expect((await post(a, '/api/friends/requests', { username: b.user.username })).status).toBe(204);
  const [link] = (await links(b)).filter((l) => l['friendId'] === a.user.id);
  expect((await post(b, `/api/friends/requests/${link!['id']}/accept`)).status).toBe(204);
}

export async function friends(): Promise<[Person, Person]> {
  const pair: [Person, Person] = [await registerUser(), await registerUser()];
  await befriend(...pair);
  return pair;
}

export const player = (over: Rec = {}) => ({
  id: crypto.randomUUID(), userId: null, guestId: null, isMe: false, name: 'Someone', score: null, team: null, won: false, ...over,
});
export const me = (over: Rec = {}) => player({ isMe: true, name: 'Me', ...over });
export const play = (players: Rec[], over: Rec = {}) => ({
  id: crypto.randomUUID(), status: 'finished', bggId: 295947, placeholderId: null, gameName: 'Cascadia', playedOn: '2026-12-21',
  setupStartedAt: null, gameStartedAt: null, endedAt: null, pauses: [], scoring: 'highest', coopResult: null, players, notes: null, ...over,
});
