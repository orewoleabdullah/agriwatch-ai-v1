import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDryRunWhatsAppResponse,
  buildWhatsAppWebUrl,
  formatWhatsAppAlertMessage,
  normalizeWhatsAppPhone,
  resolveWhatsAppConfig,
  shouldDispatchWhatsAppAlert,
  WhatsAppCooldownTracker,
} from './whatsapp.ts';

describe('normalizeWhatsAppPhone', () => {
  it('accepts and sanitizes valid E.164 numbers with formatting', () => {
    const res = normalizeWhatsAppPhone('+234 801-234 (5678)');
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.e164, '+2348012345678');
      assert.equal(res.digits, '2348012345678');
    }
  });

  it('rejects empty, leading-zero, short, or alphabetic phone numbers', () => {
    assert.equal(normalizeWhatsAppPhone('').ok, false);
    assert.equal(normalizeWhatsAppPhone('08012345678').ok, false);
    assert.equal(normalizeWhatsAppPhone('+12345').ok, false);
    assert.equal(normalizeWhatsAppPhone('+234abc56789').ok, false);
  });
});

describe('shouldDispatchWhatsAppAlert', () => {
  it('Critical Only skips Warning and Info alerts', () => {
    assert.equal(shouldDispatchWhatsAppAlert('critical', 'Critical'), true);
    assert.equal(shouldDispatchWhatsAppAlert('warning', 'Critical'), false);
    assert.equal(shouldDispatchWhatsAppAlert('info', 'Critical'), false);
  });

  it('Warning & Critical dispatches both Warning and Critical alerts', () => {
    assert.equal(shouldDispatchWhatsAppAlert('critical', 'Warning'), true);
    assert.equal(shouldDispatchWhatsAppAlert('warning', 'Warning'), true);
    assert.equal(shouldDispatchWhatsAppAlert('info', 'Warning'), false);
  });
});

describe('WhatsAppCooldownTracker', () => {
  it('blocks duplicate sends within the 5-minute cooldown window and allows after expiry', () => {
    const tracker = new WhatsAppCooldownTracker(5 * 60 * 1000);
    const t0 = 1_700_000_000_000;
    assert.equal(tracker.canSend('house-a', 'Heat Stress Risk', t0), true);
    tracker.recordSend('house-a', 'Heat Stress Risk', t0);
    assert.equal(tracker.canSend('house-a', 'Heat Stress Risk', t0 + 60_000), false);
    assert.equal(tracker.canSend('house-a', 'Cold Stress Risk', t0 + 60_000), true);
    assert.equal(tracker.canSend('house-b', 'Heat Stress Risk', t0 + 60_000), true);
    assert.equal(tracker.canSend('house-a', 'Heat Stress Risk', t0 + 5 * 60 * 1000), true);
  });
});

describe('dry-run fallback & formatting', () => {
  it('returns dry_run: true and never claims delivery when env vars are missing', () => {
    assert.equal(resolveWhatsAppConfig({}), null);
    assert.equal(
      resolveWhatsAppConfig({
        WHATSAPP_ACCESS_TOKEN: 'YOUR_META_WHATSAPP_ACCESS_TOKEN',
        WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      }),
      null
    );

    const cfg = resolveWhatsAppConfig({
      WHATSAPP_ACCESS_TOKEN: 'EAAG_unit_test_token_987654321',
      WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
    });
    assert.ok(cfg);
    assert.equal(cfg.apiVersion, 'v26.0');
    assert.equal(cfg.templateName, null);

    const preview = formatWhatsAppAlertMessage({
      houseName: 'Broiler House A',
      severity: 'Critical',
      alertType: 'Heat Stress Risk',
      summary: '33.5°C / 74% RH (THI 86.2)',
      recommendation: 'Increase ventilation immediately.',
    });
    const dry = buildDryRunWhatsAppResponse(preview);
    assert.equal(dry.delivered, false);
    assert.equal(dry.dry_run, true);
    assert.match(dry.message, /SIMULATED/i);
    assert.match(dry.preview, /Broiler House A/);

    const waUrl = buildWhatsAppWebUrl('+234 801 234 5678', preview);
    assert.ok(waUrl.startsWith('https://wa.me/2348012345678?text='));
  });
});
