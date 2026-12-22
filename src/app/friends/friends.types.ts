import { CollectionEntry } from '../collection/collection.types';

/** One person's side of a friendship or a request, as the server keeps it. */
export type FriendLink = {
  id: string;
  /** The other person's account. */
  friendId: string;
  friendName: string;
  status: 'incoming' | 'outgoing' | 'friends';
  createdAt?: string;
  updatedAt: string;
};

/** A game on a friend's list, or on that of someone at an open game night who shows theirs. */
export type FriendEntry = CollectionEntry & { friendId: string };

/** A friend's rating of a game. */
export type FriendRating = { id: string; friendId: string; bggId: number; rating: number; createdAt?: string; updatedAt: string };
