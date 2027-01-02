import { createClient, type Session, type SupabaseClient, type User as SupabaseUser } from '@supabase/supabase-js';
import type { Farm } from '../types';

export interface SupabaseAuthErrorInfo {
  message: string;
  isEmailRateLimit: boolean;
  isEmailNotConfirmed: boolean;
}

export interface SupabaseSignupParams {
  fullName: string;
  email: string;
  password: string;
  houseName?: string;
  houseLocation?: string;
  flockType?: Farm['flockType'];
  flockSize?: number;
  flockAgeDays?: number;
}

let cachedClient: SupabaseClient | null | undefined;

function readClientEnv(): { url: string; publishableKey: string } {
  const metaEnv =
    typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env
      ? (import.meta as { env: Record<string, string | undefined> }).env
      : {};
  const url = String(metaEnv.VITE_SUPABASE_URL ?? '').trim();
  const publishableKey = String(metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();
  return { url, publishableKey };
}

/**
 * Accepts only valid modern publishable keys and explicitly blocks secret/admin keys
 * or placeholder strings from ever being used in the browser client.
 */
export function isPublishableKeySafe(key: string): boolean {
  const trimmed = String(key || '').trim();
  if (!trimmed || trimmed.length < 16) return false;
  if (/YOUR_|PLACEHOLDER|EXAMPLE/i.test(trimmed)) return false;
  // Never permit server secret keys in the browser bundle
  if (/^sb_secret_/i.test(trimmed) || /service_role/i.test(trimmed)) return false;
  return true;
}

export function isValidSupabaseUrl(url: string): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed || /YOUR_PROJECT_REF/i.test(trimmed)) return false;
  return /^https:\/\/[a-z0-9.-]+/i.test(trimmed) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(trimmed);
}

export function isSupabaseConfigured(): boolean {
  const { url, publishableKey } = readClientEnv();
  return isValidSupabaseUrl(url) && isPublishableKeySafe(publishableKey);
}

/**
 * Lazily returns a singleton Supabase browser client configured exclusively with
 * `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_...`).
 * Returns `null` when Supabase env vars are not configured yet (clean local fallback).
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient !== undefined) return cachedClient;
  const { url, publishableKey } = readClientEnv();
  if (!isValidSupabaseUrl(url) || !isPublishableKeySafe(publishableKey)) {
    if (/^sb_secret_/i.test(publishableKey)) {
      console.error(
        '[AgriWatch Security] Refusing to initialize browser Supabase client with a secret key (sb_secret_...). Use VITE_SUPABASE_PUBLISHABLE_KEY instead.'
      );
    }
    cachedClient = null;
    return null;
  }
  cachedClient = createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return cachedClient;
}

/**
 * Maps Supabase Auth errors into clear, actionable messages — explicitly handling
 * Supabase's free-tier 2-emails/hour confirmation cap (HTTP 429 / over_email_send_rate_limit).
 */
