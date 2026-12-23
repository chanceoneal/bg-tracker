/** Selects plays `p` whose viewers may have changed. */
export type PlayScope = { sql: string; params: unknown[] };

export const playsById = (userId: string, ids: string[]): PlayScope => ({
  sql: 'p.user_id = ? AND p.id IN (SELECT value FROM json_each(?))',
  params: [userId, JSON.stringify(ids)],
});

/** The plays these photos belong to, for photos whose record is all that is known. */
export const playsOfPhotos = (userId: string, photoIds: string[]): PlayScope => ({
  sql: 'p.user_id = ? AND p.id IN (SELECT play_id FROM play_photos WHERE user_id = ? AND id IN (SELECT value FROM json_each(?)))',
  params: [userId, userId, JSON.stringify(photoIds)],
});

export const playsWithGuests = (userId: string, guestIds: string[]): PlayScope => ({
  sql: `p.user_id = ? AND EXISTS (SELECT 1 FROM json_each(p.players) j WHERE json_extract(j.value, '$.guestId') IN (SELECT value FROM json_each(?)))`,
  params: [userId, JSON.stringify(guestIds)],
});

/** The plays of `userId` that name `friendId`, as themselves or as a linked guest. */
export const playsNaming = (userId: string, friendId: string): PlayScope => ({
  sql:
    `p.user_id = ? AND EXISTS (SELECT 1 FROM json_each(p.players) j WHERE json_extract(j.value, '$.userId') = ? ` +
    `OR json_extract(j.value, '$.guestId') IN (SELECT id FROM guests WHERE user_id = ? AND linked_user_id = ? AND deleted = 0))`,
  params: [userId, friendId, userId, friendId],
});

/** The schema's limit on players, so also the most viewers a play can have. */
const MAX_PLAYERS = 20;

/**
 * Works out again who sees the plays in `scope`, and tells every viewer about them: run it in the
 * same batch as, and after, whatever changed. A player's account is their `userId` or their guest's
 * link. It sees a finished play if it is a friend of the logger now, or saw this play already; a
 * named account that is neither is left out without refusing the play.
 *
 * Every row gets its own sequence number. A pull page can end between any two numbers, so two rows
 * of one user sharing a number could lose one.
 */
export function shareStatements(db: D1Database, scope: PlayScope): D1PreparedStatement[] {
  const inScope = `play_id IN (SELECT p.id FROM plays p WHERE ${scope.sql})`;
  const reserve = db
    .prepare(`UPDATE sync_seq SET seq = seq + ${MAX_PLAYERS} * (SELECT COUNT(*) FROM plays p WHERE ${scope.sql})`)
    .bind(...scope.params);
  return [
    db.prepare(`UPDATE play_viewers SET removed = 2 WHERE removed = 0 AND ${inScope}`).bind(...scope.params),
    db
      .prepare(
        `WITH named AS (
           SELECT p.id AS play_id, p.user_id AS logger_id, json_extract(j.value, '$.id') AS player_id,
                  json_extract(j.value, '$.userId') AS direct_id,
                  COALESCE(json_extract(j.value, '$.userId'), g.linked_user_id) AS user_id
           FROM plays p, json_each(p.players) j
           LEFT JOIN guests g ON g.id = json_extract(j.value, '$.guestId') AND g.user_id = p.user_id AND g.deleted = 0
           WHERE p.status = 'finished' AND p.deleted = 0 AND ${scope.sql}
         ), allowed AS (
           -- Someone in the play both as themselves and as a guest counts as themselves.
           SELECT n.*, ROW_NUMBER() OVER (PARTITION BY n.play_id, n.user_id ORDER BY n.direct_id IS NULL, n.player_id) AS pick
           FROM named n
           WHERE n.user_id IS NOT NULL AND n.user_id <> n.logger_id AND (
             EXISTS (SELECT 1 FROM friend_links f WHERE f.user_id = n.logger_id AND f.friend_id = n.user_id AND f.status = 'friends' AND f.deleted = 0)
             OR EXISTS (SELECT 1 FROM play_viewers v WHERE v.play_id = n.play_id AND v.user_id = n.user_id AND v.removed = 2)
           )
         )
         INSERT INTO play_viewers (play_id, user_id, player_id, updated_seq, removed)
         SELECT play_id, user_id, player_id, (SELECT seq FROM sync_seq) + ROW_NUMBER() OVER (ORDER BY play_id, user_id), 0
         FROM allowed WHERE pick = 1
         ON CONFLICT (play_id, user_id) DO UPDATE SET player_id = excluded.player_id, updated_seq = excluded.updated_seq, removed = 0`,
      )
      .bind(...scope.params),
    reserve,
    db
      .prepare(
        `UPDATE play_viewers SET removed = 1, updated_seq = (SELECT seq FROM sync_seq) + gone.n
         FROM (SELECT play_id AS pid, user_id AS uid, ROW_NUMBER() OVER (ORDER BY play_id, user_id) AS n
               FROM play_viewers WHERE removed = 2 AND ${inScope}) AS gone
         WHERE play_viewers.play_id = gone.pid AND play_viewers.user_id = gone.uid`,
      )
      .bind(...scope.params),
    reserve,
  ];
}

