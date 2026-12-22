import { entryId } from '../collection/entry-id';
import { ratingId } from './rating-id';

describe('ratingId', () => {
  it('is the same for the same user and game, and different otherwise', async () => {
    const id = await ratingId('A', 1);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await ratingId('A', 1)).toBe(id);
    expect(new Set([id, await ratingId('B', 1), await ratingId('A', 2), await entryId('A', 1, 'owned')]).size).toBe(4);
  });
});
