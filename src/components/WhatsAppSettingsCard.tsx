import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, MessageSquare, Send } from 'lucide-react';
import type { Farm, WhatsAppMinSeverity } from '../types';
import { sendWhatsAppNotification, type WhatsAppDispatchResult } from '../lib/api';
import {
  buildWhatsAppWebUrl,
  formatWhatsAppAlertMessage,
  normalizeWhatsAppPhone,
} from '../lib/whatsapp';

interface WhatsAppSettingsCardProps {
  farm: Farm;
  whatsappConfigured: boolean;
  onUpdateFarm: (
    farmId: string,
    patch: Partial<
      Pick<Farm, 'whatsappEnabled' | 'whatsappNumber' | 'whatsappMinSeverity'>
    >
  ) => void;
}

export function WhatsAppSettingsCard({
  farm,
  whatsappConfigured,
  onUpdateFarm,
}: WhatsAppSettingsCardProps) {
  const [phoneInput, setPhoneInput] = useState(farm.whatsappNumber ?? '');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<WhatsAppDispatchResult | null>(null);

  useEffect(() => {
    setPhoneInput(farm.whatsappNumber ?? '');
    setPhoneError(null);
    setTestResult(null);
  }, [farm.id, farm.whatsappNumber]);

  const enabled = Boolean(farm.whatsappEnabled);
  const minSeverity: WhatsAppMinSeverity =
    farm.whatsappMinSeverity === 'Warning' ? 'Warning' : 'Critical';

  const handleSavePhone = () => {
    const trimmed = phoneInput.trim();
    if (!trimmed) {
      setPhoneError(null);
      onUpdateFarm(farm.id, { whatsappNumber: '' });
      return;
    }
    const normalized = normalizeWhatsAppPhone(trimmed);
    if (!normalized.ok) {
      setPhoneError(normalized.error);
      return;
    }
    setPhoneError(null);
    setPhoneInput(normalized.e164);
    onUpdateFarm(farm.id, { whatsappNumber: normalized.e164 });
  };

  const handleToggleEnabled = () => {
    if (!enabled) {
      const candidate = phoneInput.trim();
      if (candidate) {
        const normalized = normalizeWhatsAppPhone(candidate);
        if (!normalized.ok) {
          setPhoneError(normalized.error);
          return;
        }
        setPhoneError(null);
        setPhoneInput(normalized.e164);
        onUpdateFarm(farm.id, {
          whatsappEnabled: true,
          whatsappNumber: normalized.e164,
        });
        return;
      }
    }
    onUpdateFarm(farm.id, { whatsappEnabled: !enabled });
  };

  const handleSendTest = async () => {
    setPhoneError(null);
    setTestResult(null);

    const normalized = normalizeWhatsAppPhone(phoneInput.trim());
    if (!normalized.ok) {
      setPhoneError(normalized.error);
      return;
    }

    setPhoneInput(normalized.e164);
    onUpdateFarm(farm.id, { whatsappNumber: normalized.e164 });

    setTesting(true);
    try {
      const res = await sendWhatsAppNotification({
        house_id: farm.id,
        to_phone: normalized.e164,
        house_name: farm.name,
        severity: 'Critical',
        alert_type: 'Test Heat Stress Alert',
        summary: `33.5°C / 74% RH (THI 86.2) at Day ${farm.flockAgeDays}`,
        recommendation:
          'Test alert only — confirm receipt and check ventilation/drinkers during real incidents.',
        mode: 'text',
        is_test: true,
      });
      setTestResult(res);
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Unable to send test WhatsApp alert.');
    } finally {
      setTesting(false);
    }
  };

  const fallbackShareText = formatWhatsAppAlertMessage({
    houseName: farm.name,
    severity: 'Critical',
    alertType: 'Test Heat Stress Alert',
    summary: `33.5°C / 74% RH (THI 86.2) at Day ${farm.flockAgeDays}`,
    recommendation: 'Inspect ventilation, check drinkers, and verify flock behavior.',
  });
  const waWebUrl = buildWhatsAppWebUrl(phoneInput, fallbackShareText);

  return (
    <section
      aria-labelledby="whatsapp-settings-heading"
      className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
        <div>
          <h3
            id="whatsapp-settings-heading"
            className="text-base font-semibold text-slate-900 flex items-center gap-2"
          >
            <MessageSquare className="w-4 h-4 text-[#16A34A]" />
            <span>Notification Channels · WhatsApp Alerts</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Receive instant early-warning alerts for {farm.name} via Meta&apos;s WhatsApp Cloud API (server-side dispatch).
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap self-start ${
            whatsappConfigured
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-amber-200 bg-amber-50 text-amber-800'
          }`}
        >
          {whatsappConfigured
            ? 'WhatsApp: Connected'
            : 'WhatsApp: Dry-Run / Ready for Meta Keys'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
        <div className="md:col-span-5 space-y-1">
          <label
            htmlFor="whatsapp-phone"
            className="block text-xs font-medium text-slate-700"
          >
            Recipient WhatsApp Number (E.164)
          </label>
          <input
            id="whatsapp-phone"
            type="tel"
            inputMode="tel"
            value={phoneInput}
            onChange={(e) => {
              setPhoneInput(e.target.value);
              if (phoneError) setPhoneError(null);
            }}
            onBlur={handleSavePhone}
            placeholder="+2348012345678"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
          />
        </div>

        <div className="md:col-span-4 space-y-1">
          <label
            htmlFor="whatsapp-severity"
            className="block text-xs font-medium text-slate-700"
          >
            Notify on Severity
          </label>
          <select
            id="whatsapp-severity"
            value={minSeverity}
            onChange={(e) =>
              onUpdateFarm(farm.id, {
                whatsappMinSeverity: e.target.value === 'Warning' ? 'Warning' : 'Critical',
              })
            }
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 cursor-pointer"
          >
            <option value="Critical">Critical Only</option>
            <option value="Warning">Warning &amp; Critical</option>
          </select>
        </div>

        <div className="md:col-span-3 flex items-center justify-between md:justify-end gap-2 pb-1">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={enabled}
              onChange={handleToggleEnabled}
              className="h-4 w-4 rounded border-slate-300 accent-[#14532D] cursor-pointer"
            />
            <span>Enable WhatsApp Alerts</span>
          </label>
        </div>
      </div>

      {phoneError && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
        >
          {phoneError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        <button
          type="button"
          onClick={() => void handleSendTest()}
          disabled={testing}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#14532D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B2B18] disabled:opacity-60 transition-colors cursor-pointer"
        >
          {testing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          <span>{testing ? 'Sending Test…' : 'Send Test WhatsApp Alert'}</span>
        </button>

        <a
          href={waWebUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span>Share via WhatsApp Web</span>
        </a>
      </div>

      {testResult && (
        <div
          role="status"
          className={`rounded-lg border px-3.5 py-3 text-xs space-y-2 ${
            testResult.delivered
              ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{testResult.message}</span>
            </span>
            {testResult.dry_run && (
              <span className="rounded border border-amber-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wide text-amber-900">
                SIMULATED / DRY RUN
              </span>
            )}
          </div>
          {testResult.preview && (
            <pre className="rounded-md border border-slate-200 bg-white p-2.5 font-mono text-[11px] leading-relaxed text-slate-800 whitespace-pre-wrap overflow-x-auto">
              {testResult.preview}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
