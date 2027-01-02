import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSignupMetadata,
  classifyPasswordResetError,
  classifySupabaseAuthError,
  isPublishableKeySafe,
  isRecoveryUrl,
  isValidSupabaseUrl,
  PASSWORD_RESET_NEUTRAL_MESSAGE,
  validateNewPasswordPair,
} from './supabase.ts';

test('isPublishableKeySafe allows sb_publishable_ keys and blocks secret keys or placeholders', () => {
  assert.equal(isPublishableKeySafe('sb_publishable_abcdefghijklmnop1234'), true);
  assert.equal(isPublishableKeySafe('sb_secret_abcdefghijklmnop1234'), false);
  assert.equal(isPublishableKeySafe('service_role_secret_1234567890'), false);
  assert.equal(isPublishableKeySafe('sb_publishable_YOUR_PUBLISHABLE_KEY'), false);
  assert.equal(isPublishableKeySafe(''), false);
  assert.equal(isPublishableKeySafe('short'), false);
});

test('isValidSupabaseUrl accepts valid https/localhost URLs and rejects placeholders', () => {
  assert.equal(isValidSupabaseUrl('https://xyzcompany.supabase.co'), true);
  assert.equal(isValidSupabaseUrl('http://localhost:54321'), true);
  assert.equal(isValidSupabaseUrl('https://YOUR_PROJECT_REF.supabase.co'), false);
  assert.equal(isValidSupabaseUrl('ftp://invalid.test'), false);
  assert.equal(isValidSupabaseUrl(''), false);
});

test('classifySupabaseAuthError explicitly handles 429 2-emails/hour cap and common auth failures', () => {
  const rateLimit429 = classifySupabaseAuthError({
    status: 429,
    code: 'over_email_send_rate_limit',
    message: 'email rate limit exceeded',
  });
  assert.equal(rateLimit429.isEmailRateLimit, true);
  assert.match(rateLimit429.message, /2 per hour/i);
  assert.match(rateLimit429.message, /Try Demo Farm/i);

  const notConfirmed = classifySupabaseAuthError({
    code: 'email_not_confirmed',
    message: 'Email not confirmed',
  });
  assert.equal(notConfirmed.isEmailNotConfirmed, true);
  assert.match(notConfirmed.message, /Try Demo Farm/i);

  const invalid = classifySupabaseAuthError({
    code: 'invalid_credentials',
    message: 'Invalid login credentials',
  });
  assert.equal(invalid.isEmailRateLimit, false);
  assert.match(invalid.message, /Invalid email or password/i);

  const dup = classifySupabaseAuthError({ message: 'User already registered' });
  assert.match(dup.message, /Sign In/i);

  const weak = classifySupabaseAuthError({ code: 'weak_password', message: 'Password should be at least 6 characters' });
  assert.match(weak.message, /6 characters/i);
});

test('buildSignupMetadata produces handle_new_user fields without privileged role keys', () => {
  const meta = buildSignupMetadata({
    fullName: 'Demo Farm Manager',
    email: 'demo@agriwatch-example.test',
    password: 'password123',
    houseName: 'GreenField Demo Poultry Farm — Broiler House A',
    houseLocation: 'Plot 12, Demo Agricultural Zone',
    flockType: 'Broiler',
    flockSize: 4000,
    flockAgeDays: 14,
  });
  assert.equal(meta.full_name, 'Demo Farm Manager');
  assert.equal(meta.house_name, 'GreenField Demo Poultry Farm — Broiler House A');
  assert.equal(meta.house_location, 'Plot 12, Demo Agricultural Zone');
  assert.equal(meta.flock_type, 'Broiler');
  assert.equal(meta.flock_size, 4000);
  assert.equal(meta.flock_age_days, 14);
  assert.equal('role' in meta, false);
  assert.equal('password' in meta, false);
});

test('isRecoveryUrl detects Supabase recovery hash and query links without false positives', () => {
  assert.equal(isRecoveryUrl('#access_token=abc&refresh_token=xyz&type=recovery', ''), true);
  assert.equal(isRecoveryUrl('#type=recovery', ''), true);
  assert.equal(isRecoveryUrl('', '?type=recovery&code=12345'), true);
  assert.equal(isRecoveryUrl('#access_token=abc&type=signup', ''), false);
  assert.equal(isRecoveryUrl('', '?tab=overview'), false);
  assert.equal(isRecoveryUrl('', ''), false);
});

test('validateNewPasswordPair enforces length and matching confirmation', () => {
  assert.equal(validateNewPasswordPair('', ''), 'Please enter a new password.');
  assert.equal(validateNewPasswordPair('12345', '12345'), 'New password must be at least 6 characters long.');
  assert.equal(validateNewPasswordPair('secret12', ''), 'Please confirm your new password.');
  assert.equal(validateNewPasswordPair('secret12', 'secret99'), 'Passwords do not match. Please re-enter both fields.');
  assert.equal(validateNewPasswordPair('secret12', 'secret12'), null);
});

test('classifyPasswordResetError maps HTTP 429 cleanly and neutralizes copy', () => {
  assert.match(PASSWORD_RESET_NEUTRAL_MESSAGE, /If an account exists for that email/i);

  const limited429 = classifyPasswordResetError({
    status: 429,
    code: 'over_email_send_rate_limit',
    message: 'email rate limit exceeded',
  });
  assert.equal(limited429.isRateLimit, true);
  assert.equal(
    limited429.message,
    'Too many reset emails requested recently. Please wait a few minutes and try again.'
  );

  const samePwd = classifyPasswordResetError({
    code: 'same_password',
    message: 'New password should be different from the old password.',
  });
  assert.equal(samePwd.isRateLimit, false);
  assert.match(samePwd.message, /different from your previous password/i);

  const weakPwd = classifyPasswordResetError({ code: 'weak_password' });
  assert.equal(weakPwd.isRateLimit, false);
  assert.match(weakPwd.message, /6 characters/i);

  const fallback = classifyPasswordResetError({});
  assert.equal(fallback.isRateLimit, false);
  assert.match(fallback.message, /Unable to complete your password request/i);
});
