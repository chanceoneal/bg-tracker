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

/** Applies mutations in order. A mutation already applied is acknowledged without writing again. */
export async function push(db: D1Database, userId: string, mutations: Mutation[]): Promise<MutationResult[]> {
  const results: MutationResult[] = [];
  for (const mutation of mutations) results.push(await applyMutation(db, userId, mutation));
  return results;
}

async function applyMutation(db: D1Database, userId: string, m: Mutation): Promise<MutationResult> {
  const seen = await db
    .prepare('SELECT 1 AS found FROM sync_mutations WHERE user_id = ? AND mutation_id = ?')
    .bind(userId, m.mutationId)
    .first();
  if (seen) return { mutationId: m.mutationId, status: 'ok' };

  const table = Object.hasOwn(SYNCED_TABLES, m.table) ? SYNCED_TABLES[m.table] : undefined;
  if (!table) return rejected(m.mutationId, 'Unknown table');

  let record: Record<string, unknown> = { id: m.record.id };
  if (m.op === 'upsert') {
    const parsed = v.safeParse(table.schema, m.record);
    if (!parsed.success) return rejected(m.mutationId, parsed.issues[0]?.message ?? 'Invalid record');
    record = parsed.output as Record<string, unknown>;
  }
  const id = String(record['id']);

  const existing = await db
    .prepare(`SELECT user_id FROM ${table.name} WHERE id = ?`)
    .bind(id)
    .first<{ user_id: string }>();
  if (!table.canWrite(userId, existing)) return rejected(m.mutationId, 'Not yours');

  const now = new Date().toISOString();
  const bump = db.prepare('UPDATE sync_seq SET seq = seq + 1');
  const log = db
    .prepare('INSERT INTO sync_mutations (user_id, mutation_id, applied_at) VALUES (?, ?, ?)')
    .bind(userId, m.mutationId, now);

  let write: D1PreparedStatement;
  if (m.op === 'delete') {
    write = db
      .prepare(
        `UPDATE ${table.name} SET deleted = 1, updated_seq = (SELECT seq FROM sync_seq), updated_at = ? WHERE id = ? AND user_id = ?`,
      )
      .bind(now, id, userId);
  } else {
    const entries = Object.entries(table.fields);
    const columns = entries.map(([, column]) => column);
    const values = entries.map(([field]) => record[field] ?? null);
    write = db
      .prepare(
        `INSERT INTO ${table.name} (id, user_id, ${columns.join(', ')}, updated_seq, deleted, created_at, updated_at) ` +
          `VALUES (?, ?, ${columns.map(() => '?').join(', ')}, (SELECT seq FROM sync_seq), 0, ?, ?) ` +
          `ON CONFLICT(id) DO UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`).join(', ')}, ` +
          `updated_seq = excluded.updated_seq, deleted = 0, updated_at = excluded.updated_at`,
      )
      .bind(id, userId, ...values, now, now);
  }

  await db.batch([bump, write, log]);
  return { mutationId: m.mutationId, status: 'ok' };
}
