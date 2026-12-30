export const GEMINI_MODEL_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
  'gemini-4-hydrogen',
] as const;

export type GeminiModelId = (typeof GEMINI_MODEL_CHAIN)[number];

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 500, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function isRateLimitError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof ApiError && (err.status === 429 || err.code === 'RATE_LIMITED')) {
    return true;
  }
  if (typeof err === 'object' && 'status' in err && Number((err as { status: unknown }).status) === 429) {
    return true;
  }
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : typeof err === 'object' && 'message' in err
      ? String((err as { message: unknown }).message)
      : '';
  const lower = msg.toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('too many requests')
  );
}

export function parseRetryDelayMs(message: string): number {
  const DEFAULT_MS = 5 * 60 * 1000;
  const MIN_MS = 30 * 1000;
  const MAX_MS = 24 * 60 * 60 * 1000;

  const match = message.match(/retry in\s+(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i);
  if (!match || (!match[1] && !match[2] && !match[3])) {
    return DEFAULT_MS;
  }

  const hours = Number(match[1] || 0);
  const mins = Number(match[2] || 0);
  const secs = Number(match[3] || 0);
  const totalMs = Math.round((hours * 3600 + mins * 60 + secs) * 1000);
  if (!Number.isFinite(totalMs) || totalMs <= 0) {
    return DEFAULT_MS;
  }
  return Math.min(MAX_MS, Math.max(MIN_MS, totalMs));
}

export function formatRetryHint(message: string): string | null {
  const match = message.match(/retry in\s+([0-9hms.\s]+?)(?:\s+or\b|\.|,|$)/i);
  return match ? match[1].trim() : null;
}

export function formatRateLimitMessage(rawMessage: string): string {
  const hint = formatRetryHint(rawMessage);
  const waitClause = hint ? ` Please try again in ${hint}` : ' Please wait briefly and try again';
  return `Gemini API quota limit reached across available models.${waitClause}, or select a billing-enabled API key in Settings > Secrets for higher limits.`;
}

export function selectAvailableModels<T extends string>(
  chain: readonly T[],
  cooldownUntilMs: Map<string, number>,
  nowMs: number
): T[] {
  return chain.filter((model) => {
    const until = cooldownUntilMs.get(model);
    if (!until) return true;
    if (nowMs >= until) {
      cooldownUntilMs.delete(model);
      return true;
    }
    return false;
  });
}

function redactPotentialSecret(text: string): string {
  return text.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]');
}

export interface UpstreamErrorInfo {
  status: number;
  code?: string;
  message: string;
}

export function extractUpstreamError(err: unknown, fallbackMessage = 'AI request failed.'): UpstreamErrorInfo {
  if (err instanceof ApiError) {
    return {
      status: err.status >= 400 && err.status <= 599 ? err.status : 502,
      code: err.code,
      message: redactPotentialSecret(err.message || fallbackMessage),
    };
  }

  let status: number | undefined;
  let code: string | undefined;
  let message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : fallbackMessage;

  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    const rawStatus = obj.status ?? obj.statusCode ?? obj.httpStatus;
    if (typeof rawStatus === 'number' && Number.isFinite(rawStatus) && rawStatus >= 400 && rawStatus <= 599) {
      status = rawStatus;
    } else if (typeof rawStatus === 'string') {
      const parsed = Number(rawStatus);
      if (Number.isFinite(parsed) && parsed >= 400 && parsed <= 599) {
        status = parsed;
      }
    }

    if (typeof obj.code === 'string' && obj.code.trim()) {
      code = obj.code.trim();
    } else if (obj.error && typeof obj.error === 'object') {
      const nested = obj.error as Record<string, unknown>;
      if (typeof nested.status === 'string' && nested.status.trim()) {
        code = nested.status.trim();
      } else if (typeof nested.code === 'string' && nested.code.trim()) {
        code = nested.code.trim();
      }
      if (!status && typeof nested.code === 'number' && nested.code >= 400 && nested.code <= 599) {
        status = nested.code;
      }
      if (typeof nested.message === 'string' && nested.message.trim()) {
        message = nested.message.trim();
      }
    }
  }

  const trimmed = redactPotentialSecret((message || fallbackMessage).trim());

  // Some SDK errors embed JSON payloads in err.message (e.g. '{"error":{"code":400,"message":"...","status":"INVALID_ARGUMENT"}}')
  if (!status || !code) {
    const jsonStart = trimmed.indexOf('{');
    if (jsonStart >= 0) {
      try {
        const parsed = JSON.parse(trimmed.slice(jsonStart)) as {
          error?: {
            code?: number | string;
            status?: string;
            message?: string;
            details?: Array<{ reason?: string }>;
          };
        };
        const nestedErr = parsed?.error;
        if (nestedErr) {
          if (!status && typeof nestedErr.code === 'number' && nestedErr.code >= 400 && nestedErr.code <= 599) {
            status = nestedErr.code;
          }
          const detailReason = nestedErr.details?.find((d) => typeof d.reason === 'string' && d.reason.trim())?.reason;
          if (!code && detailReason) {
            code = detailReason.trim();
          } else if (!code && typeof nestedErr.status === 'string' && nestedErr.status.trim()) {
            code = nestedErr.status.trim();
          }
        }
      } catch {
        // Message did not end with valid JSON; fall through to pattern checks.
      }
    }
  }

  const lower = trimmed.toLowerCase();
  if (!status) {
    const codeMatch = trimmed.match(/\b(400|401|403|404|408|429|500|502|503|504)\b/);
    if (codeMatch) {
      status = Number(codeMatch[1]);
    } else if (isRateLimitError(err)) {
      status = 429;
    } else if (lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
      status = 400;
    } else if (lower.includes('permission_denied') || lower.includes('forbidden')) {
      status = 403;
    } else if (lower.includes('not_found') || lower.includes('not found')) {
      status = 404;
    } else {
      status = 502;
    }
  }

  if (!code) {
    if (status === 429 || isRateLimitError(err)) {
      code = 'RATE_LIMITED';
    } else if (lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
      code = 'API_KEY_INVALID';
    } else if (lower.includes('invalid_argument')) {
      code = 'INVALID_ARGUMENT';
    } else if (lower.includes('unauthenticated')) {
      code = 'UNAUTHENTICATED';
    } else if (lower.includes('permission_denied')) {
      code = 'PERMISSION_DENIED';
    } else if (lower.includes('not_found') || lower.includes('model') && lower.includes('not found')) {
      code = 'NOT_FOUND';
    } else if (lower.includes('resource_exhausted')) {
      code = 'RESOURCE_EXHAUSTED';
    } else if (lower.includes('unavailable')) {
      code = 'UNAVAILABLE';
    } else if (status === 500) {
      code = 'INTERNAL';
    }
  }

  return {
    status,
    ...(code ? { code } : {}),
    message: trimmed,
  };
}

