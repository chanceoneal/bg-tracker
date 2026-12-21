import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env.js';

/** Allows each logged-in user as many requests as `limiter` does, then answers 429 with `message`. */
export function limitPerUser(limiter: (env: AppEnv['Bindings']) => RateLimit, message: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { success } = await limiter(c.env).limit({ key: c.get('user').userId });
    if (!success) return c.json({ error: message }, 429);
    await next();
  };
}
