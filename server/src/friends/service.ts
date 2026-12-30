import { ApiError } from '../errors.js';
import { sharersStatement } from '../nights/access.js';
import { playsNaming, shareStatements } from '../plays/viewers.js';

export type FriendStatus = 'incoming' | 'outgoing' | 'friends';
type LinkRow = { id: string; friend_id: string; status: FriendStatus };

const INVITE_MS = 7 * 24 * 60 * 60 * 1000;
const BAD_INVITE = 'This invite link has expired or was replaced. Ask for a new one.';
const COLLECTION_PAGE = 500;

export type FriendEntries = {
  changes: { id: string; bggId: number; list: string; name: string; kind: string; deleted: boolean; createdAt: string; updatedAt: string }[];
  ratings: { id: string; bggId: number; rating: number; deleted: boolean; createdAt: string; updatedAt: string }[];
  cursor: number;
  hasMore: boolean;
};

/** Friendships and requests. Devices read them through sync and change them only through here. */
export class FriendsService {
  constructor(private readonly db: D1Database) {}

  /** Asks `username` to be friends, or accepts at once if they have already asked. */
  async request(userId: string, username: string): Promise<void> {
    const target = await this.findUser(username.trim());
    if (!target) throw new ApiError('No one has that username', 404);
    if (target === userId) throw new ApiError("That's your own username", 400);
    const existing = await this.db
      .prepare('SELECT id, friend_id, status FROM friend_links WHERE user_id = ? AND friend_id = ? AND deleted = 0')
      .bind(userId, target)
      .first<LinkRow>();
    if (existing?.status === 'friends') throw new ApiError("You're already friends", 409);
    if (existing?.status === 'outgoing') throw new ApiError("You've already asked them", 409);
    if (existing) return this.accept(userId, existing.id);
    await this.db.batch([this.bump(), this.link(userId, target, 'outgoing'), this.link(target, userId, 'incoming')]);
  }

  async accept(userId: string, id: string): Promise<void> {
    const { friend_id: friendId } = await this.own(userId, id, 'incoming');
    const now = new Date().toISOString();
    // The condition holds inside the batch, so a request cancelled a moment ago can't be accepted.
    const accept = this.db
      .prepare(
        `UPDATE friend_links SET status = 'friends', updated_seq = (SELECT seq FROM sync_seq), updated_at = ?1
         WHERE deleted = 0 AND ((user_id = ?2 AND friend_id = ?3 AND status = 'incoming') OR (user_id = ?3 AND friend_id = ?2 AND status = 'outgoing'))`,
      )
      .bind(now, userId, friendId);
    await this.db.batch([this.bump(), accept, ...this.shareBetween(userId, friendId)]);
  }

  /** Turns down a request, or takes back one's own. */
  async decline(userId: string, id: string): Promise<void> {
    const link = await this.own(userId, id, 'incoming', 'outgoing');
    await this.unlink(userId, link.friend_id);
  }

  /** Ends a friendship for both. Plays already shared stay with both. */
  async remove(userId: string, id: string): Promise<void> {
    const link = await this.own(userId, id, 'friends');
    await this.unlink(userId, link.friend_id);
  }

  /** The user's link, made if there is none that still works or if `renew` asks for another. */
  async invite(userId: string, renew: boolean): Promise<{ token: string; expiresAt: string }> {
    const now = new Date();
    if (!renew) {
      const row = await this.db
        .prepare('SELECT token, expires_at FROM invites WHERE user_id = ? AND expires_at > ?')
        .bind(userId, now.toISOString())
        .first<{ token: string; expires_at: string }>();
      if (row) return { token: row.token, expiresAt: row.expires_at };
    }
    const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
    const expiresAt = new Date(now.getTime() + INVITE_MS).toISOString();
    await this.db
      .prepare(
        'INSERT INTO invites (user_id, token, expires_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at',
      )
      .bind(userId, token, expiresAt)
      .run();
    return { token, expiresAt };
  }

  /** Who an invite link is from. */
  async inviter(token: string): Promise<{ id: string; username: string }> {
    const row = await this.db
      .prepare('SELECT u.id, u.username FROM invites i JOIN users u ON u.id = i.user_id WHERE i.token = ? AND i.expires_at > ?')
      .bind(token, new Date().toISOString())
      .first<{ id: string; username: string }>();
    if (!row) throw new ApiError(BAD_INVITE, 404);
    return row;
  }

  /** Makes the user and the link's owner friends at once, whatever request was open. */
  async acceptInvite(userId: string, token: string): Promise<void> {
    const { id } = await this.inviter(token);
    if (id === userId) throw new ApiError('This is your own invite link', 400);
    await this.db.batch([
      this.bump(),
      this.link(userId, id, 'friends'),
      this.link(id, userId, 'friends'),
      ...this.shareBetween(userId, id),
    ]);
  }

