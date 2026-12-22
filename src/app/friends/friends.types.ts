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

/** A game on a friend's list. */
export type FriendEntry = CollectionEntry & { friendId: string };
