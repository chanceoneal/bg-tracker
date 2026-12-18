import { SELF } from 'cloudflare:test';

export function api(path: string, init?: RequestInit): Promise<Response> {
  return SELF.fetch(new URL(path, 'https://bg.test'), init);
}
