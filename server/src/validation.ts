import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context } from 'hono';

/** Hook for `sValidator`: answers 400 `{ error }` with the first issue's message. */
export function rejectInvalid(
  result: { success: true } | { success: false; error: readonly StandardSchemaV1.Issue[] },
  c: Context,
) {
  if (!result.success) {
    return c.json({ error: result.error[0]?.message ?? 'Invalid request' }, 400);
  }
}
