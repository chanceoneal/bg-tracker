import * as v from 'valibot';
import type { Mutation } from '../sync/service.js';
import { quietSince } from './access.js';
import {
  nightGameSchema,
  nightPersonSchema,
  nightSchema,
  type NightGameRecord,
  type NightPersonRecord,
  type NightRecord,
} from './schemas.js';

const SCHEMAS: Record<string, v.GenericSchema> = {
  game_nights: nightSchema,
  night_people: nightPersonSchema,
  night_games: nightGameSchema,
};
export const isNightTable = (table: string) => Object.hasOwn(SCHEMAS, table);

const MAX_PEOPLE = 20;
const MAX_GAMES = 100;
const NOT_THERE = 'You’re no longer at this game night';

type Item = { nightId: string; personId: string | null; deleted: boolean };
type Outcome = { reason: string } | { statements: D1PreparedStatement[] };

/**
 * ?1 is the user and ?2 the night: the user is at the night, or has just started it and isn't on its
 * list yet. Someone removed or who left has a deleted row, so neither holds.
 */
const MAY_WRITE = `(
  EXISTS (SELECT 1 FROM night_people w WHERE w.night_id = ?2 AND w.person_id = ?1 AND w.deleted = 0)
  OR (EXISTS (SELECT 1 FROM game_nights s WHERE s.id = ?2 AND s.user_id = ?1)
      AND NOT EXISTS (SELECT 1 FROM night_people w WHERE w.night_id = ?2 AND w.person_id = ?1)))`;

/**
 * Pushed changes to game nights, which everyone at a night may make. What is allowed is decided from
 * what was loaded and what this push has changed so far, and checked again in each write, so someone
 * removed a moment ago changes nothing.
 */
export class NightWrites {
  /** Nights changed by this push. */
  readonly touched = new Set<string>();

  private constructor(
    private readonly db: D1Database,
    private readonly userId: string,
    private readonly now: string,
    private readonly nights: Set<string>,
    /** Nights the user may change. */
    private readonly mine: Set<string>,
    private readonly people: Map<string, Item>,
    private readonly games: Map<string, Item>,
    private readonly friends: Set<string>,
  ) {}

  static async load(db: D1Database, userId: string, now: string, mutations: Mutation[]): Promise<NightWrites> {
    const ids = mutations.filter((m) => isNightTable(m.table)).flatMap((m) => [m.record.id, m.record['nightId']]);
    const known = JSON.stringify([...new Set(ids.filter((id) => typeof id === 'string'))]);
    if (known === '[]') return new NightWrites(db, userId, now, new Set(), new Set(), new Map(), new Map(), new Set());
    // The nights named, and those of the people and games named: a delete carries only its record's ID.
    const nights = `SELECT id FROM game_nights WHERE id IN (SELECT value FROM json_each(?1))
      UNION SELECT night_id FROM night_people WHERE id IN (SELECT value FROM json_each(?1))
      UNION SELECT night_id FROM night_games WHERE id IN (SELECT value FROM json_each(?1))`;
    const [found, people, games, friends] = await db.batch<Record<string, string | number | null>>([
      db.prepare(`SELECT id, user_id FROM game_nights WHERE id IN (${nights})`).bind(known),
      db.prepare(`SELECT id, night_id, person_id, deleted FROM night_people WHERE night_id IN (${nights})`).bind(known),
      db.prepare(`SELECT id, night_id, NULL AS person_id, deleted FROM night_games WHERE night_id IN (${nights})`).bind(known),
      db.prepare("SELECT friend_id FROM friend_links WHERE user_id = ? AND status = 'friends' AND deleted = 0").bind(userId),
    ]);
    const items = (rows: Record<string, string | number | null>[]) =>
      new Map(
        rows.map((r) => [r['id'] as string, { nightId: r['night_id'] as string, personId: r['person_id'] as string | null, deleted: r['deleted'] === 1 }]),
      );
    const there = items(people!.results);
    const own = [...there.values()].filter((p) => p.personId === userId);
    const mine = new Set(own.filter((p) => !p.deleted).map((p) => p.nightId));
    for (const night of found!.results) {
      const id = night['id'] as string;
      if (night['user_id'] === userId && !own.some((p) => p.nightId === id)) mine.add(id);
    }
    return new NightWrites(
      db,
      userId,
      now,
      new Set(found!.results.map((r) => r['id'] as string)),
      mine,
      there,
      items(games!.results),
      new Set(friends!.results.map((r) => r['friend_id'] as string)),
    );
  }

  write(m: Mutation): Outcome {
    if (m.op === 'delete') return this.remove(m.table, m.record.id);
    const parsed = v.safeParse(SCHEMAS[m.table]!, m.record);
    if (!parsed.success) return { reason: parsed.issues[0]?.message ?? 'Invalid record' };
    if (m.table === 'game_nights') return this.night(parsed.output as NightRecord);
    if (m.table === 'night_people') return this.person(parsed.output as NightPersonRecord);
    return this.game(parsed.output as NightGameRecord);
  }

