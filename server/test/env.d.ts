import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { Env as AppBindings } from '../src/env.js';

declare global {
  namespace Cloudflare {
    interface Env extends AppBindings {
      TEST_MIGRATIONS: D1Migration[];
    }
    interface GlobalProps {
      mainModule: typeof import('../src/index.js');
    }
  }
}
