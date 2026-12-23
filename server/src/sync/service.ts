import * as v from 'valibot';
import { NightWrites, isNightTable } from '../nights/push.js';
import { playsById, playsOfPhotos, playsWithGuests, shareStatements, sharedPlaysStatement, toSharedPlay } from '../plays/viewers.js';
import { SYNCED_TABLES, type SyncedTable } from './tables.js';

export type Mutation = {
  mutationId: string;
  table: string;
  op: 'upsert' | 'delete';
  record: { id: string } & Record<string, unknown>;
};

export type MutationResult =
  | { mutationId: string; status: 'ok' }
  | { mutationId: string; status: 'rejected'; reason: string };

const rejected = (mutationId: string, reason: string): MutationResult => ({ mutationId, status: 'rejected', reason });

// D1 allows 100 bound parameters per query; one is the user id (or the table is fixed).
const CHUNK = 99;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

const placeholders = (n: number) => Array(n).fill('?').join(', ');

async function findSeen(db: D1Database, userId: string, mutationIds: string[]): Promise<Set<string>> {
  const seen = new Set<string>();
  for (const part of chunks([...new Set(mutationIds)])) {
    const { results } = await db
      .prepare(`SELECT mutation_id FROM sync_mutations WHERE user_id = ? AND mutation_id IN (${placeholders(part.length)})`)
      .bind(userId, ...part)
      .all<{ mutation_id: string }>();
    for (const r of results) seen.add(r.mutation_id);
  }
  return seen;
}

async function findOwners(db: D1Database, table: string, ids: string[]): Promise<Map<string, { user_id: string }>> {
  const owners = new Map<string, { user_id: string }>();
  for (const part of chunks([...new Set(ids)])) {
    const { results } = await db
      .prepare(`SELECT id, user_id FROM ${table} WHERE id IN (${placeholders(part.length)})`)
      .bind(...part)
      .all<{ id: string; user_id: string }>();
    for (const r of results) owners.set(r.id, { user_id: r.user_id });
  }
  return owners;
}

/** The guests among `ids` that exist, with their links, and the user's friends. */
async function findLinks(db: D1Database, userId: string, ids: string[]) {
  const [guests, friends] = await db.batch<Record<string, string | null>>([
    db
      .prepare('SELECT id, linked_user_id FROM guests WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))')
      .bind(userId, JSON.stringify(ids)),
    db.prepare("SELECT friend_id FROM friend_links WHERE user_id = ? AND status = 'friends' AND deleted = 0").bind(userId),
  ]);
  return {
    linked: new Map(guests!.results.map((r) => [r['id']!, r['linked_user_id'] ?? null])),
    friends: new Set(friends!.results.map((r) => r['friend_id']!)),
  };
}

/**
 * Writes a record with the current sequence number. The owner check at the end holds even if the
 * record was created by someone else after `canWrite` ran. A later table that several people may
 * write needs its own rule here.
 */
export function upsertStatement(
  db: D1Database,
  table: SyncedTable,
  userId: string,
  record: Record<string, unknown>,
  now: string,
): D1PreparedStatement {
  const entries = Object.entries(table.fields);
  const columns = entries.map(([, column]) => column);
  const json = new Set(table.json ?? []);
  const values = entries.map(([field]) => {
    const value = record[field] ?? null;
    return json.has(field) && value !== null ? JSON.stringify(value) : value;
  });
  const kept = new Set((table.keepIfMissing ?? []).filter((field) => record[field] === undefined).map((field) => table.fields[field]));
  const updated = columns.filter((c) => !kept.has(c));
  return db
    .prepare(
      `INSERT INTO ${table.name} (id, user_id, ${columns.join(', ')}, updated_seq, deleted, created_at, updated_at) ` +
        `VALUES (?, ?, ${placeholders(columns.length)}, (SELECT seq FROM sync_seq), 0, ?, ?) ` +
        `ON CONFLICT(id) DO UPDATE SET ${updated.map((c) => `${c} = excluded.${c}`).join(', ')}, ` +
        `updated_seq = excluded.updated_seq, deleted = 0, updated_at = excluded.updated_at ` +
        `WHERE ${table.name}.user_id = excluded.user_id`,
    )
    .bind(String(record['id']), userId, ...values, now, now);
}

