import { CollectionEntry } from '../collection/collection.types';
import { FriendEntry, FriendLink } from './friends.types';

export type WantedGame = { bggId: number; name: string; wantedBy: string[]; ownedBy: string[] };

/** Games the user and at least one friend both want to play, most wanted first. */
export function wantTogether(mine: CollectionEntry[], theirs: FriendEntry[], friends: FriendLink[]): WantedGame[] {
  const names = new Map(friends.map(f => [f.friendId, f.friendName]));
  const people = [
    ...mine.map(entry => ({ entry, name: 'You' })),
    ...theirs.flatMap(entry => (names.has(entry.friendId) ? [{ entry, name: names.get(entry.friendId)! }] : [])),
  ];
  const on = (bggId: number, list: string) => people.filter(p => p.entry.bggId === bggId && p.entry.list === list).map(p => p.name);
  return mine
    .filter(entry => entry.list === 'want_to_play')
    .map(({ bggId, name }) => ({ bggId, name, wantedBy: on(bggId, 'want_to_play'), ownedBy: on(bggId, 'owned') }))
    .filter(game => game.wantedBy.length > 1)
    .sort((a, b) => b.wantedBy.length - a.wantedBy.length || a.name.localeCompare(b.name));
}
