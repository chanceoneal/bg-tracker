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
