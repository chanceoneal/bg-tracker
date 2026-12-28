import * as v from 'valibot';

const newPassword = v.pipe(v.string(), v.minLength(6, 'Password must be at least 6 characters'));

export const registerSchema = v.strictObject({
  email: v.pipe(v.string(), v.email('Enter a valid email address')),
  password: newPassword,
  username: v.pipe(
    v.string(),
    v.minLength(2, 'Username must be 2 to 30 characters'),
    v.maxLength(30, 'Username must be 2 to 30 characters'),
  ),
});

export const loginSchema = v.strictObject({
  email: v.pipe(v.string(), v.email('Enter a valid email address')),
  password: v.string(),
});

export const forgotPasswordSchema = v.strictObject({
  email: v.pipe(v.string(), v.email('Enter a valid email address')),
});

export const resetPasswordSchema = v.strictObject({
  token: v.pipe(v.string(), v.maxLength(100)),
  password: newPassword,
});

export type RegisterInput = v.InferOutput<typeof registerSchema>;
export type LoginInput = v.InferOutput<typeof loginSchema>;