/** Changes to `play_viewers` for one user, with the play as that person may see it. */
export function sharedPlaysStatement(db: D1Database, userId: string, since: number, limit: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT v.play_id AS id, v.player_id, v.updated_seq, v.removed, p.user_id, u.username AS logged_by, p.status, p.bgg_id,
              p.game_name, p.played_on, p.setup_started_at, p.game_started_at, p.ended_at, p.pauses, p.scoring, p.coop_result,
              p.players, p.sheet, p.created_at, p.updated_at,
              (SELECT json_group_array(json_object('id', ph.id, 'width', ph.width, 'height', ph.height, 'bytes', ph.bytes,
                                                   'takenAt', ph.taken_at, 'uploaded', ph.uploaded))
               FROM play_photos ph WHERE ph.play_id = p.id AND ph.user_id = p.user_id AND ph.deleted = 0) AS photos,
              (SELECT json_group_object(o.player_id, o.user_id) FROM play_viewers o WHERE o.play_id = p.id AND o.removed = 0) AS accounts
       FROM play_viewers v JOIN plays p ON p.id = v.play_id JOIN users u ON u.id = p.user_id
       WHERE v.user_id = ? AND v.updated_seq > ? ORDER BY v.updated_seq LIMIT ?`,
    )
    .bind(userId, since, limit);
}

type StoredPlayer = { id: string; isMe: boolean; name: string; score: number | null; team: string | null; won: boolean };

/**
 * A shared play as its viewer gets it: `isMe` marks the viewer, and players with an account the play
 * is shared with carry it. Notes, guest IDs and the placeholder stay with the logger. A play no
 * longer shared has nothing but its ID.
 */
export function toSharedPlay(row: Record<string, unknown>): { id: string; userId: string; updatedSeq: number; deleted: boolean; createdAt: string; updatedAt: string } & Record<string, unknown> {
  const base = {
    id: row['id'] as string,
    userId: row['user_id'] as string,
    updatedSeq: row['updated_seq'] as number,
    deleted: row['removed'] !== 0,
    createdAt: row['created_at'] as string,
    updatedAt: row['updated_at'] as string,
  };
  if (base.deleted) return base;
  const accounts = JSON.parse(row['accounts'] as string) as Record<string, string>;
  return {
    ...base,
    loggedBy: row['logged_by'],
    status: row['status'],
    bggId: row['bgg_id'],
    gameName: row['game_name'],
    playedOn: row['played_on'],
    setupStartedAt: row['setup_started_at'],
    gameStartedAt: row['game_started_at'],
    endedAt: row['ended_at'],
    pauses: JSON.parse(row['pauses'] as string),
    scoring: row['scoring'],
    coopResult: row['coop_result'],
    players: (JSON.parse(row['players'] as string) as StoredPlayer[]).map(({ id, isMe, name, score, team, won }) => ({
      id,
      userId: isMe ? base.userId : (accounts[id] ?? null),
      guestId: null,
      isMe: id === row['player_id'],
      name,
      score,
      team,
      won,
    })),
    sheet: typeof row['sheet'] === 'string' ? JSON.parse(row['sheet']) : null,
    photos: JSON.parse(row['photos'] as string),
  };
}
