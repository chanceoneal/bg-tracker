import 'dotenv/config';

const DEV_JWT_SECRET = 'dev-secret-change-in-production';

// These values are in the repo, so anyone who can read it could forge tokens.
const PUBLIC_JWT_SECRETS = [DEV_JWT_SECRET, 'your-jwt-secret-change-in-production'];

function loadJwtSecret(): string {
  const secret = process.env.JWT_SECRET || DEV_JWT_SECRET;
  if (process.env.NODE_ENV === 'production' && PUBLIC_JWT_SECRETS.includes(secret)) {
    throw new Error('JWT_SECRET must be set to a private value in production.');
  }
  return secret;
}

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  host: process.env.HOST || '0.0.0.0',
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  jwtSecret: loadJwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:4200',
};
