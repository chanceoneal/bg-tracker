import { Hono } from 'hono';
import { assertJwtSecret, type AppEnv } from './env.js';
import { onError } from './errors.js';
import { authenticate } from './middleware/authenticate.js';

const app = new Hono<AppEnv>().basePath('/api');

app.use('*', async (c, next) => {
  assertJwtSecret(c.env);
  await next();
});

app.get('/health', (c) => c.json({ status: 'ok' }));

// Placeholder until the auth routes land.
app.get('/auth/me', authenticate, (c) => c.json({ user: c.get('user') }));

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError(onError);

export default app;
