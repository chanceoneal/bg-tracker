import { uuidV5 } from '../collection/entry-id';

/** Never change this: the same person or game added again would become a second record. */
const NAMESPACE = '5c1f6f0e-8b1d-4b7a-9a56-2f4f0a1f7d35';

/** The same on every phone, so two people adding the same person make one record. */
export function nightPersonId(nightId: string, person: { userId: string | null; name: string }): Promise<string> {
  return uuidV5(NAMESPACE, person.userId ? `${nightId}:account:${person.userId}` : `${nightId}:guest:${person.name.trim().toLowerCase()}`);
}

export function nightGameId(nightId: string, bggId: number): Promise<string> {
  return uuidV5(NAMESPACE, `${nightId}:game:${bggId}`);
}
