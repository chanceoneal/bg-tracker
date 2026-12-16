import type { FastifyInstance } from 'fastify';
import { AuthService } from '../services/auth.service.js';
import { AuthError } from '../types/index.js';
import type { RegisterInput, LoginInput } from '../types/index.js';

const registerSchema = {
  body: {
    type: 'object',
    required: ['email', 'password', 'username'],
    additionalProperties: false,
    properties: {
      email: { type: 'string', format: 'email' },
      password: { type: 'string', minLength: 6 },
      username: { type: 'string', minLength: 2, maxLength: 30 },
    },
  },
} as const;

const loginSchema = {
  body: {
    type: 'object',
    required: ['email', 'password'],
    additionalProperties: false,
    properties: {
      email: { type: 'string', format: 'email' },
      password: { type: 'string' },
    },
  },
} as const;

export default async function authRoutes(fastify: FastifyInstance) {
  const authService = new AuthService(fastify.supabase);

  fastify.post<{ Body: RegisterInput }>(
    '/register',
    { schema: registerSchema },
    async (request, reply) => {
      try {
        const user = await authService.register(request.body);
        const token = await reply.jwtSign({
          userId: user.id,
          email: user.email,
          username: user.username,
        });
        return reply.status(201).send({ token, user });
      } catch (err) {
        if (err instanceof AuthError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  fastify.post<{ Body: LoginInput }>(
    '/login',
    { schema: loginSchema },
    async (request, reply) => {
      try {
        const user = await authService.login(request.body);
        const token = await reply.jwtSign({
          userId: user.id,
          email: user.email,
          username: user.username,
        });
        return reply.send({ token, user });
      } catch (err) {
        if (err instanceof AuthError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  fastify.get('/me', { preHandler: [fastify.authenticate] }, async (request) => {
    const user = await authService.getMe(request.user.userId);
    return { user };
  });
}
