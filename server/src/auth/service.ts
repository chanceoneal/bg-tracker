import { ApiError } from '../errors.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password.js';
import type { LoginInput, RegisterInput } from './schemas.js';

export type User = { id: string; username: string; email: string; avatarUrl: string | null; createdAt: string };

type UserRow = {
  id: string;
  username: string;
  email: string;
  password_hash: string;
  avatar_url: string | null;
  created_at: string;
  token_version: number;
};

const EMAIL_TAKEN = 'Email already registered';
const USERNAME_TAKEN = 'Username already taken';
const BAD_CREDENTIALS = 'Invalid email or password';

function toUser(row: UserRow): User {
  return { id: row.id, username: row.username, email: row.email, avatarUrl: row.avatar_url, createdAt: row.created_at };
}

export class AuthService {
  constructor(private db: D1Database) {}

  async register(input: RegisterInput): Promise<User> {
    const email = input.email.toLowerCase();
    if (await this.db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) {
      throw new ApiError(EMAIL_TAKEN, 409);
    }
    if (await this.db.prepare('SELECT 1 FROM users WHERE username = ?').bind(input.username).first()) {
      throw new ApiError(USERNAME_TAKEN, 409);
    }

    const now = new Date().toISOString();
    const row: UserRow = {
      id: crypto.randomUUID(),
      username: input.username,
      email,
      password_hash: await hashPassword(input.password),
      avatar_url: null,
      created_at: now,
      token_version: 0,
    };
    try {
      await this.db
        .prepare(
          'INSERT INTO users (id, username, email, password_hash, avatar_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(row.id, row.username, row.email, row.password_hash, row.avatar_url, now, now)
        .run();
    } catch (err) {
      // Another request registered the same email or username between the checks and the insert.
      const message = String(err);
      if (message.includes('users.email')) throw new ApiError(EMAIL_TAKEN, 409);
      if (message.includes('users.username')) throw new ApiError(USERNAME_TAKEN, 409);
      throw err;
    }
    return toUser(row);
  }

  async login(input: LoginInput): Promise<{ user: User; tokenVersion: number }> {
    const row = await this.db
      .prepare('SELECT * FROM users WHERE email = ?')
      .bind(input.email.toLowerCase())
      .first<UserRow>();
    if (!row) {
      // Spend the same time as a real check, so response time doesn't reveal which emails exist.
      await verifyPassword(input.password, DUMMY_HASH);
      throw new ApiError(BAD_CREDENTIALS, 401);
    }
    if (!(await verifyPassword(input.password, row.password_hash))) {
      throw new ApiError(BAD_CREDENTIALS, 401);
    }
    return { user: toUser(row), tokenVersion: row.token_version };
  }

  async getMe(userId: string): Promise<User> {
    const row = await this.db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<UserRow>();
    if (!row) throw new ApiError('User not found', 404);
    return toUser(row);
  }
}