export function classifySupabaseAuthError(error: unknown): SupabaseAuthErrorInfo {
  const obj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const status = typeof obj.status === 'number' ? obj.status : undefined;
  const code = String(obj.code ?? '').toLowerCase();
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof obj.message === 'string'
      ? obj.message
      : 'Authentication failed.';
  const lower = rawMessage.toLowerCase();

  if (
    status === 429 ||
    code === 'over_email_send_rate_limit' ||
    lower.includes('email rate limit') ||
    lower.includes('over_email_send_rate_limit') ||
    lower.includes('rate limit exceeded') ||
    lower.includes('too many requests')
  ) {
    return {
      message:
        'Email confirmation rate limit reached (HTTP 429 — Supabase limits confirmation emails to 2 per hour on the free tier). Click "Try Demo Farm" to explore immediately, or try creating your account again in about an hour.',
      isEmailRateLimit: true,
      isEmailNotConfirmed: false,
    };
  }

  if (code === 'email_not_confirmed' || lower.includes('email not confirmed')) {
    return {
      message:
        'Please confirm your email address via the link sent to your inbox before signing in (or click "Try Demo Farm" to explore immediately).',
      isEmailRateLimit: false,
      isEmailNotConfirmed: true,
    };
  }

  if (code === 'invalid_credentials' || lower.includes('invalid login credentials')) {
    return {
      message: 'Invalid email or password. Double-check your credentials and try again.',
      isEmailRateLimit: false,
      isEmailNotConfirmed: false,
    };
  }

  if (
    code === 'user_already_exists' ||
    lower.includes('user already registered') ||
    lower.includes('already been registered')
  ) {
    return {
      message: 'An account with this email already exists. Switch to Sign In instead.',
      isEmailRateLimit: false,
      isEmailNotConfirmed: false,
    };
  }

  if (code === 'weak_password' || lower.includes('password should be at least')) {
    return {
      message: 'Password must be at least 6 characters long.',
      isEmailRateLimit: false,
      isEmailNotConfirmed: false,
    };
  }

  return {
    message: rawMessage || 'Authentication failed. Please try again.',
    isEmailRateLimit: false,
    isEmailNotConfirmed: false,
  };
}

/**
 * Builds user_metadata fields consumed by `public.handle_new_user()` in Phase 2 SQL.
 * Never includes privileged role fields.
 */
export function buildSignupMetadata(params: SupabaseSignupParams): Record<string, string | number> {
  const meta: Record<string, string | number> = {
    full_name: String(params.fullName || 'Farm Manager').trim().slice(0, 120),
  };
  const houseName = String(params.houseName ?? '').trim();
  if (houseName) {
    meta.house_name = houseName.slice(0, 140);
    meta.house_location = String(params.houseLocation ?? '').trim().slice(0, 200);
    meta.flock_type =
      params.flockType === 'Layer' || params.flockType === 'Pullet' ? params.flockType : 'Broiler';
    meta.flock_size = Math.min(1_000_000, Math.max(1, Math.round(Number(params.flockSize) || 1000)));
    meta.flock_age_days = Math.min(1000, Math.max(0, Math.round(Number(params.flockAgeDays) || 14)));
  }
  return meta;
}

export async function signUpWithSupabase(params: SupabaseSignupParams): Promise<{
  user: SupabaseUser | null;
  session: Session | null;
  needsEmailConfirmation: boolean;
}> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const { data, error } = await client.auth.signUp({
    email: params.email.trim().toLowerCase(),
    password: params.password,
    options: {
      data: buildSignupMetadata(params),
    },
  });
  if (error) {
    throw error;
  }
  return {
    user: data.user,
    session: data.session,
    needsEmailConfirmation: Boolean(data.user && !data.session),
  };
}

export async function signInWithSupabase(
  email: string,
  password: string
): Promise<{ user: SupabaseUser | null; session: Session | null }> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) {
    throw error;
  }
  return {
    user: data.user,
    session: data.session,
  };
}

export async function signOutFromSupabase(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) {
    console.warn('[AgriWatch Auth] Sign-out warning:', error.message);
  }
}

/**
 * Returns the active Supabase access JWT for attaching `Authorization: Bearer <token>`
 * to backend API requests. Returns null in Local Demo Mode or when unconfigured.
 */
export async function getSupabaseAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.access_token) return null;
    return data.session.access_token;
  } catch {
    return null;
  }
}

function readDemoEnv(): { email: string; password: string } {
  const metaEnv =
    typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env
      ? (import.meta as { env: Record<string, string | undefined> }).env
      : {};
  const email = String(metaEnv.VITE_SUPABASE_DEMO_EMAIL ?? '').trim();
  const password = String(metaEnv.VITE_SUPABASE_DEMO_PASSWORD ?? '').trim();
  return { email, password };
}

export function hasSharedDemoCredentials(): boolean {
  const { email, password } = readDemoEnv();
  return Boolean(email && password && !/YOUR_|PLACEHOLDER/i.test(email) && !/YOUR_|PLACEHOLDER/i.test(password));
}

