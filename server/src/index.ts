import { Hono } from 'hono';
import { assertJwtSecret, type AppEnv } from './env.js';
import { onError } from './errors.js';
import { authRoutes } from './auth/routes.js';
import { gamesRoutes } from './games/routes.js';

const app = new Hono<AppEnv>().basePath('/api');

app.use('*', async (c, next) => {
  assertJwtSecret(c.env);
  await next();
});

app.get('/health', (c) => c.json({ status: 'ok' }));

app.route('/auth', authRoutes);
app.route('/games', gamesRoutes);

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError(onError);

export default app;
