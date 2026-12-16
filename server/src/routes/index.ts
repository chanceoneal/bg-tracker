import type { FastifyInstance } from 'fastify';
import authRoutes from './auth.js';

export default async function routes(fastify: FastifyInstance) {
  fastify.register(authRoutes, { prefix: '/api/auth' });

  fastify.get('/api/health', async () => {
    return { status: 'ok', timestamp: new Date().toISOString() };
  });
}
