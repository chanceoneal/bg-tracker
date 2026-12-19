export type ListName = 'owned' | 'wishlist' | 'want_to_play';

/** In the order they are shown. */
export const LISTS: { name: ListName; label: string }[] = [
  { name: 'owned', label: 'Owned' },
  { name: 'wishlist', label: 'Wishlist' },
  { name: 'want_to_play', label: 'Want to Play' },
];

export type GameIdentity = { bggId: number; name: string; kind: 'base' | 'expansion' };

/** "This game is on this list". Its name and kind stand in until the game's details are on the device. */
export type CollectionEntry = GameIdentity & { id: string; list: ListName; createdAt?: string; updatedAt: string };
