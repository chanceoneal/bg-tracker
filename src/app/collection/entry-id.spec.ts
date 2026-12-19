import { entryId, uuidV5 } from './entry-id';

describe('entryId', () => {
  it('follows the version 5 UUID algorithm', async () => {
    expect(await uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.example.com')).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
  });

  it('is the same for the same user, game and list, and different otherwise', async () => {
    const id = await entryId('A', 1, 'owned');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await entryId('A', 1, 'owned')).toBe(id);
    const others = await Promise.all([entryId('B', 1, 'owned'), entryId('A', 2, 'owned'), entryId('A', 1, 'wishlist')]);
    expect(new Set([id, ...others]).size).toBe(4);
  });
});
