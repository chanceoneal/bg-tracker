import fp from 'fastify-plugin';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config.js';

declare module 'fastify' {
  interface FastifyInstance {
    supabase: SupabaseClient;
  }
}

export default fp(async (fastify) => {
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    fastify.log.warn(
      'Supabase credentials not fully configured. Auth will not work until SUPABASE_SERVICE_ROLE_KEY is set.',
    );
  }

  const supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  fastify.decorate('supabase', supabase);

  fastify.addHook('onClose', async () => {
    // Supabase client doesn't need explicit cleanup, but we keep the hook for future use
  });
});
