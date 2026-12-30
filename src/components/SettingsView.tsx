import React, { useState } from 'react';
import {
  Bell,
  Building2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Cpu,
  Download,
  LogIn,
  LogOut,
  Plus,
  RotateCcw,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  AlertItem,
  Farm,
  FarmThresholds,
  SensorReading,
  User,
  VisionAnalysis,
} from '../types';
import {
  exportFarmDataJson,
  exportHistoryToCsv,
  formatDateTime,
  readingSourceLabel,
} from '../lib/rules';
import {
  computeCountEvaluationMetrics,
  getBroilerComfortCurve,
  resolveEffectiveThresholds,
  sensorHealthLabel,
} from '../lib/domainPhysics';

interface SettingsViewProps {
  activeUser: User;
  users: User[];
  farms: Farm[];
  activeFarm: Farm;
  readings: SensorReading[];
  analyses: VisionAnalysis[];
  alerts: AlertItem[];
  onSwitchUser: (userId: string) => void;
  onSignOut: () => void;
  onLogin: (email: string, password: string) => string | null;
  onSignup: (name: string, email: string, password: string) => string | null;
  onSwitchFarm: (farmId: string) => void;
  onCreateFarm: (input: {
    name: string;
    location: string;
    flockType: Farm['flockType'];
    flockSize: number;
    flockAgeDays: number;
  }) => void;
  onUpdateFarm: (
    farmId: string,
    patch: Partial<
      Pick<
        Farm,
        'name' | 'location' | 'flockType' | 'flockSize' | 'flockAgeDays' | 'thresholdMode' | 'lightState'
      >
    >
  ) => void;
  onDeleteFarm: (farmId: string) => void;
  onUpdateThresholds: (farmId: string, thresholds: FarmThresholds) => void;
  onResetFarmData: (farmId: string) => void;
}

