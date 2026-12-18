export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  AUTH_LIMITER: RateLimit;
  JWT_SECRET?: string;
  JWT_EXPIRES_IN?: string;
  ENVIRONMENT: 'development' | 'test' | 'production';
};

export type TokenPayload = {
  userId: string;
  email: string;
  username: string;
  exp: number;
};

export type AppEnv = {
  Bindings: Env;
  Variables: { user: TokenPayload };
};