/**
 * Applies mutations in order. A mutation already applied is acknowledged without writing again.
 * Results are decided in memory, so later mutations see earlier ones, and all accepted writes go
 * out in one batch: the number of D1 calls does not grow with the number of mutations.
 */
export async function push(db: D1Database, userId: string, mutations: Mutation[]): Promise<MutationResult[]> {
  const seen = await findSeen(db, userId, mutations.map((m) => m.mutationId));

  const idsByTable = new Map<string, string[]>();
  for (const m of mutations) {
    if (!Object.hasOwn(SYNCED_TABLES, m.table)) continue;
    const ids = idsByTable.get(m.table) ?? [];
    ids.push(m.record.id);
    idsByTable.set(m.table, ids);
  }
  const owners = new Map<string, Map<string, { user_id: string }>>();
  for (const [table, ids] of idsByTable) owners.set(table, await findOwners(db, table, ids));

  const guestIds = idsByTable.get('guests') ?? [];
  const links = guestIds.length > 0 ? await findLinks(db, userId, guestIds) : null;
  // What the accepted changes touch, to work out who sees those plays once everything is written.
  const touched = { plays: new Set<string>(), photos: new Set<string>(), guests: new Set<string>() };

  const now = new Date().toISOString();
  const nights = await NightWrites.load(db, userId, now, mutations);
  const statements: D1PreparedStatement[] = [];
  const results: MutationResult[] = [];

  for (const m of mutations) {
    if (seen.has(m.mutationId)) {
      results.push({ mutationId: m.mutationId, status: 'ok' });
      continue;
    }
    const log = db
      .prepare('INSERT INTO sync_mutations (user_id, mutation_id, applied_at) VALUES (?, ?, ?)')
      .bind(userId, m.mutationId, now);
    if (isNightTable(m.table)) {
      const outcome = nights.write(m);
      if ('reason' in outcome) {
        results.push(rejected(m.mutationId, outcome.reason));
        continue;
      }
      statements.push(...outcome.statements, log);
      seen.add(m.mutationId);
      results.push({ mutationId: m.mutationId, status: 'ok' });
      continue;
    }
    const table = Object.hasOwn(SYNCED_TABLES, m.table) ? SYNCED_TABLES[m.table] : undefined;
    if (!table) {
      results.push(rejected(m.mutationId, 'Unknown table'));
      continue;
    }

    let record: Record<string, unknown> = { id: m.record.id };
    if (m.op === 'upsert') {
      const parsed = v.safeParse(table.schema, m.record);
      if (!parsed.success) {
        results.push(rejected(m.mutationId, parsed.issues[0]?.message ?? 'Invalid record'));
        continue;
      }
      record = parsed.output as Record<string, unknown>;
    }
    const id = String(record['id']);
    const tableOwners = owners.get(table.name)!;
    const existing = tableOwners.get(id) ?? null;
    if (!table.canWrite(userId, existing)) {
      results.push(rejected(m.mutationId, 'Not yours'));
      continue;
    }
    if (table.name === 'guests' && links) {
      const before = links.linked.get(id) ?? null;
      const after = m.op === 'upsert' ? (record['linkedUserId'] as string | null) : null;
      // An unchanged link stays valid after the friendship ends, so the guest can still be renamed.
      if (after !== null && after !== before && !links.friends.has(after)) {
        results.push(rejected(m.mutationId, 'You can only link a guest to a friend'));
        continue;
      }
      links.linked.set(id, after);
      if (after !== before) touched.guests.add(id);
    }
    if (table.name === 'plays') {
      touched.plays.add(id);
      if (typeof record['nightId'] === 'string') nights.touched.add(record['nightId']);
    }
    if (table.name === 'play_photos') touched.photos.add(id);

    if (m.op === 'delete') {
      // A delete of a missing row only records the mutation, so no sequence number is spent.
      if (existing) {
        statements.push(
          db.prepare('UPDATE sync_seq SET seq = seq + 1'),
          db
            .prepare(
              `UPDATE ${table.name} SET deleted = 1, updated_seq = (SELECT seq FROM sync_seq), updated_at = ? WHERE id = ? AND user_id = ?`,
            )
            .bind(now, id, userId),
        );
      }
    } else {
      statements.push(db.prepare('UPDATE sync_seq SET seq = seq + 1'), upsertStatement(db, table, userId, record, now));
      tableOwners.set(id, existing ?? { user_id: userId });
    }
    statements.push(log);
    seen.add(m.mutationId);
    results.push({ mutationId: m.mutationId, status: 'ok' });
  }

  // Only once everything is written: a play and its guest's link can come in one push, in any order.
  if (touched.plays.size > 0) statements.push(...shareStatements(db, playsById(userId, [...touched.plays])));
  if (touched.photos.size > 0) statements.push(...shareStatements(db, playsOfPhotos(userId, [...touched.photos])));
  if (touched.guests.size > 0) statements.push(...shareStatements(db, playsWithGuests(userId, [...touched.guests])));
  if (nights.touched.size > 0) {
    const ids = [...nights.touched];
    statements.unshift(nights.before(ids));
    statements.push(nights.after(ids));
  }
  if (statements.length > 0) await db.batch(statements);
  return results;
}

