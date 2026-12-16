import type { SupabaseClient } from '@supabase/supabase-js';
import type { User, RegisterInput, LoginInput } from '../types/index.js';
import { AuthError } from '../types/index.js';

export class AuthService {
  constructor(private supabase: SupabaseClient) {}

  async register(input: RegisterInput): Promise<User> {
    // Create user in Supabase Auth
    const { data: authData, error: authError } = await this.supabase.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: true,
      user_metadata: { username: input.username },
    });

    if (authError) {
      if (authError.message.includes('already been registered')) {
        throw new AuthError('Email already registered', 409);
      }
      throw new AuthError(authError.message, 400);
    }

    // Create user in our users table
    const { data: userData, error: userError } = await this.supabase
      .from('users')
      .insert({
        supabase_auth_id: authData.user.id,
        username: input.username,
        email: input.email,
      })
      .select()
      .single();

    if (userError) {
      // Rollback: delete the auth user if our insert fails
      await this.supabase.auth.admin.deleteUser(authData.user.id);
      throw new AuthError(userError.message, 500);
    }

    return this.mapUser(userData);
  }

  async login(input: LoginInput): Promise<User> {
    const { data, error } = await this.supabase.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });

    if (error) {
      throw new AuthError('Invalid email or password', 401);
    }

    // Get user from our users table
    const { data: userData, error: userError } = await this.supabase
      .from('users')
      .select()
      .eq('supabase_auth_id', data.user.id)
      .single();

    if (userError || !userData) {
      throw new AuthError('User not found', 404);
    }

    return this.mapUser(userData);
  }

  async getMe(userId: string): Promise<User> {
    const { data, error } = await this.supabase
      .from('users')
      .select()
      .eq('id', userId)
      .single();

    if (error || !data) {
      throw new AuthError('User not found', 404);
    }

    return this.mapUser(data);
  }

  private mapUser(row: Record<string, unknown>): User {
    return {
      id: row.id as string,
      supabaseAuthId: row.supabase_auth_id as string,
      username: row.username as string,
      email: row.email as string,
      avatarUrl: (row.avatar_url as string) || null,
      createdAt: row.created_at as string,
    };
  }
}
