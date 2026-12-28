import type { Env } from '../env.js';
import { ApiError } from '../errors.js';
import { hashPassword } from './password.js';
import { sendResetEmail } from './reset-email.js';

const LIFETIME_MS = 60 * 60 * 1000;
/** Working links one account can have at once, so nobody can flood someone else's inbox. */
const MAX_LINKS = 3;
const BAD_LINK = 'This link has expired or was already used. Ask for a new one.';

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** Emails a reset link if the address has an account. Never tells the caller whether it does. */
export async function requestReset(env: Env, email: string): Promise<void> {
  const user = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?')
    .bind(email.toLowerCase())
    .first<{ id: string; email: string }>();
  if (!user) return;

  const token = newToken();
  const tokenHash = await hashToken(token);
  const now = Date.now();
  const added = await env.DB.prepare(
    `INSERT INTO password_resets (token_hash, user_id, expires_at)
     SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM password_resets WHERE user_id = ? AND expires_at > ?) < ?`,
  )
    .bind(tokenHash, user.id, new Date(now + LIFETIME_MS).toISOString(), user.id, new Date(now).toISOString(), MAX_LINKS)
    .run();
  if (added.meta.changes === 0) return;

  try {
    await sendResetEmail(env, user.email, token);
  } catch (err) {
    // A link nobody received shouldn't count towards the limit.
    await env.DB.prepare('DELETE FROM password_resets WHERE token_hash = ?').bind(tokenHash).run();
    throw err;
  }
}

/** Sets a new password, uses up the account's links and ends its logins everywhere. */
export async function resetPassword(db: D1Database, token: string, password: string): Promise<void> {
  const tokenHash = await hashToken(token);
  const reset = await db
    .prepare('SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ?')
    .bind(tokenHash, new Date().toISOString())
    .first<{ user_id: string }>();
  if (!reset) throw new ApiError(BAD_LINK, 400);

  const passwordHash = await hashPassword(password);
  const [updated] = await db.batch([
    // Checks the link again: another request may have used it since.
    db
      .prepare(
        `UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ?
         WHERE id = (SELECT user_id FROM password_resets WHERE token_hash = ?)`,
      )
      .bind(passwordHash, new Date().toISOString(), tokenHash),
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(reset.user_id),
  ]);
  if (updated!.meta.changes === 0) throw new ApiError(BAD_LINK, 400);
}
