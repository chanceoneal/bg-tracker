/** A night with nothing happening for this long is over. */
export const QUIET_MS = 12 * 60 * 60 * 1000;

/** Nights last active at or before this are over. */
export const quietSince = (now: Date) => new Date(now.getTime() - QUIET_MS).toISOString();

/** Everyone whose lists `userId` may see besides friends: people at an open night with them who agreed. */
export function sharersStatement(db: D1Database, userId: string, now: Date): D1PreparedStatement {
  return db
    .prepare(
      `SELECT DISTINCT them.person_id AS person_id
       FROM night_people me
       JOIN game_nights n ON n.id = me.night_id AND n.ended_at IS NULL AND n.last_activity_at > ?2
       JOIN night_people them ON them.night_id = n.id AND them.deleted = 0 AND them.shares_lists = 1
       WHERE me.person_id = ?1 AND me.deleted = 0 AND them.person_id <> ?1`,
    )
    .bind(userId, quietSince(now));
}