  /** Nights that were already over are closed first, so nothing in this push brings one back. */
  before(nightIds: string[]): D1PreparedStatement {
    return this.db
      .prepare(
        `UPDATE game_nights SET ended_at = last_activity_at
         WHERE ended_at IS NULL AND last_activity_at <= ?1 AND id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(quietSince(new Date(this.now)), JSON.stringify(nightIds));
  }

  /** Something happened at these nights. A play counts only if its logger is there. */
  after(nightIds: string[]): D1PreparedStatement {
    return this.db
      .prepare(
        `UPDATE game_nights SET last_activity_at = ?1
         WHERE ended_at IS NULL AND last_activity_at > ?2 AND id IN (SELECT value FROM json_each(?3))
           AND EXISTS (SELECT 1 FROM night_people p WHERE p.night_id = game_nights.id AND p.person_id = ?4)`,
      )
      .bind(this.now, quietSince(new Date(this.now)), JSON.stringify(nightIds), this.userId);
  }

  private night(record: NightRecord): Outcome {
    const { id, hostUserId, startedAt, endedAt } = record;
    this.touched.add(id);
    if (!this.nights.has(id)) {
      this.nights.add(id);
      this.mine.add(id);
      // A night started offline was last active when it started, not when it arrives.
      const active = startedAt < this.now ? startedAt : this.now;
      return {
        statements: [
          this.db
            .prepare(
              `INSERT INTO game_nights (id, user_id, host_user_id, started_at, ended_at, last_activity_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
            )
            .bind(id, this.userId, hostUserId, startedAt, endedAt, active, this.now, this.now),
        ],
      };
    }
    if (!this.mine.has(id)) return { reason: NOT_THERE };
    return {
      statements: [
        this.db
          .prepare(
            // Once ended, a night stays ended: a change from a phone that didn't know can't reopen it.
            `UPDATE game_nights SET host_user_id = ?3, ended_at = COALESCE(ended_at, ?4), updated_at = ?5 WHERE id = ?2 AND ${MAY_WRITE}`,
          )
          .bind(this.userId, id, hostUserId, endedAt, this.now),
      ],
    };
  }

  private person(record: NightPersonRecord): Outcome {
    const { id, nightId, userId: personId, name, sharesLists } = record;
    const existing = this.people.get(id);
    if (!this.mine.has(nightId)) return { reason: NOT_THERE };
    if (existing && (existing.nightId !== nightId || existing.personId !== personId)) return { reason: 'This is someone else' };
    const own = personId === this.userId;
    const there = existing && !existing.deleted;
    if (personId !== null && !own && !there && !this.friends.has(personId)) return { reason: 'You can only add your friends' };
    if (!there && this.count(this.people, nightId) >= MAX_PEOPLE) return { reason: `A game night can have at most ${MAX_PEOPLE} people` };
    this.people.set(id, { nightId, personId, deleted: false });
    this.touched.add(nightId);
    return {
      statements: [
        this.db
          .prepare(
            // Only the person themself answers whether their lists are shown; being added again asks anew.
            `INSERT INTO night_people (id, user_id, night_id, person_id, name, shares_lists, deleted, created_at, updated_at)
             SELECT ?3, ?1, ?2, ?4, COALESCE((SELECT username FROM users WHERE id = ?4), ?5), ?6, 0, ?7, ?7 WHERE ${MAY_WRITE}
             ON CONFLICT (id) DO UPDATE SET name = excluded.name, deleted = 0, updated_at = excluded.updated_at,
               shares_lists = CASE WHEN ?4 = ?1 THEN excluded.shares_lists WHEN night_people.deleted = 1 THEN NULL ELSE night_people.shares_lists END`,
          )
          .bind(this.userId, nightId, id, personId, name, own && sharesLists !== null ? Number(sharesLists) : null, this.now),
      ],
    };
  }

  private game(record: NightGameRecord): Outcome {
    const { id, nightId, bggId, name, kind, ownerId } = record;
    const existing = this.games.get(id);
    if (!this.mine.has(nightId)) return { reason: NOT_THERE };
    if (existing && existing.nightId !== nightId) return { reason: 'This game is at another night' };
    if ((!existing || existing.deleted) && this.count(this.games, nightId) >= MAX_GAMES) {
      return { reason: `People can bring at most ${MAX_GAMES} games` };
    }
    this.games.set(id, { nightId, personId: null, deleted: false });
    this.touched.add(nightId);
    return {
      statements: [
        this.db
          .prepare(
            `INSERT INTO night_games (id, user_id, night_id, bgg_id, name, kind, owner_id, deleted, created_at, updated_at)
             SELECT ?3, ?1, ?2, ?4, ?5, ?6, ?7, 0, ?8, ?8 WHERE ${MAY_WRITE}
             ON CONFLICT (id) DO UPDATE SET bgg_id = excluded.bgg_id, name = excluded.name, kind = excluded.kind,
               owner_id = excluded.owner_id, deleted = 0, updated_at = excluded.updated_at`,
          )
          .bind(this.userId, nightId, id, bggId, name, kind, ownerId, this.now),
      ],
    };
  }

  private remove(table: string, id: string): Outcome {
    if (table === 'game_nights') return { reason: 'A game night can only be ended' };
    const items = table === 'night_people' ? this.people : this.games;
    const existing = items.get(id);
    if (!existing || existing.deleted) return { statements: [] };
    if (!this.mine.has(existing.nightId)) return { reason: NOT_THERE };
    items.set(id, { ...existing, deleted: true });
    this.touched.add(existing.nightId);
    if (table === 'night_people' && existing.personId === this.userId) this.mine.delete(existing.nightId);
    return {
      statements: [
        this.db
          .prepare(`UPDATE ${table} SET deleted = 1, updated_at = ?4 WHERE id = ?3 AND night_id = ?2 AND ${MAY_WRITE}`)
          .bind(this.userId, existing.nightId, id, this.now),
      ],
    };
  }

  private count(items: Map<string, Item>, nightId: string): number {
    return [...items.values()].filter((item) => item.nightId === nightId && !item.deleted).length;
  }
}