  /**
   * What changed in the lists and ratings of each friend, and of people at an open night with the user
   * who show theirs, since the device's cursor for them. Others are left out.
   */
  async collections(userId: string, cursors: Record<string, number>): Promise<Record<string, FriendEntries>> {
    const [friends, sharers] = await this.db.batch<{ person_id: string }>([
      this.db
        .prepare("SELECT friend_id AS person_id FROM friend_links WHERE user_id = ? AND status = 'friends' AND deleted = 0 ORDER BY friend_id")
        .bind(userId),
      sharersStatement(this.db, userId, new Date()),
    ]);
    const people = [...new Set([...friends!.results, ...sharers!.results].map((row) => row.person_id))];
    if (people.length === 0) return {};
    const since = (id: string) => (Object.hasOwn(cursors, id) ? cursors[id]! : 0);
    const results = await this.db.batch<Record<string, unknown>>([
      this.db.prepare('SELECT seq FROM sync_seq WHERE id = 1'),
      // Both tables in one order, so a page ends at the same number for lists and ratings.
      ...people.map((id) =>
        this.db
          .prepare(
            `SELECT id, bgg_id, list, name, kind, NULL AS rating, updated_seq, deleted, created_at, updated_at
             FROM collection_entries WHERE user_id = ?1 AND updated_seq > ?2
             UNION ALL
             SELECT id, bgg_id, NULL, NULL, NULL, rating, updated_seq, deleted, created_at, updated_at
             FROM ratings WHERE user_id = ?1 AND updated_seq > ?2
             ORDER BY updated_seq LIMIT ?3`,
          )
          .bind(id, since(id), COLLECTION_PAGE + 1),
      ),
    ]);
    const seq = results[0]!.results[0]!['seq'] as number;
    const out: Record<string, FriendEntries> = {};
    let room = COLLECTION_PAGE;
    people.forEach((id, i) => {
      const rows = results[i + 1]!.results;
      const kept = rows.slice(0, room);
      room -= kept.length;
      const hasMore = rows.length > kept.length;
      const common = (row: Record<string, unknown>) => ({
        id: row['id'] as string,
        bggId: row['bgg_id'] as number,
        deleted: row['deleted'] === 1,
        createdAt: row['created_at'] as string,
        updatedAt: row['updated_at'] as string,
      });
      out[id] = {
        changes: kept
          .filter((row) => row['rating'] === null)
          .map((row) => ({ ...common(row), list: row['list'] as string, name: row['name'] as string, kind: row['kind'] as string })),
        ratings: kept.filter((row) => row['rating'] !== null).map((row) => ({ ...common(row), rating: row['rating'] as number })),
        cursor: hasMore ? ((kept.at(-1)?.['updated_seq'] as number | undefined) ?? since(id)) : seq,
        hasMore,
      };
    });
    return out;
  }

  /** Friends' scoresheets for a game. Only friends', also during a game night. */
  async scoresheets(userId: string, bggId: number): Promise<{ friendId: string; friendName: string; scoring: string; rows: unknown[]; rounds: number | null }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT f.friend_id, u.username, s.scoring, s.rows, s.rounds
         FROM friend_links f JOIN scoresheets s ON s.user_id = f.friend_id JOIN users u ON u.id = f.friend_id
         WHERE f.user_id = ? AND f.status = 'friends' AND f.deleted = 0 AND s.bgg_id = ? AND s.deleted = 0
         ORDER BY u.username COLLATE NOCASE`,
      )
      .bind(userId, bggId)
      .all<{ friend_id: string; username: string; scoring: string; rows: string; rounds: number | null }>();
    return results.map((r) => ({ friendId: r.friend_id, friendName: r.username, scoring: r.scoring, rows: JSON.parse(r.rows) as unknown[], rounds: r.rounds }));
  }

  /** The exact username, or the only one that differs from it in case alone. */
  private async findUser(username: string): Promise<string | null> {
    const { results } = await this.db
      .prepare('SELECT id, username FROM users WHERE username = ? COLLATE NOCASE LIMIT 20')
      .bind(username)
      .all<{ id: string; username: string }>();
    const exact = results.find((row) => row.username === username);
    return exact?.id ?? (results.length === 1 ? results[0]!.id : null);
  }

  private async own(userId: string, id: string, ...statuses: FriendStatus[]): Promise<LinkRow> {
    const row = await this.db
      .prepare('SELECT id, friend_id, status FROM friend_links WHERE id = ? AND user_id = ? AND deleted = 0')
      .bind(id, userId)
      .first<LinkRow>();
    if (!row || !statuses.includes(row.status)) {
      throw new ApiError(statuses.includes('friends') ? "You're not friends any more" : 'This request is no longer open', 404);
    }
    return row;
  }

  private bump(): D1PreparedStatement {
    return this.db.prepare('UPDATE sync_seq SET seq = seq + 1');
  }

  /** One person's row. A request never replaces a row that is still in use. */
  private link(userId: string, friendId: string, status: FriendStatus): D1PreparedStatement {
    const now = new Date().toISOString();
    return this.db
      .prepare(
        `INSERT INTO friend_links (id, user_id, friend_id, friend_name, status, updated_seq, deleted, created_at, updated_at)
         SELECT ?, ?, id, username, ?, (SELECT seq FROM sync_seq), 0, ?, ? FROM users WHERE id = ?
         ON CONFLICT (user_id, friend_id) DO UPDATE SET status = excluded.status, friend_name = excluded.friend_name,
           updated_seq = excluded.updated_seq, deleted = 0, updated_at = excluded.updated_at
         ${status === 'friends' ? '' : 'WHERE friend_links.deleted = 1'}`,
      )
      .bind(crypto.randomUUID(), userId, status, now, now, friendId);
  }

  private async unlink(userId: string, friendId: string): Promise<void> {
    await this.db.batch([
      this.bump(),
      this.db
        .prepare(
          `UPDATE friend_links SET deleted = 1, updated_seq = (SELECT seq FROM sync_seq), updated_at = ?1
           WHERE (user_id = ?2 AND friend_id = ?3) OR (user_id = ?3 AND friend_id = ?2)`,
        )
        .bind(new Date().toISOString(), userId, friendId),
    ]);
  }

  /** Shares the plays that already name the other, logged before they were friends. */
  private shareBetween(a: string, b: string): D1PreparedStatement[] {
    return [...shareStatements(this.db, playsNaming(a, b)), ...shareStatements(this.db, playsNaming(b, a))];
  }
}
