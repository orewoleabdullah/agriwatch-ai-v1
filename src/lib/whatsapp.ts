import type { AlertSeverity, WhatsAppMinSeverity } from '../types';

export const DEFAULT_WHATSAPP_COOLDOWN_MS = 5 * 60 * 1000;
const E164_DIGITS_RE = /^[1-9][0-9]{7,14}$/;

export interface NormalizedPhoneResult {
  ok: true;
  e164: string;
  digits: string;
}

/**
 * Normalizes and validates an E.164 phone number for Meta WhatsApp Cloud API.
 * Strips whitespace, dashes, and parentheses; returns `+digits` and `digits`.
 */
export function normalizeWhatsAppPhone(
  raw: string | null | undefined
): NormalizedPhoneResult | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Recipient WhatsApp number is required.' };
  }
  const compact = raw.replace(/[\s\-().]+/g, '');
  if (!compact) {
    return { ok: false, error: 'Recipient WhatsApp number is required.' };
  }
  const withoutPlus = compact.startsWith('+') ? compact.slice(1) : compact;
  if (!E164_DIGITS_RE.test(withoutPlus)) {
    return {
      ok: false,
      error: 'Enter a valid E.164 phone number with country code (e.g. +2348012345678).',
    };
  }
  return {
    ok: true,
    e164: `+${withoutPlus}`,
    digits: withoutPlus,
  };
}

/**
 * Determines whether an alert severity meets the house's WhatsApp minimum severity gate.
 */
export function shouldDispatchWhatsAppAlert(
  alertSeverity: AlertSeverity,
  minSeverity: WhatsAppMinSeverity = 'Critical'
): boolean {
  if (alertSeverity === 'critical') return true;
  if (alertSeverity === 'warning') return minSeverity === 'Warning';
  return false;
}

/**
 * Per-(houseId + alertType) cooldown tracker preventing spam on fluctuating readings.
 */
export class WhatsAppCooldownTracker {
  private lastSentByKey = new Map<string, number>();
  private readonly defaultCooldownMs: number;

  constructor(defaultCooldownMs = DEFAULT_WHATSAPP_COOLDOWN_MS) {
    this.defaultCooldownMs = Math.max(0, defaultCooldownMs);
  }

  private key(houseId: string, alertType: string): string {
    return `${String(houseId || 'default').trim().toLowerCase()}::${String(alertType || 'alert')
      .trim()
      .toLowerCase()}`;
  }

  remainingMs(houseId: string, alertType: string, nowMs = Date.now(), cooldownMs = this.defaultCooldownMs): number {
    const prev = this.lastSentByKey.get(this.key(houseId, alertType));
    if (prev === undefined) return 0;
    const elapsed = nowMs - prev;
    return elapsed >= cooldownMs ? 0 : cooldownMs - elapsed;
  }

  canSend(houseId: string, alertType: string, nowMs = Date.now(), cooldownMs = this.defaultCooldownMs): boolean {
    return this.remainingMs(houseId, alertType, nowMs, cooldownMs) === 0;
  }

  recordSend(houseId: string, alertType: string, nowMs = Date.now()): void {
    this.lastSentByKey.set(this.key(houseId, alertType), nowMs);
  }
}

export interface FormatWhatsAppAlertParams {
  houseName: string;
  severity: string;
  alertType: string;
  summary: string;
  recommendation: string;
}

export function formatWhatsAppAlertMessage(params: FormatWhatsAppAlertParams): string {
  const sev = String(params.severity || 'Warning').trim().toUpperCase();
  const house = String(params.houseName || 'Poultry House').trim();
  const type = String(params.alertType || 'Flock Alert').trim();
  const summary = String(params.summary || 'Threshold exceeded.').trim();
  const rec = String(params.recommendation || 'Inspect the poultry house immediately.').trim();

  return [
    `[AgriWatch AI] ${sev} ALERT`,
    `House: ${house}`,
    `Type: ${type}`,
    `Details: ${summary}`,
    `Action: ${rec}`,
    `Note: Early-warning alert only — verify physically and consult a vet if needed.`,
  ].join('\n');
}

/**
 * Builds a safe wa.me link so farmers or judges can open the formatted alert in WhatsApp Web.
 */
export function buildWhatsAppWebUrl(phone: string | null | undefined, message: string): string {
  const normalized = normalizeWhatsAppPhone(phone);
  const encoded = encodeURIComponent(message);
  if (normalized.ok) {
    return `https://wa.me/${normalized.digits}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export interface DryRunWhatsAppResponse {
  delivered: false;
  dry_run: true;
  message: string;
  preview: string;
}

export function buildDryRunWhatsAppResponse(preview: string): DryRunWhatsAppResponse {
  return {
    delivered: false,
    dry_run: true,
    message: 'WhatsApp API not configured — message formatted and logged locally (SIMULATED).',
    preview,
  };
}

export interface WhatsAppEnvConfig {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
  templateName: string | null;
}

export function resolveWhatsAppConfig(env: Record<string, string | undefined>): WhatsAppEnvConfig | null {
  const accessToken = String(env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const phoneNumberId = String(env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  if (!accessToken || !phoneNumberId) return null;
  if (/YOUR_|PLACEHOLDER|EXAMPLE/i.test(accessToken) || /YOUR_|PLACEHOLDER|EXAMPLE/i.test(phoneNumberId)) {
    return null;
  }
  const rawVersion = String(env.WHATSAPP_API_VERSION ?? '').trim();
  const apiVersion = /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : 'v26.0';
  const rawTemplate = String(env.WHATSAPP_TEMPLATE_NAME ?? '').trim();
  const templateName = rawTemplate && !/YOUR_|PLACEHOLDER/i.test(rawTemplate) ? rawTemplate : null;
  return { accessToken, phoneNumberId, apiVersion, templateName };
}
