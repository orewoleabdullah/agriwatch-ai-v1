import React, { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Cpu, Radio, Terminal } from 'lucide-react';
import type { Farm } from '../types';

interface HardwareSetupCardProps {
  farm: Farm;
  defaultOpen?: boolean;
}

export function HardwareSetupCard({ farm, defaultOpen = false }: HardwareSetupCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [copiedKey, setCopiedKey] = useState<'endpoint' | 'payload' | 'curl' | null>(null);

  const endpointPath = 'POST /api/telemetry/ingest';
  const payloadObj = {
    house_id: farm.id,
    temp_c: 29.4,
    rh_pct: 64.0,
    nh3_ppm: null,
    light_state: farm.lightState ?? 'lights_on',
    source: 'hardware_mqtt',
    recorded_at: new Date().toISOString(),
  };
  const payloadJson = JSON.stringify(payloadObj, null, 2);
  const curlSnippet = `curl -X POST "<APP_URL>/api/telemetry/ingest" \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({
    house_id: farm.id,
    temp_c: 29.4,
    rh_pct: 64.0,
    nh3_ppm: null,
    light_state: farm.lightState ?? 'lights_on',
    source: 'hardware_mqtt',
    recorded_at: '2026-12-31T13:45:00Z',
  })}'`;

  const copyText = (key: 'endpoint' | 'payload' | 'curl', text: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    });
  };

  return (
    <section
      aria-labelledby="hardware-setup-heading"
      className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] overflow-hidden"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-left hover:bg-slate-50 transition-colors cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Cpu className="w-4 h-4 text-[#14532D] shrink-0" />
          <span
            id="hardware-setup-heading"
            className="text-sm font-semibold text-slate-900"
          >
            Hardware Sensor Setup (Optional — Ready for ESP32)
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 whitespace-nowrap">
            <Radio className="w-3 h-3 text-slate-500" />
            <span>Not Connected — Software/Manual Mode Active</span>
          </span>
        </div>
        <span className="self-end sm:self-auto text-slate-500 shrink-0">
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {open && (
        <div className="px-5 pb-5 pt-3 border-t border-slate-100 space-y-4 text-xs text-slate-700">
          <p className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-emerald-950 leading-relaxed">
            No physical sensor is required for Demo Day. Once connected, hardware readings flow through the exact same THI, fault-check, and alert pipeline as manual and simulated entries.
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Recommended Parts */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 space-y-2">
              <p className="font-semibold text-slate-900">1. Recommended Parts</p>
              <ul className="list-disc pl-4 space-y-1 text-slate-600 leading-relaxed">
                <li>
                  <strong className="text-slate-800">ESP32 Microcontroller</strong> — Wi-Fi enabled board sending HTTP POST or MQTT-bridged payloads.
                </li>
                <li>
                  <strong className="text-slate-800">DHT22 (AM2302)</strong> — Digital temperature (°C) and relative humidity (% RH) sensor.
                </li>
                <li>
                  <strong className="text-slate-800">MQ-137 or MQ-135 (Optional)</strong> — Ammonia (NH₃ ppm) estimate; send <code className="font-mono text-[11px]">null</code> when omitted.
                </li>
              </ul>
            </div>

            {/* Ingestion Endpoint */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-slate-900">2. Ingestion Endpoint</p>
                <button
                  type="button"
                  onClick={() => copyText('endpoint', '/api/telemetry/ingest')}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {copiedKey === 'endpoint' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-900 px-3 py-2 font-mono text-[11px] text-emerald-300 overflow-x-auto whitespace-nowrap">
                {endpointPath}
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Authenticate with <code className="font-mono">Authorization: Bearer $TOKEN</code> (user session JWT) or a server-configured <code className="font-mono">x-device-api-key</code> matching <code className="font-mono">HARDWARE_INGEST_KEY</code>.
              </p>
            </div>
          </div>

          {/* Canonical JSON Payload Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-900">
                3. Canonical JSON Payload Preview ({farm.name})
              </p>
              <button
                type="button"
                onClick={() => copyText('payload', payloadJson)}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {copiedKey === 'payload' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy JSON</span>
                  </>
                )}
              </button>
            </div>
            <pre className="rounded-lg border border-slate-200 bg-slate-950 text-emerald-100 p-3.5 font-mono text-[11px] leading-relaxed overflow-x-auto">
              {payloadJson}
            </pre>
          </div>

          {/* Connection Test curl Snippet */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-[#14532D]" />
                <span>4. Connection Test (curl)</span>
              </p>
              <button
                type="button"
                onClick={() => copyText('curl', curlSnippet)}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {copiedKey === 'curl' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy curl</span>
                  </>
                )}
              </button>
            </div>
            <pre className="rounded-lg border border-slate-200 bg-slate-950 text-slate-100 p-3.5 font-mono text-[11px] leading-relaxed overflow-x-auto">
              {curlSnippet}
            </pre>
            <p className="text-[11px] text-slate-500">
              Replace <code className="font-mono">&lt;APP_URL&gt;</code> with your deployment URL and export <code className="font-mono">$TOKEN</code> from an authenticated session. Never hardcode secret keys inside microcontroller firmware shared publicly.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
