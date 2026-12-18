import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config } from './config.js';
import supabasePlugin from './plugins/supabase.js';
import authPlugin from './plugins/auth.js';
import routes from './routes/index.js';
import { AuthError } from './types/index.js';

export async function buildApp() {
  const fastify = Fastify({
    logger: {
      level: 'info',
      // pino-pretty is a dev dependency, so production logs stay as plain JSON.
      ...(process.env.NODE_ENV !== 'production' && {
        transport: {
          target: 'pino-pretty',
          options: {
            translateTime: 'HH:MM:ss Z',
            ignore: 'pid,hostname',
          },
        },
      }),
    },
  });

  // CORS
  await fastify.register(cors, {
    origin: config.corsOrigin,
    credentials: true,
  });

  // Plugins
  await fastify.register(supabasePlugin);
  await fastify.register(authPlugin);

  // Routes
  await fastify.register(routes);

  // 404 handler
  fastify.setNotFoundHandler((request, reply) => {
    reply.status(404).send({ error: 'Not found' });
  });

  // Error handler
  fastify.setErrorHandler((error: any, request, reply) => {
    if (error instanceof AuthError) {
      return reply.status(error.statusCode).send({ error: error.message });
    }

    fastify.log.error(error);

    // Fastify validation errors
    if (error.validation) {
      return reply.status(400).send({ error: error.message });
    }

    return reply.status(500).send({ error: 'Internal server error' });
  });

  return fastify;
}
