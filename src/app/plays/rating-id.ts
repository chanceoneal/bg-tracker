import { uuidV5 } from '../collection/entry-id';

/** Never change this: the same rating saved again would become a second record. */
const NAMESPACE = '0b7f1c2e-4a5d-4f6e-9b3c-8d2e1f0a7c64';

/** The same on every device, so a user has one rating per game and the latest replaces the earlier one. */
export function ratingId(userId: string, bggId: number): Promise<string> {
  return uuidV5(NAMESPACE, `${userId}:${bggId}`);
}
