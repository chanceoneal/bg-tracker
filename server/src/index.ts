import { Hono } from 'hono';
import type { AppEnv } from './env.js';
import { onError } from './errors.js';

const app = new Hono<AppEnv>().basePath('/api');

app.get('/health', (c) => c.json({ status: 'ok' }));

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError(onError);

export default app;