export async function signInWithSharedDemoAccount(): Promise<{
  user: SupabaseUser | null;
  session: Session | null;
} | null> {
  if (!hasSharedDemoCredentials()) return null;
  const { email, password } = readDemoEnv();
  try {
    return await signInWithSupabase(email, password);
  } catch (err) {
    console.warn('[AgriWatch Auth] Shared demo account login skipped, using local demo mode:', err);
    return null;
  }
}

export const PASSWORD_RESET_NEUTRAL_MESSAGE =
  'If an account exists for that email, a password reset link is on its way. Check your inbox and spam folder.';

export interface PasswordResetErrorInfo {
  message: string;
  isRateLimit: boolean;
}

/**
 * Checks whether the current URL hash or query string indicates a Supabase password recovery link.
 */
export function isRecoveryUrl(hash: string, search = ''): boolean {
  const normalizedHash = String(hash || '').replace(/^#/, '');
  const normalizedSearch = String(search || '').replace(/^\?/, '');

  if (normalizedHash) {
    const hashParams = new URLSearchParams(normalizedHash);
    if (hashParams.get('type') === 'recovery') return true;
  }
  if (normalizedSearch) {
    const searchParams = new URLSearchParams(normalizedSearch);
    if (searchParams.get('type') === 'recovery') return true;
  }
  return false;
}

/**
 * Validates the New Password / Confirm New Password pair for the Set New Password screen.
 * Returns a human-readable error message, or null when valid.
 */
export function validateNewPasswordPair(password: string, confirmPassword: string): string | null {
  if (!password) {
    return 'Please enter a new password.';
  }
  if (password.length < 6) {
    return 'New password must be at least 6 characters long.';
  }
  if (!confirmPassword) {
    return 'Please confirm your new password.';
  }
  if (password !== confirmPassword) {
    return 'Passwords do not match. Please re-enter both fields.';
  }
  return null;
}

/**
 * Classifies Supabase password reset / update errors without leaking whether an email exists.
 */
export function classifyPasswordResetError(error: unknown): PasswordResetErrorInfo {
  const obj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const status = typeof obj.status === 'number' ? obj.status : undefined;
  const code = String(obj.code ?? '').toLowerCase();
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof obj.message === 'string'
      ? obj.message
      : '';
  const lower = rawMessage.toLowerCase();

  if (
    status === 429 ||
    code === 'over_email_send_rate_limit' ||
    lower.includes('email rate limit') ||
    lower.includes('over_email_send_rate_limit') ||
    lower.includes('rate limit exceeded') ||
    lower.includes('too many requests') ||
    lower.includes('for security purposes')
  ) {
    return {
      message: 'Too many reset emails requested recently. Please wait a few minutes and try again.',
      isRateLimit: true,
    };
  }

  if (code === 'same_password' || lower.includes('different from the old password')) {
    return {
      message: 'Please choose a new password that is different from your previous password.',
      isRateLimit: false,
    };
  }

  if (code === 'weak_password' || lower.includes('password should be at least')) {
    return {
      message: 'New password must be at least 6 characters long.',
      isRateLimit: false,
    };
  }

  return {
    message: rawMessage || 'Unable to complete your password request right now. Please try again.',
    isRateLimit: false,
  };
}

/**
 * Sends a Supabase password recovery email redirecting back to the current origin.
 */
export async function requestPasswordResetEmail(email: string, redirectTo?: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const targetRedirect =
    redirectTo ?? (typeof window !== 'undefined' ? window.location.origin : undefined);
  const { error } = await client.auth.resetPasswordForEmail(
    email.trim().toLowerCase(),
    targetRedirect ? { redirectTo: targetRedirect } : undefined
  );
  if (error) {
    throw error;
  }
}

/**
 * Updates the password for the currently authenticated recovery session.
 */
export async function updatePasswordWithSupabase(
  newPassword: string
): Promise<{ user: SupabaseUser | null }> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const { data, error } = await client.auth.updateUser({ password: newPassword });
  if (error) {
    throw error;
  }
  return { user: data.user };
}
