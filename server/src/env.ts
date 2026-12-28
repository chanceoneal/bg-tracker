import { ApiError } from './errors.js';

export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  AUTH_LIMITER: RateLimit;
  GAMES_LIMITER: RateLimit;
  COLLECTION_LIMITER: RateLimit;
  PHOTOS_LIMITER: RateLimit;
  FRIENDS_LIMITER: RateLimit;
  INVITES_LIMITER: RateLimit;
  READING_LIMITER: RateLimit;
  AI: Ai;
  PHOTOS: R2Bucket;
  JWT_SECRET?: string;
  JWT_EXPIRES_IN?: string;
  /** Where the app is served, for links in emails. */
  APP_URL: string;
  EMAIL_FROM: string;
  RESEND_API_KEY?: string;
  BGG_TOKEN?: string;
  BGG_RETRY_DELAY_MS?: string;
  ENVIRONMENT: 'development' | 'test' | 'production';
};

export type TokenPayload = {
  userId: string;
  email: string;
  username: string;
  exp: number;
  /** The account's `token_version` when it logged in. */
  version: number;
};

export type AppEnv = {
  Bindings: Env;
  Variables: { user: TokenPayload };
};

const DEV_JWT_SECRET = 'dev-secret-change-in-production';

// These values are in the repo, so anyone who can read it could forge tokens.
const PUBLIC_JWT_SECRETS = [DEV_JWT_SECRET, 'your-jwt-secret-change-in-production'];

/** Returns the JWT secret, refusing a missing or public one in production. */
export function assertJwtSecret(env: Env): string {
  const secret = env.JWT_SECRET;
  if (env.ENVIRONMENT === 'production') {
    if (!secret || PUBLIC_JWT_SECRETS.includes(secret)) {
      console.error('JWT_SECRET must be set to a private value in production.');
      throw new ApiError('Server misconfigured', 500);
    }
    return secret;
  }
  return secret || DEV_JWT_SECRET;
}
