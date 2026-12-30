import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiError,
  extractUpstreamError,
  formatRateLimitMessage,
  GEMINI_MODEL_CHAIN,
  isRateLimitError,
  parseRetryDelayMs,
  selectAvailableModels,
} from './rateLimit.ts';

test('isRateLimitError detects HTTP 429, ApiError, and Gemini quota messages', () => {
  assert.equal(
    isRateLimitError(
      new Error(
        '429 Rate limit exceeded for model gemini-helium (limit: 20 requests per day on Free Tier). Please retry in 19h9m17s.'
      )
    ),
    true
  );
  assert.equal(isRateLimitError(new ApiError('Limited', 429, 'RATE_LIMITED')), true);
  assert.equal(isRateLimitError(new Error('RESOURCE_EXHAUSTED')), true);
  assert.equal(isRateLimitError({ status: 429, message: 'Too many requests' }), true);
  assert.equal(isRateLimitError(new Error('Invalid JSON schema')), false);
  assert.equal(isRateLimitError(null), false);
});

test('parseRetryDelayMs parses hours/minutes/seconds and clamps safely', () => {
  const longWait = parseRetryDelayMs('Please retry in 19h9m17s or upgrade.');
  assert.equal(longWait, (19 * 3600 + 9 * 60 + 17) * 1000);

  const shortWait = parseRetryDelayMs('Please retry in 45s.');
  assert.equal(shortWait, 45 * 1000);

  const tooShort = parseRetryDelayMs('Please retry in 2s.');
  assert.equal(tooShort, 30 * 1000);

  const fallback = parseRetryDelayMs('Rate limit exceeded.');
  assert.equal(fallback, 5 * 60 * 1000);
});

test('selectAvailableModels skips cooling models and restores expired ones', () => {
  const cooldowns = new Map<string, number>([
    ['gemini-helium', 10000],
    ['gemini-3.5-flash-lite', 2000],
  ]);
  assert.deepEqual(selectAvailableModels(GEMINI_MODEL_CHAIN, cooldowns, 1000), [
    'gemini-4-hydrogen',
  ]);
  assert.deepEqual(selectAvailableModels(GEMINI_MODEL_CHAIN, cooldowns, 5000), [
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
  ]);
  assert.equal(cooldowns.has('gemini-3.5-flash-lite'), false);
  assert.deepEqual(selectAvailableModels(GEMINI_MODEL_CHAIN, cooldowns, 15000), [
    'gemini-3.5-flash-lite',
    'gemini-helium',
    'gemini-4-hydrogen',
  ]);
});

test('formatRateLimitMessage includes retry window and Settings > Secrets guidance', () => {
  const msg = formatRateLimitMessage(
    '429 Rate limit exceeded for model gemini-helium. Please retry in 19h9m17s or upgrade.'
  );
  assert.match(msg, /19h9m17s/);
  assert.match(msg, /Settings > Secrets/);
});

test('extractUpstreamError preserves exact HTTP status, code, and redacts API keys', () => {
  const keyInvalid = extractUpstreamError(
    new Error(
      '{"error":{"code":400,"message":"API key not valid. Key AIzaSyDUMMYKEYVALUE123456 rejected","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}'
    )
  );
  assert.equal(keyInvalid.status, 400);
  assert.equal(keyInvalid.code, 'API_KEY_INVALID');
  assert.doesNotMatch(keyInvalid.message, /AIzaSyDUMMYKEYVALUE/);
  assert.match(keyInvalid.message, /\[REDACTED_KEY\]/);

  const notFound = extractUpstreamError({
    status: 404,
    message: 'Model gemini-old not found',
  });
  assert.equal(notFound.status, 404);
  assert.equal(notFound.code, 'NOT_FOUND');

  const rateLimited = extractUpstreamError(new ApiError('Quota exceeded', 429, 'RATE_LIMITED'));
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.code, 'RATE_LIMITED');

  const unknown = extractUpstreamError(new Error('Connection reset by peer'));
  assert.equal(unknown.status, 502);
  assert.equal(unknown.message, 'Connection reset by peer');
});

