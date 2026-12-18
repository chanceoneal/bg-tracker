import * as v from 'valibot';
import { SYNCED_TABLES } from './tables.js';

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

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const results: MutationResult[] = [];

  for (const m of mutations) {
    if (seen.has(m.mutationId)) {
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

    const log = db
      .prepare('INSERT INTO sync_mutations (user_id, mutation_id, applied_at) VALUES (?, ?, ?)')
      .bind(userId, m.mutationId, now);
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
      const entries = Object.entries(table.fields);
      const columns = entries.map(([, column]) => column);
      const values = entries.map(([field]) => record[field] ?? null);
      statements.push(
        db.prepare('UPDATE sync_seq SET seq = seq + 1'),
        db
          .prepare(
            `INSERT INTO ${table.name} (id, user_id, ${columns.join(', ')}, updated_seq, deleted, created_at, updated_at) ` +
              `VALUES (?, ?, ${placeholders(columns.length)}, (SELECT seq FROM sync_seq), 0, ?, ?) ` +
              `ON CONFLICT(id) DO UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`).join(', ')}, ` +
              `updated_seq = excluded.updated_seq, deleted = 0, updated_at = excluded.updated_at`,
          )
          .bind(id, userId, ...values, now, now),
      );
      tableOwners.set(id, existing ?? { user_id: userId });
    }
    statements.push(log);
    seen.add(m.mutationId);
    results.push({ mutationId: m.mutationId, status: 'ok' });
  }

  if (statements.length > 0) await db.batch(statements);
  return results;
}
