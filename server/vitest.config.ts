import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        // Workers AI only exists remotely, and tests must never reach it: they fake `env.AI`.
        remoteBindings: false,
        main: './src/index.ts',
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            ENVIRONMENT: 'test',
            JWT_SECRET: 'test-secret-0123456789abcdef',
            RESEND_API_KEY: 'test-resend-key',
            BGG_TOKEN: 'test-bgg-token',
            BGG_RETRY_DELAY_MS: '0',
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: { setupFiles: ['./test/apply-migrations.ts'] },
  };
});