export function SettingsView({
  activeUser,
  users,
  farms,
  activeFarm,
  readings,
  analyses,
  alerts,
  onSwitchUser,
  onSignOut,
  onLogin,
  onSignup,
  onSwitchFarm,
  onCreateFarm,
  onUpdateFarm,
  onDeleteFarm,
  onUpdateThresholds,
  onResetFarmData,
}: SettingsViewProps) {
  // Account form state
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('signup');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  // Farm CRUD state
  const [showNewFarm, setShowNewFarm] = useState(false);
  const [newFarmName, setNewFarmName] = useState('');
  const [newFarmLoc, setNewFarmLoc] = useState('');
  const [newFarmType, setNewFarmType] = useState<Farm['flockType']>('Broiler');
  const [newFarmSize, setNewFarmSize] = useState(5000);
  const [newFarmAge, setNewFarmAge] = useState(14);

  // Inline confirmation for wiping active farm data
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [showArchitecture, setShowArchitecture] = useState(false);

  const handleAuthSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (authMode === 'signup') {
      const err = onSignup(authName.trim(), authEmail.trim(), authPassword);
      if (err) setAuthError(err);
      else {
        setAuthName('');
        setAuthEmail('');
        setAuthPassword('');
      }
    } else {
      const err = onLogin(authEmail.trim(), authPassword);
      if (err) setAuthError(err);
      else {
        setAuthEmail('');
        setAuthPassword('');
      }
    }
  };

  const handleCreateFarmSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFarmName.trim()) return;
    onCreateFarm({
      name: newFarmName.trim(),
      location: newFarmLoc.trim() || 'Main Farm Site',
      flockType: newFarmType,
      flockSize: Math.max(100, Number(newFarmSize) || 5000),
      flockAgeDays: Math.max(1, Number(newFarmAge) || 1),
    });
    setNewFarmName('');
    setNewFarmLoc('');
    setShowNewFarm(false);
  };

  const safeSlug = activeFarm.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'farm';

  const triggerDownload = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const csv = exportHistoryToCsv(analyses, readings, alerts);
    triggerDownload(csv, `agriwatch-${safeSlug}-data.csv`, 'text/csv;charset=utf-8;');
  };

  const handleExportJson = () => {
    const json = exportFarmDataJson(activeFarm, readings, analyses, alerts);
    triggerDownload(json, `agriwatch-${safeSlug}-data.json`, 'application/json;charset=utf-8;');
  };

  const combinedHistory = [
    ...readings.map((r) => {
      const rFault =
        r.temperature === null ||
        r.humidity === null ||
        !Number.isFinite(r.temperature) ||
        !Number.isFinite(r.humidity) ||
        (r.sensorHealth && r.sensorHealth !== 'ok');
      return {
        id: r.id,
        timestamp: r.timestamp,
        kind: `Sensor (${readingSourceLabel(r.source)})`,
        title: rFault
          ? `Sensor Fault (${sensorHealthLabel(r.sensorHealth)})`
          : `${r.temperature!.toFixed(1)}°C · ${r.humidity!.toFixed(0)}% RH`,
        detail: `Status: ${r.status}${r.note ? ` · ${r.note}` : ''}`,
      };
    }),
    ...analyses.map((a) => ({
      id: a.id,
      timestamp: a.timestamp,
      kind: 'Vision Analysis',
      title: a.label,
      detail: a.no_poultry_in_frame
        ? 'No poultry detected in frame (count: 0)'
        : `${a.total_detected_chickens} birds · Activity ${a.activity_level} · L${a.distribution.percentages.left}% / C${a.distribution.percentages.center}% / R${a.distribution.percentages.right}%`,
    })),
    ...alerts.map((al) => ({
      id: al.id,
      timestamp: al.createdAt,
      kind: `Alert (${al.severity})`,
      title: al.title,
      detail: `${al.status.toUpperCase()} · Trigger ${al.triggerValue}${al.resolutionNote ? ` · Note: ${al.resolutionNote}` : ''}`,
    })),
  ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const th = activeFarm.thresholds;
  const activeMode = activeFarm.thresholdMode ?? 'auto_age_curve';
  const activeCurve = getBroilerComfortCurve(activeFarm.flockAgeDays);
  const effectiveTh = resolveEffectiveThresholds(activeFarm);
  const evalMetrics = computeCountEvaluationMetrics(analyses);
  const isLightsOff = activeFarm.lightState === 'lights_off';

  return (
    <div className="space-y-6">
      {/* Configurable Alert Thresholds */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Threshold Rules · {activeFarm.name}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Changes immediately update chart reference lines and alert evaluations (strict greater-than rules).
            </p>
            {/* Collapsible System Architecture & Data Transparency */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setShowArchitecture((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#14532D]" />
            <span className="text-sm font-semibold text-slate-900">
              System Architecture &amp; Data Transparency
            </span>
          </div>
          {showArchitecture ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </button>

        {showArchitecture && (
          <div className="px-5 pb-5 pt-1 border-t border-slate-100 space-y-4 text-xs text-slate-700">
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950 font-medium">
              Early-warning monitoring &amp; decision support only — not a veterinary diagnostic device.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <p className="font-semibold text-slate-900">Live vs. Simulated Sources</p>
                <ul className="list-disc pl-4 space-y-1 text-slate-600">
                  <li>
                    <strong>Live:</strong> Gemini Vision analysis on uploaded video/image/webcam frames, server-side Advisor + safety refusal layer, manual entries, CSV/JSON imports.
                  </li>
                  <li>
                    <strong>Simulated (explicitly tagged):</strong> Presenter sliders, 4-stage automatic cycle, fault-injection buttons.
                  </li>
                  <li>
                    <strong>Hardware-Ready:</strong> Canonical MQTT ingestion contract swaps in ESP32 + DHT22 (+ optional NH3) without rewriting alert or fusion logic.
                  </li>
                </ul>
              </div>
              <div className="space-y-1.5">
                <p className="font-semibold text-slate-900">Canonical ESP32 / MQTT Telemetry Contract</p>
                <pre className="rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[10px] leading-relaxed overflow-x-auto">{`{
  "schema_version": "1.0",
  "device_id": "esp32-house-01",
  "source": "hardware_mqtt",
  "temperature_c": 26.4,
  "humidity_pct": 58.0,
  "nh3_ppm": 12.5,
  "light_state": "lights_on",
  "sensor_health": "ok"
}`}</pre>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
          {!confirmingReset ? (
            <button
              type="button"
              onClick={() => setConfirmingReset(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer self-start sm:self-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear Active Farm Data</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 self-start sm:self-auto">
              <span className="text-xs font-medium text-red-900">
                Wipe {readings.length} readings, {analyses.length} scans, {alerts.length} alerts &amp; chats for {activeFarm.name}?
              </span>
              <button
                type="button"
                onClick={() => {
                  onResetFarmData(activeFarm.id);
                  setConfirmingReset(false);
                }}
                className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
              >
                Confirm Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmingReset(false)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-900">
                Broiler Flock-Age Curve &amp; Light Schedule
              </p>
              <p className="text-[11px] text-slate-600 tabular-nums">
                Active {activeCurve.weekLabel} ({activeCurve.ageRangeLabel}) · Comfort target{' '}
                {activeCurve.comfortMinC}–{activeCurve.comfortMaxC}°C · Warning &gt;
                {activeCurve.heatWarningC}°C · Critical &gt;{activeCurve.criticalHeatC}°C
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <span>Flock Age (days)</span>
                <input
                  type="number"
                  min={1}
                  max={56}
                  value={activeFarm.flockAgeDays}
                  onChange={(e) => {
                    const clamped = Math.max(1, Math.min(56, Math.round(Number(e.target.value) || 1)));
                    onUpdateFarm(activeFarm.id, { flockAgeDays: clamped });
                  }}
                  aria-label="Flock age in days"
                  className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </label>
              <button
                type="button"
                onClick={() =>
                  onUpdateFarm(activeFarm.id, {
                    lightState: isLightsOff ? 'lights_on' : 'lights_off',
                  })
                }
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  isLightsOff
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {isLightsOff ? 'Lights Off (Resting)' : 'Lights On'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
            <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
              <button
                type="button"
                onClick={() =>
                  onUpdateFarm(activeFarm.id, { thresholdMode: 'auto_age_curve' })
                }
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  activeMode === 'auto_age_curve'
                    ? 'bg-[#14532D] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Auto (Flock-Age Curve)
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateFarm(activeFarm.id, { thresholdMode: 'manual_override' })
                }
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  activeMode === 'manual_override'
                    ? 'bg-[#14532D] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Manual Override Thresholds
              </button>
            </div>
            <span className="text-[11px] font-mono text-slate-600 tabular-nums">
              Effective limits: &lt;{effectiveTh.minTempWarningC}°C cold · &gt;{effectiveTh.maxTempWarningC}°C warn · &gt;{effectiveTh.criticalTempC}°C crit · &gt;{effectiveTh.maxHumidityWarningPct}% RH
            </span>
          </div>
        </div>

        <div className={`grid grid-cols-1 md:grid-cols-2 gap-6 ${activeMode === 'auto_age_curve' ? 'opacity-65' : ''}`}>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="th-temp-min" className="font-medium text-slate-800">
                Min Cold Temperature Warning
              </label>
              <span className="font-mono font-semibold text-sky-700 tabular-nums">
                &lt;{(th.minTempWarningC ?? 22).toFixed(1)}°C
              </span>
            </div>
            <input
              id="th-temp-min"
              type="range"
              min={14}
              max={34}
              step={0.5}
              disabled={activeMode === 'auto_age_curve'}
              value={effectiveTh.minTempWarningC ?? 22}
              onChange={(e) => {
                const nextMin = Number(e.target.value);
                onUpdateThresholds(activeFarm.id, {
                  ...th,
                  minTempWarningC: Math.min(nextMin, th.maxTempWarningC - 1),
                });
              }}
              className="w-full accent-sky-600 disabled:cursor-not-allowed"
            />
            <p className="text-[11px] text-slate-500">
              Combined with huddling on CAM-01 to trigger High-Confidence Cold Stress warnings.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="th-temp-warn" className="font-medium text-slate-800">
                Max Temperature Warning
              </label>
              <span className="font-mono font-semibold text-amber-700 tabular-nums">
                &gt;{th.maxTempWarningC.toFixed(1)}°C
              </span>
            </div>
            <input
              id="th-temp-warn"
              type="range"
              min={22}
              max={36}
              step={0.5}
              disabled={activeMode === 'auto_age_curve'}
              value={effectiveTh.maxTempWarningC}
              onChange={(e) => {
                const nextWarn = Number(e.target.value);
                onUpdateThresholds(activeFarm.id, {
                  ...th,
                  maxTempWarningC: nextWarn,
                  criticalTempC: Math.max(th.criticalTempC, nextWarn + 1),
                });
              }}
              className="w-full accent-amber-600 disabled:cursor-not-allowed"
            />
            <p className="text-[11px] text-slate-500">
              Triggers Warning alert when a real reading strictly exceeds this temperature.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="th-temp-crit" className="font-medium text-slate-800">
                Critical Temperature Limit
              </label>
              <span className="font-mono font-semibold text-red-600 tabular-nums">
                &gt;{th.criticalTempC.toFixed(1)}°C
              </span>
            </div>
            <input
              id="th-temp-crit"
              type="range"
              min={26}
              max={40}
              step={0.5}
              disabled={activeMode === 'auto_age_curve'}
              value={effectiveTh.criticalTempC}
              onChange={(e) => {
                const nextCrit = Number(e.target.value);
                onUpdateThresholds(activeFarm.id, {
                  ...th,
                  criticalTempC: Math.max(nextCrit, th.maxTempWarningC + 0.5),
                });
              }}
              className="w-full accent-red-600 disabled:cursor-not-allowed"
            />
            <p className="text-[11px] text-slate-500">
              Triggers Critical alert requiring immediate ventilation inspection.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="th-humidity" className="font-medium text-slate-800">
                Max Humidity Warning
              </label>
              <span className="font-mono font-semibold text-blue-700 tabular-nums">
                &gt;{th.maxHumidityWarningPct}% RH
              </span>
            </div>
            <input
              id="th-humidity"
              type="range"
              min={50}
              max={85}
              step={1}
              disabled={activeMode === 'auto_age_curve'}
              value={effectiveTh.maxHumidityWarningPct}
              onChange={(e) =>
                onUpdateThresholds(activeFarm.id, {
                  ...th,
                  maxHumidityWarningPct: Number(e.target.value),
                })
              }
              className="w-full accent-blue-600 disabled:cursor-not-allowed"
            />
            <p className="text-[11px] text-slate-500">
              Flags condensation and wet-litter risk when humidity strictly exceeds this limit.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="th-cooldown" className="font-medium text-slate-800">
                Alert Cooldown Window
              </label>
              <span className="font-mono font-semibold text-slate-700 tabular-nums">
                {th.alertCooldownMinutes ?? 5} min
              </span>
            </div>
            <input
              id="th-cooldown"
              type="range"
              min={1}
              max={30}
              step={1}
              value={th.alertCooldownMinutes ?? 5}
              onChange={(e) =>
                onUpdateThresholds(activeFarm.id, {
                  ...th,
                  alertCooldownMinutes: Number(e.target.value),
                })
              }
              className="w-full accent-[#14532D]"
            />
            <p className="text-[11px] text-slate-500">
              Deduplicates repeated alerts for the same farm and category inside the cooldown window.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="th-deadband" className="font-medium text-slate-800">
                Recovery Deadband (Hysteresis)
              </label>
              <span className="font-mono font-semibold text-slate-700 tabular-nums">
                {(th.recoveryDeadbandC ?? 1.0).toFixed(1)}°C
              </span>
            </div>
            <input
              id="th-deadband"
              type="range"
              min={0}
              max={3}
              step={0.5}
              value={th.recoveryDeadbandC ?? 1.0}
              onChange={(e) =>
                onUpdateThresholds(activeFarm.id, {
                  ...th,
                  recoveryDeadbandC: Number(e.target.value),
                })
              }
              className="w-full accent-[#14532D]"
            />
            <p className="text-[11px] text-slate-500">
              Requires temperature to return inside limits by this margin before auto-resolving thermal alerts.
            </p>
          </div>

          <div className="space-y-2 md:col-span-2">
            <span className="block text-sm font-medium text-slate-800">
              Behavioural &amp; Sensor-Fault Rules
            </span>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 space-y-1">
              <p>
                <strong className="font-medium text-slate-800">Zone clustering:</strong> Flags when more than 65% of detected birds occupy one column (min 3 birds).
              </p>
              <p>
                <strong className="font-medium text-slate-800">Low activity &amp; dark cycle:</strong> Flags low activity during Lights On; suppresses false lethargy warnings during Lights Off (resting).
              </p>
              <p>
                <strong className="font-medium text-slate-800">Sensor fault gate:</strong> Quarantines NaN, out-of-range, and 5-identical frozen readings as Sensor Fault / Offline.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Evaluation Harness & Notification Channels Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#14532D]" />
            <h3 className="text-base font-semibold text-slate-900">
              Count Verification &amp; Evaluation Harness
            </h3>
          </div>
          <p className="text-xs text-slate-500">
            Verify any snapshot count inside Live CCTV Monitoring to compute live accuracy metrics against ground-truth counts.
          </p>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] text-slate-500">MAE</p>
              <p className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
                {evalMetrics.mae !== null ? `${evalMetrics.mae.toFixed(1)}` : '—'}
              </p>
              <p className="text-[10px] text-slate-400">birds</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] text-slate-500">MAPE</p>
              <p className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
                {evalMetrics.mapePct !== null ? `${evalMetrics.mapePct.toFixed(1)}%` : '—'}
              </p>
              <p className="text-[10px] text-slate-400">mean abs % err</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] text-slate-500">Verified Frames</p>
              <p className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
                {evalMetrics.verifiedCount}
              </p>
              <p className="text-[10px] text-slate-400">ground-truth</p>
            </div>
          </div>
          {evalMetrics.withinThreeBirdsPct !== null && (
            <p className="text-[11px] text-emerald-800 font-medium tabular-nums">
              {evalMetrics.withinThreeBirdsPct.toFixed(0)}% of verified frames are within ±3 birds of manual count.
            </p>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#14532D]" />
            <h3 className="text-base font-semibold text-slate-900">Notification Channels</h3>
          </div>
          <p className="text-xs text-slate-500">
            Designed for low-bandwidth farm operations with offline-first caching and webhook-ready alerting.
          </p>
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
              <span className="font-medium text-emerald-950">Web Dashboard Alerts</span>
              <span className="font-semibold text-emerald-700">Active</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <span className="font-medium text-slate-700">SMS / WhatsApp Webhook</span>
              <span className="font-medium text-slate-500">Architecture Ready</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <span className="font-medium text-slate-700">Offline Local Queue</span>
              <span className="font-medium text-slate-600">Enabled</span>
            </div>
          </div>
        </section>
      </div>

      {/* Farm CRUD & Accounts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Poultry Houses / Farms */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#14532D]" />
              <h3 className="text-base font-semibold text-slate-900">Poultry Houses</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowNewFarm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#14532D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#166534] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add House</span>
            </button>
          </div>

          {showNewFarm && (
            <form
              onSubmit={handleCreateFarmSubmit}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={newFarmName}
                  onChange={(e) => setNewFarmName(e.target.value)}
                  placeholder="House name (e.g. Broiler House A)"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={newFarmLoc}
                  onChange={(e) => setNewFarmLoc(e.target.value)}
                  placeholder="Location / wing"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  value={newFarmType}
                  onChange={(e) => setNewFarmType(e.target.value as Farm['flockType'])}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="Broiler">Broiler</option>
                  <option value="Layer">Layer</option>
                  <option value="Pullet">Pullet</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={100}
                    value={newFarmSize}
                    onChange={(e) => setNewFarmSize(Number(e.target.value))}
                    placeholder="Flock size"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                  />
                  <input
                    type="number"
                    min={1}
                    value={newFarmAge}
                    onChange={(e) => setNewFarmAge(Number(e.target.value))}
                    placeholder="Age (days)"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="rounded-lg bg-[#14532D] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  Save House
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewFarm(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-100">
            {farms.map((farm) => {
              const isActive = farm.id === activeFarm.id;
              return (
                <div
                  key={farm.id}
                  className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSwitchFarm(farm.id)}
                        className="text-sm font-semibold text-slate-900 hover:text-[#14532D] cursor-pointer truncate"
                      >
                        {farm.name}
                      </button>
                      {isActive && (
                        <span className="text-[11px] font-medium text-green-700">Active</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {farm.location} · {farm.flockType} · {farm.flockSize.toLocaleString()} birds · Day {farm.flockAgeDays}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateFarm(farm.id, { flockAgeDays: farm.flockAgeDays + 1 })
                      }
                      className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                      title="Increment flock age by 1 day"
                    >
                      +1 day
                    </button>
                    {farms.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteFarm(farm.id)}
                        aria-label={`Delete ${farm.name}`}
                        className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Farmer Account Switcher & Auth */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#14532D]" />
              <h3 className="text-base font-semibold text-slate-900">Farmer Accounts</h3>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-red-600 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{activeUser.name}</p>
              <p className="text-[11px] text-slate-500 truncate">
                {activeUser.email} · {activeUser.role}
              </p>
            </div>
            {users.length > 1 && (
              <select
                aria-label="Switch farmer account"
                value={activeUser.id}
                onChange={(e) => onSwitchUser(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 max-w-[160px]"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="pt-1">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-3 w-fit">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setAuthError(null);
                }}
                className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  authMode === 'signup' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" /> New Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError(null);
                }}
                className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  authMode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" /> Sign In
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-2.5">
              {authMode === 'signup' && (
                <input
                  type="text"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="Full name"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              )}
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="Email address"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="password"
                required
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              {authError && <p className="text-xs text-red-600">{authError}</p>}
              <button
                type="submit"
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                {authMode === 'signup' ? 'Create Isolated Workspace' : 'Sign In'}
              </button>
            </form>
            <p className="text-[11px] text-slate-500 mt-2">
              Each farmer account isolates its own poultry houses, sensor logs, vision analyses, alerts, and AI threads in local storage.
            </p>
          </div>
        </section>
      </div>

      {/* Monitoring History & Export */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Export & History · {activeFarm.name}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {readings.length} reading{readings.length === 1 ? '' : 's'} · {analyses.length} vision scan{analyses.length === 1 ? '' : 's'} · {alerts.length} alert{alerts.length === 1 ? '' : 's'} stored locally.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Farm Data (JSON)</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Farm Data (CSV)</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[300px] overflow-y-auto">
          {combinedHistory.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No records yet for {activeFarm.name}. Upload poultry footage or log environmental readings to populate history.
            </p>
          ) : (
            combinedHistory.map((ev) => (
              <div
                key={ev.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium text-slate-900">{ev.title}</span>
                  <span aria-hidden="true" className="mx-1.5 text-slate-300">
                    ·
                  </span>
                  <span className="text-slate-500">{ev.kind}</span>
                  <p className="text-[11px] text-slate-600 mt-0.5 truncate">{ev.detail}</p>
                </div>
                <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap tabular-nums shrink-0">
                  {formatDateTime(ev.timestamp)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
