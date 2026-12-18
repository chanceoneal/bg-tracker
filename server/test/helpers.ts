import { exports } from 'cloudflare:workers';

export function api(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(new URL(path, 'https://bg.test'), init);
}

function base64url(value: object): string {
  return btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** A JWT that claims `alg: none` and carries no signature. */
export function unsignedNoneToken(payload: object): string {
  return `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url(payload)}.`;
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export function jsonPost(body: unknown, ip: string = crypto.randomUUID()): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify(body),
  };
}

export type TestUser = { id: string; username: string; email: string; avatarUrl: string | null; createdAt: string };

/** Registers a user with unique defaults and returns the response plus the password used. */
export async function registerUser(
  overrides: Partial<{ email: string; username: string; password: string }> = {},
): Promise<{ token: string; user: TestUser; password: string }> {
  const suffix = crypto.randomUUID().slice(0, 8);
  const input = { email: `user-${suffix}@example.com`, username: `user-${suffix}`, password: 'hunter22', ...overrides };
  const res = await api('/api/auth/register', jsonPost(input));
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${await res.text()}`);
  const body = await res.json<{ token: string; user: TestUser }>();
  return { ...body, password: input.password };
}

export function auth(token: string): RequestInit {
  return { headers: { Authorization: `Bearer ${token}` } };
}
