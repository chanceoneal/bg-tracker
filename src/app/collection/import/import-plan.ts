import { CollectionEntry, GameIdentity, ListName } from '../collection.types';

type Place = { bggId: number; list: ListName };
/** What the server read from BoardGameGeek, and the entries the user once removed. */
export type Preview = { games: (GameIdentity & { lists: ListName[] })[]; removed: Place[] };
export type ImportRow = { game: GameIdentity; lists: ListName[] };
/** `already` counts the games with nothing left to add. */
export type ImportPlan = { fresh: ImportRow[]; removedBefore: ImportRow[]; already: number };

const key = ({ bggId, list }: Place) => `${bggId}:${list}`;

/** Compares a preview with the lists on this device. `pendingRemovals` are those the server hasn't heard of yet. */
export function planImport(preview: Preview, entries: CollectionEntry[], pendingRemovals: Place[]): ImportPlan {
  const present = new Set(entries.map(key));
  const removed = new Set([...preview.removed, ...pendingRemovals].map(key));
  const plan: ImportPlan = { fresh: [], removedBefore: [], already: 0 };
  const games = [...preview.games].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  for (const { lists, ...game } of games) {
    const owned = present.has(key({ bggId: game.bggId, list: 'owned' }));
    const missing = lists.filter(list => !present.has(key({ bggId: game.bggId, list })) && !(list === 'wishlist' && owned));
    const wasRemoved = (list: ListName) => removed.has(key({ bggId: game.bggId, list }));
    const fresh = missing.filter(list => !wasRemoved(list));
    const removedBefore = missing.filter(wasRemoved);
    if (fresh.length > 0) plan.fresh.push({ game, lists: fresh });
    if (removedBefore.length > 0) plan.removedBefore.push({ game, lists: removedBefore });
    if (missing.length === 0) plan.already++;
  }
  return plan;
}
