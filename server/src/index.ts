import { Hono } from 'hono';
import { scheduled } from './cron.js';
import { assertJwtSecret, type AppEnv } from './env.js';
import { onError } from './errors.js';
import { authRoutes } from './auth/routes.js';
import { collectionRoutes } from './collection/routes.js';
import { friendsRoutes, inviteRoutes } from './friends/routes.js';
import { gamesRoutes } from './games/routes.js';
import { imageRoutes } from './images/routes.js';
import { nightsRoutes } from './nights/routes.js';
import { photoRoutes } from './photos/routes.js';
import { playsRoutes } from './plays/routes.js';
import { syncRoutes } from './sync/routes.js';

const api = new Hono<AppEnv>();
api.use('*', async (c, next) => {
  assertJwtSecret(c.env);
  await next();
});
api.get('/health', (c) => c.json({ status: 'ok' }));
api.route('/auth', authRoutes);
api.route('/collection', collectionRoutes);
api.route('/friends', friendsRoutes);
api.route('/games', gamesRoutes);
api.route('/invites', inviteRoutes);
api.route('/nights', nightsRoutes);
api.route('/photos', photoRoutes);
api.route('/plays', playsRoutes);
api.route('/sync', syncRoutes);
api.notFound((c) => c.json({ error: 'Not found' }, 404));
api.onError(onError);

const app = new Hono<AppEnv>();
// Images are public and don't need the JWT secret, so they load even when it is missing.
app.route('/img', imageRoutes);
app.route('/api', api);
app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError(onError);

export default { fetch: app.fetch, scheduled };