export type SyncRecord = {
  id: string;
  userId: string;
  updatedSeq: number;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
} & Record<string, unknown>;

export const PULL_PAGE_SIZE = 500;

/**
 * Returns the records a user can see that changed after `since`, oldest change first, at most
 * `pageSize` in total across all tables. Every table and the current sequence are read in one
 * batch, so the number of D1 calls does not grow with the number of registered tables.
 */
export async function pull(
  db: D1Database,
  userId: string,
  since: number,
  pageSize: number = PULL_PAGE_SIZE,
): Promise<{ changes: Record<string, SyncRecord[]>; cursor: number; hasMore: boolean }> {
  const tables = Object.values(SYNCED_TABLES);
  const statements = tables.map((table) => {
    const fields = [...Object.entries(table.fields), ...Object.entries(table.serverFields ?? {})];
    const columns = ['id', 'user_id', 'updated_seq', 'deleted', 'created_at', 'updated_at', ...fields.map(([, column]) => column)];
    return db
      .prepare(
        `SELECT ${columns.join(', ')} FROM ${table.name} WHERE (${table.visibility.sql}) AND updated_seq > ? ORDER BY updated_seq LIMIT ?`,
      )
      .bind(...table.visibility.params(userId), since, pageSize + 1);
  });
  statements.push(db.prepare('SELECT seq FROM sync_seq WHERE id = 1'), sharedPlaysStatement(db, userId, since, pageSize + 1));
  const results = await db.batch<Record<string, unknown>>(statements);

  const all: { table: string; record: SyncRecord }[] = [];
  tables.forEach((table, i) => {
    for (const row of results[i].results) {
      const record: SyncRecord = {
        id: row['id'] as string,
        userId: row['user_id'] as string,
        updatedSeq: row['updated_seq'] as number,
        deleted: row['deleted'] === 1,
        createdAt: row['created_at'] as string,
        updatedAt: row['updated_at'] as string,
      };
      const json = new Set(table.json ?? []);
      for (const [field, column] of [...Object.entries(table.fields), ...Object.entries(table.serverFields ?? {})]) {
        const value = row[column];
        record[field] = json.has(field) && typeof value === 'string' ? JSON.parse(value) : value;
      }
      all.push({ table: table.name, record });
    }
  });
  for (const row of results[tables.length + 1]!.results) all.push({ table: 'shared_plays', record: toSharedPlay(row) });
  all.sort((a, b) => a.record.updatedSeq - b.record.updatedSeq);

  const kept = all.slice(0, pageSize);
  const changes: Record<string, SyncRecord[]> = Object.fromEntries([...tables.map((t) => t.name), 'shared_plays'].map((name) => [name, []]));
  for (const { table, record } of kept) changes[table].push(record);

  const currentSeq = (results[tables.length].results[0]?.['seq'] as number | undefined) ?? 0;
  const cursor = kept.length > 0 ? kept[kept.length - 1].record.updatedSeq : currentSeq;
  return { changes, cursor, hasMore: all.length > kept.length };
}
