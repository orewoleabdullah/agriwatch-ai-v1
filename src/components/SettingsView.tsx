import React, { useEffect, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Cloud,
  Download,
  HardDrive,
  LogIn,
  LogOut,
  Plus,
  RotateCcw,
  Settings2,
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
import type { StorageBackendMode } from '../lib/storage';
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
import { HardwareSetupCard } from './HardwareSetupCard';
import { WhatsAppSettingsCard } from './WhatsAppSettingsCard';

interface SettingsViewProps {
  activeUser: User;
  users: User[];
  farms: Farm[];
  activeFarm: Farm;
  readings: SensorReading[];
  analyses: VisionAnalysis[];
  alerts: AlertItem[];
  storageMode?: StorageBackendMode;
  whatsappConfigured?: boolean;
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
        | 'name'
        | 'location'
        | 'flockType'
        | 'flockSize'
        | 'flockAgeDays'
        | 'thresholdMode'
        | 'lightState'
        | 'whatsappEnabled'
        | 'whatsappNumber'
        | 'whatsappMinSeverity'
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
  storageMode = 'local_demo',
  whatsappConfigured = false,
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
  // Card 1: Simple Farm Details form state
  const [farmNameInput, setFarmNameInput] = useState(activeFarm.name);
  const [birdAgeInput, setBirdAgeInput] = useState(String(activeFarm.flockAgeDays));
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setFarmNameInput(activeFarm.name);
    setBirdAgeInput(String(activeFarm.flockAgeDays));
  }, [activeFarm.id, activeFarm.name, activeFarm.flockAgeDays]);

  // Card 3: Collapsed "For Technicians / Hardware" section (collapsed by default)
  const [techOpen, setTechOpen] = useState(false);

  // Advanced account form state (inside collapsed tech section)
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('signup');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  // Farm CRUD state (inside collapsed tech section)
  const [showNewFarm, setShowNewFarm] = useState(false);
  const [newFarmName, setNewFarmName] = useState('');
  const [newFarmLoc, setNewFarmLoc] = useState('');
  const [newFarmType, setNewFarmType] = useState<Farm['flockType']>('Broiler');
  const [newFarmSize, setNewFarmSize] = useState(5000);
  const [newFarmAge, setNewFarmAge] = useState(14);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const handleSaveFarmDetails = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = farmNameInput.trim() || activeFarm.name;
    const clampedAge = Math.max(1, Math.min(56, Math.round(Number(birdAgeInput) || activeFarm.flockAgeDays)));
    onUpdateFarm(activeFarm.id, {
      name: trimmedName,
      flockAgeDays: clampedAge,
    });
    setBirdAgeInput(String(clampedAge));
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
  };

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
  const isCloudSaved = storageMode === 'supabase';

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* ================================================================= */}
      {/* CARD 1: My Farm Details                                           */}
      {/* ================================================================= */}
      <section className="rounded-3xl border border-gray-200 bg-white p-5 sm:p-7 shadow-[0_2px_12px_rgba(11,43,24,0.03)] space-y-5">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#0B2B18]">My Farm Details</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Keep your farm name and bird age up to date so warnings stay right for your birds.
          </p>
        </div>

        <form onSubmit={handleSaveFarmDetails} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="simple-farm-name" className="block text-sm font-semibold text-[#0B2B18]">
              Farm Name
            </label>
            <input
              id="simple-farm-name"
              type="text"
              required
              value={farmNameInput}
              onChange={(e) => setFarmNameInput(e.target.value)}
              placeholder="e.g. House A"
              className="w-full rounded-2xl border border-gray-300 bg-[#F8FAF9] px-4 py-3 text-base text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/30"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="simple-bird-age" className="block text-sm font-semibold text-[#0B2B18]">
              Bird Age (days)
            </label>
            <input
              id="simple-bird-age"
              type="number"
              inputMode="numeric"
              min={1}
              max={56}
              required
              value={birdAgeInput}
              onChange={(e) => setBirdAgeInput(e.target.value)}
              className="w-full sm:w-44 rounded-2xl border border-gray-300 bg-[#F8FAF9] px-4 py-3 text-base font-mono text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/30 tabular-nums"
            />
            <p className="text-xs text-gray-500">
              Best room heat right now: {activeCurve.comfortMinC}–{activeCurve.comfortMaxC}°C ({activeCurve.weekLabel}).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[#14532D] hover:bg-[#0B2B18] active:scale-[0.98] px-6 py-3 text-sm font-semibold text-white cursor-pointer transition-all"
            >
              <Check className="w-4 h-4" />
              <span>Save Changes</span>
            </button>
            {savedNotice && (
              <span role="status" className="text-sm font-semibold text-[#15803D]">
                Saved!
              </span>
            )}
          </div>
        </form>
      </section>

      {/* ================================================================= */}
      {/* CARD 2: Account & Saving                                          */}
      {/* ================================================================= */}
      <section className="rounded-3xl border border-gray-200 bg-white p-5 sm:p-7 shadow-[0_2px_12px_rgba(11,43,24,0.03)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-[#0B2B18]">Account &amp; Saving</h2>
            <p className="text-sm text-gray-500 mt-0.5">
              Signed in as <strong className="text-[#0B2B18]">{activeUser.name}</strong>
              {activeUser.email ? ` (${activeUser.email})` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-gray-300 bg-white hover:bg-gray-50 px-5 py-2.5 text-sm font-semibold text-[#0B2B18] cursor-pointer whitespace-nowrap self-start sm:self-auto transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>

        <div
          className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs sm:text-sm font-semibold ${
            isCloudSaved
              ? 'border-emerald-200 bg-[#EDF7F0] text-[#14532D]'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          {isCloudSaved ? (
            <Cloud className="w-4 h-4 shrink-0" />
          ) : (
            <HardDrive className="w-4 h-4 shrink-0" />
          )}
          <span>
            {isCloudSaved
              ? 'Saved online across phones'
              : 'Trying locally — sign up to save'}
          </span>
        </div>
      </section>

      {/* ================================================================= */}
      {/* CARD 3: Optional Extras (Collapsed by default)                    */}
      {/* ================================================================= */}
      <section className="rounded-3xl border border-gray-200 bg-white shadow-[0_2px_12px_rgba(11,43,24,0.03)] overflow-hidden">
        <button
          type="button"
          onClick={() => setTechOpen((v) => !v)}
          aria-expanded={techOpen}
          className="w-full px-5 sm:px-7 py-5 flex items-center justify-between gap-4 text-left hover:bg-[#F8FAF9] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-[#F3F7F4] border border-gray-200 flex items-center justify-center shrink-0">
              <Settings2 className="w-5 h-5 text-[#14532D]" />
            </span>
            <div className="min-w-0">
              <p className="font-display text-base sm:text-lg font-bold text-[#0B2B18]">
                For Technicians / Hardware
              </p>
              <p className="text-xs sm:text-sm text-gray-500">
                Sensor setup (ESP32), export my records (CSV/JSON), WhatsApp alerts, and advanced limits.
              </p>
            </div>
          </div>
          {techOpen ? (
            <ChevronUp className="w-5 h-5 text-gray-500 shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-gray-500 shrink-0" />
          )}
        </button>

        {techOpen && (
          <div className="px-5 sm:px-7 pb-7 pt-2 space-y-6 border-t border-gray-100">
            {/* Hardware Sensor Setup (ESP32) */}
            <HardwareSetupCard farm={activeFarm} />

            {/* Export My Records (CSV/JSON) */}
            <div className="rounded-2xl border border-gray-200 bg-white p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Export My Records · {activeFarm.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {readings.length} reading{readings.length === 1 ? '' : 's'} · {analyses.length} photo scan{analyses.length === 1 ? '' : 's'} · {alerts.length} alert{alerts.length === 1 ? '' : 's'}.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export JSON</span>
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-100 max-h-[260px] overflow-y-auto">
                {combinedHistory.length === 0 ? (
                  <p className="py-5 text-center text-xs text-slate-500">
                    No records yet for {activeFarm.name}.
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
            </div>

            {/* WhatsApp Alert Settings */}
            <WhatsAppSettingsCard
              farm={activeFarm}
              whatsappConfigured={whatsappConfigured}
              onUpdateFarm={onUpdateFarm}
            />

            {/* Advanced Threshold Rules */}
            <div className="rounded-2xl border border-gray-200 bg-white p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Advanced Alert Limits · {activeFarm.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Auto curve follows bird age. Switch to manual override to set custom numbers.
                  </p>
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
                      Clear all data for {activeFarm.name}?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onResetFarmData(activeFarm.id);
                        setConfirmingReset(false);
                      }}
                      className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingReset(false)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => onUpdateFarm(activeFarm.id, { thresholdMode: 'auto_age_curve' })}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      activeMode === 'auto_age_curve' ? 'bg-[#14532D] text-white' : 'text-slate-600'
                    }`}
                  >
                    Auto (Age Curve)
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateFarm(activeFarm.id, { thresholdMode: 'manual_override' })}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      activeMode === 'manual_override' ? 'bg-[#14532D] text-white' : 'text-slate-600'
                    }`}
                  >
                    Manual Override
                  </button>
                </div>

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
                      : 'border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  {isLightsOff ? 'Lights Off (Resting)' : 'Lights On'}
                </button>
              </div>

              <div className={`grid grid-cols-1 md:grid-cols-2 gap-5 ${activeMode === 'auto_age_curve' ? 'opacity-65' : ''}`}>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <label htmlFor="th-temp-min">Min Cold Limit</label>
                    <span className="font-mono text-sky-700 tabular-nums">&lt;{(effectiveTh.minTempWarningC ?? 22).toFixed(1)}°C</span>
                  </div>
                  <input
                    id="th-temp-min"
                    type="range"
                    min={14}
                    max={34}
                    step={0.5}
                    disabled={activeMode === 'auto_age_curve'}
                    value={effectiveTh.minTempWarningC ?? 22}
                    onChange={(e) =>
                      onUpdateThresholds(activeFarm.id, {
                        ...th,
                        minTempWarningC: Math.min(Number(e.target.value), th.maxTempWarningC - 1),
                      })
                    }
                    className="w-full accent-sky-600 disabled:cursor-not-allowed"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <label htmlFor="th-temp-warn">Heat Warning Limit</label>
                    <span className="font-mono text-amber-700 tabular-nums">&gt;{effectiveTh.maxTempWarningC.toFixed(1)}°C</span>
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
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <label htmlFor="th-temp-crit">Critical Heat Limit</label>
                    <span className="font-mono text-red-600 tabular-nums">&gt;{effectiveTh.criticalTempC.toFixed(1)}°C</span>
                  </div>
                  <input
                    id="th-temp-crit"
                    type="range"
                    min={26}
                    max={40}
                    step={0.5}
                    disabled={activeMode === 'auto_age_curve'}
                    value={effectiveTh.criticalTempC}
                    onChange={(e) =>
                      onUpdateThresholds(activeFarm.id, {
                        ...th,
                        criticalTempC: Math.max(Number(e.target.value), th.maxTempWarningC + 0.5),
                      })
                    }
                    className="w-full accent-red-600 disabled:cursor-not-allowed"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <label htmlFor="th-humidity">Max Air Moisture</label>
                    <span className="font-mono text-blue-700 tabular-nums">&gt;{effectiveTh.maxHumidityWarningPct}%</span>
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
                </div>
              </div>
            </div>

            {/* Multiple Poultry Houses & Count Verification */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Building2 className="w-4 h-4 text-[#14532D]" />
                    Poultry Houses
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowNewFarm((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-full bg-[#14532D] px-3 py-1 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                </div>

                {showNewFarm && (
                  <form onSubmit={handleCreateFarmSubmit} className="space-y-2 rounded-lg bg-slate-50 p-3 border border-slate-200">
                    <input
                      type="text"
                      required
                      value={newFarmName}
                      onChange={(e) => setNewFarmName(e.target.value)}
                      placeholder="House name"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={newFarmLoc}
                      onChange={(e) => setNewFarmLoc(e.target.value)}
                      placeholder="Location"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <select
                        value={newFarmType}
                        onChange={(e) => setNewFarmType(e.target.value as Farm['flockType'])}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="Broiler">Broiler</option>
                        <option value="Layer">Layer</option>
                        <option value="Pullet">Pullet</option>
                      </select>
                      <input
                        type="number"
                        min={100}
                        value={newFarmSize}
                        onChange={(e) => setNewFarmSize(Number(e.target.value))}
                        placeholder="Birds"
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      />
                      <input
                        type="number"
                        min={1}
                        value={newFarmAge}
                        onChange={(e) => setNewFarmAge(Number(e.target.value))}
                        placeholder="Days"
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button type="submit" className="rounded-full bg-[#14532D] px-3 py-1 text-xs font-medium text-white cursor-pointer">Save</button>
                      <button type="button" onClick={() => setShowNewFarm(false)} className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 cursor-pointer">Cancel</button>
                    </div>
                  </form>
                )}

                <div className="divide-y divide-slate-100">
                  {farms.map((farm) => (
                    <div key={farm.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => onSwitchFarm(farm.id)}
                        className="text-left font-medium text-slate-900 hover:text-[#14532D] truncate cursor-pointer"
                      >
                        {farm.name} <span className="text-slate-400">· Day {farm.flockAgeDays}</span>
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
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <ClipboardCheck className="w-4 h-4 text-[#14532D]" />
                  <span>Count Accuracy Metrics</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                    <p className="text-[10px] text-slate-500">MAE</p>
                    <p className="font-mono text-sm font-semibold tabular-nums">
                      {evalMetrics.mae !== null ? evalMetrics.mae.toFixed(1) : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                    <p className="text-[10px] text-slate-500">MAPE</p>
                    <p className="font-mono text-sm font-semibold tabular-nums">
                      {evalMetrics.mapePct !== null ? `${evalMetrics.mapePct.toFixed(1)}%` : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                    <p className="text-[10px] text-slate-500">Verified</p>
                    <p className="font-mono text-sm font-semibold tabular-nums">
                      {evalMetrics.verifiedCount}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-500 pt-1">
                  <Bell className="w-3.5 h-3.5 text-[#14532D]" />
                  <span>Local offline queue &amp; web alerts active.</span>
                </div>
              </div>
            </div>

            {/* Local Workspace Switcher */}
            {storageMode !== 'supabase' && (
              <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Users className="w-4 h-4 text-[#14532D]" />
                    Local Workspaces
                  </span>
                  {users.length > 1 && (
                    <select
                      aria-label="Switch farmer account"
                      value={activeUser.id}
                      onChange={(e) => onSwitchUser(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    >
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signup');
                      setAuthError(null);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      authMode === 'signup' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" /> New
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setAuthError(null);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      authMode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    <LogIn className="w-3.5 h-3.5" /> Sign In
                  </button>
                </div>
                <form onSubmit={handleAuthSubmit} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {authMode === 'signup' && (
                    <input
                      type="text"
                      required
                      value={authName}
                      onChange={(e) => setAuthName(e.target.value)}
                      placeholder="Full name"
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                  )}
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="Email address"
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <input
                    type="password"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Password"
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    {authMode === 'signup' ? 'Create' : 'Sign In'}
                  </button>
                </form>
                {authError && <p className="text-xs text-red-600">{authError}</p>}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
