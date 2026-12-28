import type { MiddlewareHandler } from 'hono';
import { verifyToken } from '../auth/tokens.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';

/** Requires `Authorization: Bearer <token>` and puts the token's payload in `c.get('user')`. */
export const authenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const payload = token ? await verifyToken(token, c.env) : null;
  if (!payload) throw new ApiError('Unauthorized', 401);
  // A password reset raises the account's version, which ends every login made before it.
  const account = await c.env.DB.prepare('SELECT token_version FROM users WHERE id = ?')
    .bind(payload.userId)
    .first<{ token_version: number }>();
  if (account && account.token_version !== payload.version) throw new ApiError('Unauthorized', 401);
  c.set('user', payload);
  await next();
};
