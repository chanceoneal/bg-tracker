import { sValidator } from '@hono/standard-validator';
import { Hono, type MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env.js';
import { authenticate } from '../middleware/authenticate.js';
import { assertCanSendEmail } from './reset-email.js';
import { requestReset, resetPassword } from './resets.js';
import { forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema } from './schemas.js';
import { AuthService } from './service.js';
import { signToken } from './tokens.js';
import { rejectInvalid } from '../validation.js';

const rateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { success } = await c.env.AUTH_LIMITER.limit({ key: c.req.header('cf-connecting-ip') ?? 'unknown' });
  if (!success) return c.json({ error: 'Too many attempts, try again in a minute' }, 429);
  await next();
};

export const authRoutes = new Hono<AppEnv>()
  .post('/register', rateLimit, sValidator('json', registerSchema, rejectInvalid), async (c) => {
    const user = await new AuthService(c.env.DB).register(c.req.valid('json'));
    return c.json({ token: await signToken(user, c.env), user }, 201);
  })
  .post('/login', rateLimit, sValidator('json', loginSchema, rejectInvalid), async (c) => {
    const { user, tokenVersion } = await new AuthService(c.env.DB).login(c.req.valid('json'));
    return c.json({ token: await signToken(user, c.env, tokenVersion), user });
  })
  .post('/forgot-password', rateLimit, sValidator('json', forgotPasswordSchema, rejectInvalid), (c) => {
    assertCanSendEmail(c.env);
    // Answers before looking the address up, so neither the answer nor its timing reveals which emails exist.
    c.executionCtx.waitUntil(
      requestReset(c.env, c.req.valid('json').email).catch((err) => console.error('Sending a password reset failed:', err)),
    );
    return c.json({ ok: true }, 202);
  })
  .post('/reset-password', rateLimit, sValidator('json', resetPasswordSchema, rejectInvalid), async (c) => {
    const { token, password } = c.req.valid('json');
    await resetPassword(c.env.DB, token, password);
    return c.json({ ok: true });
  })
  .get('/me', authenticate, async (c) => {
    const user = await new AuthService(c.env.DB).getMe(c.get('user').userId);
    return c.json({ user });
  });
