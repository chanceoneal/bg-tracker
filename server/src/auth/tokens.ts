import { sign, verify } from 'hono/jwt';
import { assertJwtSecret, type Env, type TokenPayload } from '../env.js';

const UNIT_SECONDS = { s: 1, m: 60, h: 3600, d: 86400 } as const;

/** Parses durations such as `7d`, `90m`, `2h` or `30s` into seconds. */
export function parseDuration(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value);
  if (!match) throw new Error(`Invalid duration: ${value}`);
  return Number(match[1]) * UNIT_SECONDS[match[2] as keyof typeof UNIT_SECONDS];
}

/** `version` is the account's `token_version`; a token with an older one is refused. */
export async function signToken(
  user: { id: string; email: string; username: string },
  env: Env,
  version = 0,
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + parseDuration(env.JWT_EXPIRES_IN || '7d');
  const payload: TokenPayload = { userId: user.id, email: user.email, username: user.username, exp, version };
  return sign(payload, assertJwtSecret(env), 'HS256');
}

/** Returns the token's payload, or null if it is invalid, expired, or not one of ours. */
export async function verifyToken(token: string, env: Env): Promise<TokenPayload | null> {
  try {
    const payload = await verify(token, assertJwtSecret(env), 'HS256');
    const { userId, email, username, exp } = payload;
    if (typeof userId !== 'string' || typeof email !== 'string' || typeof username !== 'string' || typeof exp !== 'number') {
      return null;
    }
    // Tokens made before versions existed have none.
    const version = typeof payload['version'] === 'number' ? payload['version'] : 0;
    return { userId, email, username, exp, version };
  } catch {
    return null;
  }
}
