import { ListName } from './collection.types';

/** Never change this: the same game added again would become a second record. */
const NAMESPACE = '169d5911-aea6-467d-b710-e30efcb7dd63';

/** The same on every device, so two devices adding a game to a list offline make one record. */
export function entryId(userId: string, bggId: number, list: ListName): Promise<string> {
  return uuidV5(NAMESPACE, `${userId}:${bggId}:${list}`);
}

/** A name-based UUID (RFC 9562, version 5). */
export async function uuidV5(namespace: string, name: string): Promise<string> {
  const space = namespace.replaceAll('-', '').match(/../g)!.map(byte => parseInt(byte, 16));
  const input = new Uint8Array([...space, ...new TextEncoder().encode(name)]);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', input)).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
