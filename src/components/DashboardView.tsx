import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Droplets,
  Mic,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Thermometer,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  AlertItem,
  AnalysisStatus,
  AppPage,
  CorrelationInsight,
  Farm,
  ImageQualityMetrics,
  LightState,
  SensorReading,
  StreamSourceKind,
  UploadedMediaMeta,
  VisionAnalysis,
} from '../types';
import {
  activityLabel,
  behaviorPatternLabel,
  behaviorSignalLabel,
  countReliabilityLabel,
  formatDateTime,
  formatRelativeTime,
  occlusionLevelLabel,
  rangeDiffersSignificantly,
  readingSourceLabel,
} from '../lib/rules';
import { resolveEffectiveThresholds, sensorHealthLabel } from '../lib/domainPhysics';
import {
  formatFarmerBirdsSummary,
  getFarmerStatusSummary,
  plainSourceLabel,
  simplifyAlertForFarmer,
  type ViewMode,
} from '../lib/farmerCopy';
import { validateManualReadingInput } from '../lib/authBearer';
import { TelemetryChart } from './TelemetryChart';
import { LiveCameraViewport } from './LiveCameraViewport';
import { CorrelationCard } from './CorrelationCard';
import { InteractiveEmeraldSurface } from './InteractiveEmeraldSurface';

interface DashboardViewProps {
  farm: Farm;
  readings: SensorReading[];
  latestReading?: SensorReading;
  latestAnalysis?: VisionAnalysis;
  recentAnalyses: VisionAnalysis[];
  correlationInsight: CorrelationInsight;
  activeAlerts: AlertItem[];
  allAlerts: AlertItem[];
  geminiConfigured: boolean;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  // Shared live CCTV stream controls
  streamSource: StreamSourceKind | null;
  streamUrl: string | null;
  streamLabel: string;
  uploadedMedia: UploadedMediaMeta | null;
  webcamStream: MediaStream | null;
  monitoringActive: boolean;
  captureIntervalSec: number;
  secondsToNextCapture: number;
  inspecting: boolean;
  analysisStatus: AnalysisStatus;
  rateLimitCooldownSec: number;
  cameraError: string | null;
  imageQualityWarning?: ImageQualityMetrics | null;
  onUploadVideoLoop: (file: File) => void;
  onStartWebcam: () => void;
  onStopStream: () => void;
  onToggleMonitoring: () => void;
  onChangeInterval: (sec: number) => void;
  onInspectNow: () => void;
  onDismissCameraError: () => void;
  onBindVideoElement: (el: HTMLVideoElement | null) => void;
  onMediaMetadataReady?: (patch: Partial<UploadedMediaMeta>) => void;
  onMediaError?: (message: string) => void;
  // Quick actions
  onNavigate: (page: AppPage) => void;
  onOpenVoiceHelper: () => void;
  onAddManualReading: (input: {
    temperature: number | null;
    humidity: number | null;
    nh3Ppm?: number | null;
    lightState?: LightState;
    timestamp: string;
    note?: string;
    source?: SensorReading['source'];
  }) => void;
  onExplainAlertWithAI: (alert: AlertItem) => void;
  onInspectAnalysis: (analysisId: string) => void;
  onLoadSampleDemoData?: () => void;
}

export function DashboardView({
  farm,
  readings,
  latestReading,
  latestAnalysis,
  recentAnalyses,
  correlationInsight,
  activeAlerts,
  allAlerts,
  geminiConfigured,
  viewMode,
  onChangeViewMode,
  streamSource,
  streamUrl,
  streamLabel,
  uploadedMedia,
  webcamStream,
  monitoringActive,
  captureIntervalSec,
  secondsToNextCapture,
  inspecting,
  analysisStatus,
  rateLimitCooldownSec,
  cameraError,
  imageQualityWarning = null,
  onUploadVideoLoop,
  onStartWebcam,
  onStopStream,
  onToggleMonitoring,
  onChangeInterval,
  onInspectNow,
  onDismissCameraError,
  onBindVideoElement,
  onMediaMetadataReady,
  onMediaError,
  onNavigate,
  onOpenVoiceHelper,
  onAddManualReading,
  onExplainAlertWithAI,
  onInspectAnalysis,
  onLoadSampleDemoData,
}: DashboardViewProps) {
  const [quickTempOpen, setQuickTempOpen] = useState(false);
  const [quickTempVal, setQuickTempVal] = useState('');
  const [quickHumVal, setQuickHumVal] = useState('');
  const [quickTempError, setQuickTempError] = useState<string | null>(null);
  const [showInlineTechPreview, setShowInlineTechPreview] = useState(false);

  const effectiveThresholds = resolveEffectiveThresholds(farm);
  const minTemp = effectiveThresholds.minTempWarningC ?? 22;
  const latestIsFault = Boolean(
    latestReading &&
      (latestReading.temperature === null ||
        latestReading.humidity === null ||
        !Number.isFinite(latestReading.temperature) ||
        !Number.isFinite(latestReading.humidity) ||
        (latestReading.sensorHealth && latestReading.sensorHealth !== 'ok'))
  );
  const tempStatus = latestReading
    ? latestIsFault
      ? 'fault'
      : latestReading.temperature! > effectiveThresholds.criticalTempC
      ? 'critical'
      : latestReading.temperature! > effectiveThresholds.maxTempWarningC ||
        latestReading.temperature! < minTemp
      ? 'warning'
      : 'normal'
    : 'normal';

  const humStatus = latestReading
    ? latestIsFault
      ? 'fault'
      : latestReading.humidity! > effectiveThresholds.maxHumidityWarningPct
      ? 'warning'
      : 'normal'
    : 'normal';

  const primarySignal = latestAnalysis?.no_poultry_in_frame
    ? 'No Poultry Detected'
    : latestAnalysis?.behavior_pattern
    ? behaviorPatternLabel(latestAnalysis.behavior_pattern)
    : latestAnalysis?.behavior_signals?.[0]
    ? behaviorSignalLabel(latestAnalysis.behavior_signals[0])
    : null;

  const activityFeed = [
    ...recentAnalyses.slice(0, 6).map((a) => ({
      id: `act_va_${a.id}`,
      timestamp: a.timestamp,
      title: `${a.cameraId ?? 'CAM-01'} snapshot: ${a.label}`,
      detail: a.no_poultry_in_frame
        ? 'No poultry detected in frame.'
        : `${a.average_chicken_count ?? a.total_detected_chickens} boxed${
            a.estimated_total_range &&
            (a.count_reliability === 'low' ||
              rangeDiffersSignificantly(
                a.estimated_total_range,
                Math.round(a.average_chicken_count ?? a.total_detected_chickens)
              ))
              ? ` (est. ${a.estimated_total_range})`
              : ''
          } · ${
            a.behavior_pattern
              ? behaviorPatternLabel(a.behavior_pattern)
              : behaviorSignalLabel(a.behavior_signals?.[0] ?? 'normal_active')
          } · Activity ${activityLabel(a.activity_level)}`,
      onClick: () => onInspectAnalysis(a.id),
    })),
    ...readings.slice(-6).map((r) => {
      const rFault =
        r.temperature === null ||
        r.humidity === null ||
        !Number.isFinite(r.temperature) ||
        !Number.isFinite(r.humidity) ||
        (r.sensorHealth && r.sensorHealth !== 'ok');
      return {
        id: `act_sr_${r.id}`,
        timestamp: r.timestamp,
        title: `Sensor update (${readingSourceLabel(r.source)})`,
        detail: rFault
          ? `Sensor Fault / Offline · ${sensorHealthLabel(r.sensorHealth)}`
          : `${r.temperature!.toFixed(1)}°C · ${r.humidity!.toFixed(0)}% RH · ${r.status}`,
        onClick: () => onNavigate('environment'),
      };
    }),
    ...allAlerts.slice(0, 6).map((al) => ({
      id: `act_al_${al.id}`,
      timestamp: al.createdAt,
      title: `${
        al.severity === 'critical'
          ? 'Critical'
          : al.severity === 'info'
          ? 'Info'
          : 'Warning'
      }: ${al.title}`,
      detail: `${al.confidenceLevel ? `${al.confidenceLevel} conf · ` : ''}${al.triggerValue}`,
      onClick: () => onNavigate('alerts'),
    })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 8);

  const sourcePillLabel = latestReading
    ? readingSourceLabel(latestReading.source).toUpperCase()
    : 'AWAITING READING';

  const heroStatusCopy = latestIsFault
    ? 'Sensor offline'
    : latestReading?.thiCategory
    ? latestReading.thiCategory
    : 'Standby';

  const farmerStatus = getFarmerStatusSummary(latestReading, farm, activeAlerts);
  const farmerBirds = formatFarmerBirdsSummary(latestAnalysis);
  const farmerSourceTag = plainSourceLabel(latestReading?.source);

  const handleQuickTempSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setQuickTempError(null);
    const validated = validateManualReadingInput({
      temperatureText: quickTempVal,
      humidityText: quickHumVal,
      lightState: farm.lightState ?? 'lights_on',
      timestampText: new Date().toISOString(),
      noteText: 'Saved from Home',
    });
    if (!validated.ok) {
      setQuickTempError('Please enter a heat number (0–60°C) and humidity (0–100%).');
      return;
    }
    onAddManualReading({
      temperature: validated.data.temperature,
      humidity: validated.data.humidity,
      lightState: farm.lightState ?? 'lights_on',
      timestamp: new Date().toISOString(),
      source: 'manual_entry',
      note: 'Saved from Home',
    });
    setQuickTempVal('');
    setQuickHumVal('');
    setQuickTempOpen(false);
  };

  if (viewMode === 'simple') {
    const heroIcon =
      farmerStatus.tone === 'critical' ? (
        <AlertTriangle className="w-9 h-9 sm:w-11 sm:h-11 text-white" strokeWidth={2.2} />
      ) : farmerStatus.tone === 'warning' ? (
        <AlertTriangle className="w-9 h-9 sm:w-11 sm:h-11 text-amber-950" strokeWidth={2.2} />
      ) : farmerStatus.tone === 'cold' ? (
        <Snowflake className="w-9 h-9 sm:w-11 sm:h-11 text-white" strokeWidth={2.2} />
      ) : farmerStatus.tone === 'fault' ? (
        <Thermometer className="w-9 h-9 sm:w-11 sm:h-11 text-slate-900" strokeWidth={2.2} />
      ) : (
        <CheckCircle2 className="w-9 h-9 sm:w-11 sm:h-11 text-white" strokeWidth={2.2} />
      );

    const statusInner = (
      <div className="p-5 sm:p-8 flex flex-col gap-4 sm:gap-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
          <div className="flex items-center justify-between sm:justify-start gap-3">
            <div
              className={`w-14 h-14 sm:w-20 sm:h-20 rounded-2xl sm:rounded-3xl flex items-center justify-center shrink-0 ${
                farmerStatus.tone === 'warning'
                  ? 'bg-amber-400/90 shadow-sm'
                  : farmerStatus.tone === 'fault'
                  ? 'bg-white/90 shadow-sm'
                  : 'bg-white/15 border border-white/25 backdrop-blur-sm'
              }`}
            >
              {heroIcon}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <p
              className={`text-xs sm:text-sm font-semibold truncate ${
                farmerStatus.tone === 'warning'
                  ? 'text-amber-100'
                  : farmerStatus.tone === 'fault'
                  ? 'text-slate-200'
                  : 'text-emerald-100'
              }`}
            >
              {farm.name}
            </p>
            <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] leading-[1.08] text-white mt-0.5">
              {farmerStatus.headline}
            </h2>
            <p
              className={`text-sm sm:text-base mt-1 leading-snug ${
                farmerStatus.tone === 'warning'
                  ? 'text-amber-50'
                  : farmerStatus.tone === 'fault'
                  ? 'text-slate-100'
                  : 'text-emerald-50/95'
              }`}
            >
              {farmerStatus.subtitle}
            </p>
          </div>

        </div>

        {/* Exactly 2 clean supporting numbers */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4 max-w-md">
          <div className="rounded-2xl bg-black/20 backdrop-blur-sm border border-white/15 px-4 py-3.5 sm:px-5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-white/80">
              <Thermometer className="w-4 h-4 shrink-0" />
              <span>Heat</span>
            </div>
            <p className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums mt-1 leading-none">
              {farmerStatus.heatText}
            </p>
          </div>
          <div className="rounded-2xl bg-black/20 backdrop-blur-sm border border-white/15 px-4 py-3.5 sm:px-5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-white/80">
              <Droplets className="w-4 h-4 shrink-0" />
              <span>Air Moisture</span>
            </div>
            <p className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums mt-1 leading-none">
              {farmerStatus.humidityText}
            </p>
          </div>
        </div>
      </div>
    );

    const statusToneClasses =
      farmerStatus.tone === 'critical'
        ? 'bg-gradient-to-br from-[#991B1B] via-[#B91C1C] to-[#7F1D1D] text-white'
        : farmerStatus.tone === 'warning'
        ? 'bg-gradient-to-br from-[#B45309] via-[#D97706] to-[#92400E] text-white'
        : farmerStatus.tone === 'cold'
        ? 'bg-gradient-to-br from-[#1D4ED8] via-[#2563EB] to-[#1E3A8A] text-white'
        : farmerStatus.tone === 'fault'
        ? 'bg-gradient-to-br from-[#475569] via-[#64748B] to-[#334155] text-white'
        : '';

    const activeActionAlerts = activeAlerts.filter((a) => a.status === 'active').slice(0, 2);

    return (
      <div className="space-y-5 sm:space-y-6 max-w-4xl mx-auto">
        {/* A. One Big 2-Second Status Hero Card */}
        {farmerStatus.tone === 'ok' || farmerStatus.tone === 'empty' ? (
          <InteractiveEmeraldSurface
            variant="card"
            subtle
            className="rounded-3xl text-white shadow-[0_14px_40px_-18px_rgba(11,43,24,0.45)]"
          >
            {statusInner}
          </InteractiveEmeraldSurface>
        ) : (
          <section
            aria-label="House status"
            className={`relative overflow-hidden rounded-3xl shadow-[0_14px_40px_-18px_rgba(15,23,42,0.38)] ${statusToneClasses}`}
          >
            <div
              className="pointer-events-none absolute inset-0 opacity-15"
              style={{
                backgroundImage: 'radial-gradient(rgba(255,255,255,0.65) 1px, transparent 1px)',
                backgroundSize: '14px 14px',
              }}
              aria-hidden="true"
            />
            <div className="relative">{statusInner}</div>
          </section>
        )}

        {/* B. 3 Giant Thumb-Friendly Action Buttons */}
        <section aria-label="Quick farm actions" className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <button
            type="button"
            onClick={() => onNavigate('monitoring')}
            className="min-h-[84px] sm:min-h-[108px] rounded-2xl bg-[#14532D] hover:bg-[#0B2B18] active:scale-[0.98] text-white px-5 py-4 flex sm:flex-col items-center sm:items-start justify-start sm:justify-between gap-4 sm:gap-2 shadow-[0_8px_24px_-12px_rgba(11,43,24,0.45)] transition-all cursor-pointer text-left"
          >
            <span className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <Camera className="w-6 h-6 text-white" />
            </span>
            <div>
              <p className="font-display text-lg font-bold leading-tight">Check Birds</p>
              <p className="text-xs text-emerald-100/90 mt-0.5">Take photo or upload</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setQuickTempError(null);
              setQuickTempOpen(true);
            }}
            className="min-h-[84px] sm:min-h-[108px] rounded-2xl bg-white hover:bg-[#F3F7F4] active:scale-[0.98] border border-gray-200 text-[#0B2B18] px-5 py-4 flex sm:flex-col items-center sm:items-start justify-start sm:justify-between gap-4 sm:gap-2 shadow-[0_2px_12px_rgba(11,43,24,0.04)] transition-all cursor-pointer text-left"
          >
            <span className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center shrink-0">
              <Thermometer className="w-6 h-6 text-amber-700" />
            </span>
            <div>
              <p className="font-display text-lg font-bold leading-tight">Add Heat</p>
              <p className="text-xs text-gray-500 mt-0.5">Save room heat &amp; moisture</p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenVoiceHelper}
            className="min-h-[84px] sm:min-h-[108px] rounded-2xl bg-white hover:bg-[#F3F7F4] active:scale-[0.98] border border-gray-200 text-[#0B2B18] px-5 py-4 flex sm:flex-col items-center sm:items-start justify-start sm:justify-between gap-4 sm:gap-2 shadow-[0_2px_12px_rgba(11,43,24,0.04)] transition-all cursor-pointer text-left"
          >
            <span className="w-12 h-12 rounded-2xl bg-[#EDF7F0] border border-emerald-200/80 flex items-center justify-center shrink-0">
              <Mic className="w-6 h-6 text-[#15803D]" />
            </span>
            <div>
              <p className="font-display text-lg font-bold leading-tight">Tap &amp; Speak</p>
              <p className="text-xs text-gray-500 mt-0.5">Ask Helper with voice</p>
            </div>
          </button>
        </section>

        {/* Simple Action Alerts (only when active) */}
        {activeActionAlerts.length > 0 && (
          <section aria-label="What to do now" className="space-y-2.5">
            {activeActionAlerts.map((alert) => {
              const simple = simplifyAlertForFarmer(alert);
              const toneBorder =
                simple.tone === 'critical'
                  ? 'border-red-200 bg-red-50/70'
                  : simple.tone === 'cold'
                  ? 'border-blue-200 bg-blue-50/70'
                  : 'border-amber-200 bg-amber-50/70';
              const toneBadge =
                simple.tone === 'critical'
                  ? 'bg-red-600 text-white'
                  : simple.tone === 'cold'
                  ? 'bg-blue-600 text-white'
                  : 'bg-amber-600 text-white';
              return (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => onNavigate('alerts')}
                  className={`w-full rounded-2xl border p-4 text-left flex items-center justify-between gap-3 hover:brightness-[0.98] transition-all cursor-pointer ${toneBorder}`}
                >
                  <div className="min-w-0 space-y-1">
                    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${toneBadge}`}>
                      {simple.badgeLabel}
                    </span>
                    <p className="font-display text-base font-bold text-[#0B2B18]">
                      {simple.headline}
                    </p>
                    <p className="text-xs sm:text-sm text-gray-700 leading-snug">
                      {simple.actionLine}
                    </p>
                  </div>
                  <ArrowRight className="w-5 h-5 text-gray-600 shrink-0" />
                </button>
              );
            })}
          </section>
        )}

        {/* C. Simple Birds Seen Card (Honest Empty State) */}
        <section
          aria-label="Birds seen"
          className="rounded-3xl border border-gray-200 bg-white p-5 sm:p-6 shadow-[0_2px_12px_rgba(11,43,24,0.03)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-14 h-14 rounded-2xl bg-[#F3F7F4] border border-emerald-100 flex items-center justify-center shrink-0">
              {farmerBirds.hasScan ? (
                <Users className="w-7 h-7 text-[#15803D]" />
              ) : (
                <Upload className="w-6 h-6 text-[#15803D]" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-gray-500">Birds Seen</p>
              <h3 className="font-display text-2xl font-bold text-[#0B2B18] mt-0.5">
                {farmerBirds.headline}
              </h3>
              <p className="text-sm text-gray-600 mt-1">{farmerBirds.detail}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('monitoring')}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full bg-[#14532D] hover:bg-[#0B2B18] text-white px-5 py-3 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[48px]"
          >
            <Camera className="w-4 h-4" />
            <span>{farmerBirds.hasScan ? 'Check Again' : 'Take / Upload Photo'}</span>
          </button>
        </section>

        {/* D. Collapsible Technical Details Toggle (For Judges & Power Users) */}
        <section className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
          <button
            type="button"
            aria-expanded={showInlineTechPreview}
            onClick={() => setShowInlineTechPreview((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAF9] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-gray-600">
              <SlidersHorizontal className="w-4 h-4 text-gray-500" />
              <span>Technical Details</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14532D]">
              <span>{showInlineTechPreview ? 'Hide' : 'Open'}</span>
              {showInlineTechPreview ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </span>
          </button>

          {showInlineTechPreview && (
            <div className="border-t border-gray-100 p-5 space-y-4 bg-[#F8FAF9]/60">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs text-gray-600 tabular-nums">
                  <p className="font-mono font-semibold text-[#0B2B18]">
                    {latestReading && !latestIsFault && latestReading.thi != null
                      ? `THI ${latestReading.thi.toFixed(1)} · ${latestReading.thiCategory ?? 'Comfortable'}`
                      : 'No valid THI reading yet'}
                  </p>
                  <p>
                    Day {farm.flockAgeDays} · Target {minTemp}–{effectiveThresholds.maxTempWarningC}°C · Max humidity {effectiveThresholds.maxHumidityWarningPct}%
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onChangeViewMode('technical')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#14532D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer"
                >
                  <span>Open Technical View</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <TelemetryChart readings={readings} thresholds={effectiveThresholds} height={220} />
            </div>
          )}
        </section>

        {/* Simple 2-Field Save Temperature Modal */}
        {quickTempOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quick-temp-modal-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B2B18]/45 backdrop-blur-[2px]"
          >
            <div className="w-full max-w-md rounded-3xl bg-white border border-gray-200 shadow-2xl p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3
                    id="quick-temp-modal-title"
                    className="font-display text-xl font-bold text-[#0B2B18]"
                  >
                    Save Temperature
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Write the numbers from your thermometer in {farm.name}.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setQuickTempOpen(false)}
                  className="p-2 -m-1 rounded-full text-gray-400 hover:text-[#0B2B18] hover:bg-gray-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleQuickTempSubmit} noValidate className="space-y-4">
                <div>
                  <label
                    htmlFor="quick-temp-input"
                    className="block text-sm font-semibold text-[#0B2B18] mb-1.5"
                  >
                    Temperature (°C)
                  </label>
                  <input
                    id="quick-temp-input"
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    required
                    autoFocus
                    value={quickTempVal}
                    onChange={(e) => {
                      setQuickTempVal(e.target.value);
                      if (quickTempError) setQuickTempError(null);
                    }}
                    placeholder="e.g. 28"
                    className="w-full rounded-2xl border border-gray-300 bg-[#F8FAF9] px-4 py-3.5 text-lg font-mono text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/30"
                  />
                </div>

                <div>
                  <label
                    htmlFor="quick-hum-input"
                    className="block text-sm font-semibold text-[#0B2B18] mb-1.5"
                  >
                    Humidity (%)
                  </label>
                  <input
                    id="quick-hum-input"
                    type="number"
                    inputMode="decimal"
                    step="1"
                    required
                    value={quickHumVal}
                    onChange={(e) => {
                      setQuickHumVal(e.target.value);
                      if (quickTempError) setQuickTempError(null);
                    }}
                    placeholder="e.g. 62"
                    className="w-full rounded-2xl border border-gray-300 bg-[#F8FAF9] px-4 py-3.5 text-lg font-mono text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/30"
                  />
                </div>

                {quickTempError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
                  >
                    {quickTempError}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <button
                    type="submit"
                    className="flex-1 rounded-full bg-[#14532D] hover:bg-[#0B2B18] text-white py-3.5 px-5 text-sm font-bold cursor-pointer transition-colors min-h-[50px]"
                  >
                    Save Temperature
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickTempOpen(false)}
                    className="rounded-full border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 py-3 px-5 text-sm font-semibold cursor-pointer min-h-[50px]"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gray-200 bg-white px-4 py-2.5 text-xs">
        <span className="font-semibold text-[#0B2B18]">
          Technical View — Full THI, camera fusion &amp; telemetry charts
        </span>
        <button
          type="button"
          onClick={() => onChangeViewMode('simple')}
          className="rounded-full border border-emerald-200 bg-[#EDF7F0] px-3 py-1 font-semibold text-[#14532D] hover:bg-emerald-100 cursor-pointer transition-colors"
        >
          Switch to Simple View
        </button>
      </div>
      {/* OVERVIEW HERO BANNER: Subtle Mouse-Reactive Halftone Emerald Summary */}
      <InteractiveEmeraldSurface
        variant="card"
        subtle
        className="rounded-3xl text-white shadow-[0_12px_36px_-18px_rgba(11,43,24,0.45)]"
      >
        <div className="px-5 py-5 sm:px-8 sm:py-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 backdrop-blur-sm border border-white/20 px-2.5 py-0.5 text-[11px] font-mono font-semibold uppercase tracking-wide text-emerald-50 whitespace-nowrap">
                {sourcePillLabel}
              </span>
              <span className="font-mono text-xs text-emerald-100/90 tabular-nums">
                Day {farm.flockAgeDays} · {farm.flockType}
              </span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl lg:text-[26px] font-bold tracking-[-0.025em] leading-[1.18] text-white">
              {farm.name}
            </h2>
            <p className="font-serif-editorial italic text-xl sm:text-2xl leading-none text-emerald-100">
              {heroStatusCopy}
            </p>
            <p className="text-xs sm:text-sm text-emerald-50/85 tabular-nums pt-0.5">
              Comfort band {minTemp}–{effectiveThresholds.maxTempWarningC}°C · Critical &gt;{effectiveThresholds.criticalTempC}°C · Max humidity {effectiveThresholds.maxHumidityWarningPct}% RH
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:gap-6 shrink-0 w-full lg:w-auto">
            <div className="w-full sm:w-auto flex items-center justify-between sm:justify-start gap-4 bg-[#0B2B18]/45 backdrop-blur-sm border border-white/15 rounded-2xl px-4 py-3 sm:px-5">
              <div>
                <p className="text-[10px] font-medium uppercase tracking-wider text-emerald-200/90">
                  Live THI
                </p>
                <p className="font-mono text-3xl sm:text-4xl font-bold tracking-tight text-white tabular-nums leading-none mt-1">
                  {latestReading
                    ? latestIsFault
                      ? 'ERR'
                      : latestReading.thi != null && Number.isFinite(latestReading.thi)
                      ? latestReading.thi.toFixed(1)
                      : '—'
                    : '—'}
                </p>
              </div>
              <div className="h-9 w-px bg-white/15" aria-hidden="true" />
              <div className="space-y-0.5 font-mono text-xs sm:text-sm text-emerald-50 tabular-nums text-right sm:text-left">
                <p>
                  {latestReading
                    ? latestIsFault
                      ? 'Sensor Fault'
                      : `${latestReading.temperature!.toFixed(1)}°C`
                    : '— °C'}
                </p>
                <p className="text-emerald-200/90">
                  {latestReading
                    ? latestIsFault
                      ? 'Offline'
                      : `${latestReading.humidity!.toFixed(0)}% RH`
                    : '— % RH'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </InteractiveEmeraldSurface>

      {/* PRIMARY HERO: Live Coop Camera Feed + Sensor-Fusion Insight */}
      <section aria-label="Live monitoring station" className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7">
          <LiveCameraViewport
            cameraId="CAM-01"
            compact
            streamSource={streamSource}
            streamUrl={streamUrl}
            streamLabel={streamLabel}
            uploadedMedia={uploadedMedia}
            webcamStream={webcamStream}
            monitoringActive={monitoringActive}
            captureIntervalSec={captureIntervalSec}
            secondsToNextCapture={secondsToNextCapture}
            inspecting={inspecting}
            analysisStatus={analysisStatus}
            rateLimitCooldownSec={rateLimitCooldownSec}
            latestAnalysis={latestAnalysis}
            geminiConfigured={geminiConfigured}
            errorMessage={cameraError}
            imageQualityWarning={imageQualityWarning}
            onUploadVideoLoop={onUploadVideoLoop}
            onStartWebcam={onStartWebcam}
            onStopStream={onStopStream}
            onToggleMonitoring={onToggleMonitoring}
            onChangeInterval={onChangeInterval}
            onInspectNow={onInspectNow}
            onDismissError={onDismissCameraError}
            onBindVideoElement={onBindVideoElement}
            onMediaMetadataReady={onMediaMetadataReady}
            onMediaError={onMediaError}
          />
        </div>

        <div className="xl:col-span-5 flex flex-col gap-4">
          <CorrelationCard
            insight={correlationInsight}
            compact
            onOpenEnvironment={() => onNavigate('environment')}
            onOpenMonitoring={() => onNavigate('monitoring')}
          />

          <div className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#0B2B18]">
                Live Demo Tip: Test Sensor Fusion
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Adjust house temperature live to see the same video flip between Cold Stress, Normal, and Heat Stress.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {readings.length === 0 && onLoadSampleDemoData && (
                <button
                  type="button"
                  onClick={onLoadSampleDemoData}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-[#EDF7F0] px-3.5 py-1.5 text-xs font-semibold text-[#14532D] hover:bg-emerald-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Load Sample Demo Data</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('environment')}
                className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0B2B18] hover:bg-gray-50 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Thermometer className="w-3.5 h-3.5 text-[#15803D]" />
                <span>Adjust Sensors</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* KPI Summary Row */}
      <section aria-label="Key farm metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-gray-200 bg-white p-5 space-y-1.5 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-gray-500">
            <span>Boxed Detections</span>
            <Users className="w-4 h-4 text-gray-400" />
          </div>
          <div className="flex flex-wrap items-baseline gap-1.5">
            <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {latestAnalysis
                ? `${Math.round(latestAnalysis.average_chicken_count ?? latestAnalysis.total_detected_chickens)}`
                : '—'}
            </p>
            {latestAnalysis && (
              <span className="text-xs font-medium text-slate-500">birds</span>
            )}
          </div>
          {latestAnalysis ? (
            <div className="space-y-1 text-xs">
              {Math.round(
                latestAnalysis.average_chicken_count ?? latestAnalysis.total_detected_chickens
              ) >= 15 &&
                (latestAnalysis.flock_density === 'high' ||
                  latestAnalysis.flock_density === 'very_dense' ||
                  latestAnalysis.count_reliability === 'low' ||
                  rangeDiffersSignificantly(
                    latestAnalysis.estimated_total_range,
                    Math.round(
                      latestAnalysis.average_chicken_count ??
                        latestAnalysis.total_detected_chickens
                    )
                  )) && (
                  <p className="text-[11px] font-medium text-slate-600 leading-snug">
                    15 boxes shown (capped for clarity)
                  </p>
                )}
              <p
                className="text-[11px] text-slate-500 leading-snug"
                title="Accuracy of drawn bounding boxes only — not total flock census completeness."
              >
                Detection confidence:{' '}
                <span className="font-mono font-medium text-slate-700 tabular-nums">
                  {Math.round(latestAnalysis.average_confidence * 100)}%
                </span>{' '}
                <span className="text-slate-400">(boxes only)</span>
              </p>
              <p className="text-[11px] text-slate-400">
                {typeof latestAnalysis.manualVerifiedCount === 'number'
                  ? `Verified: ${latestAnalysis.manualVerifiedCount} · ${formatRelativeTime(latestAnalysis.timestamp)}`
                  : formatRelativeTime(latestAnalysis.timestamp)}
              </p>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Awaiting media</p>
          )}
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-5 space-y-1.5 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-gray-500">
            <span>Count Reliability</span>
            <CheckCircle2 className="w-4 h-4 text-gray-400" />
          </div>
          {latestAnalysis ? (
            <>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span
                  className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${
                    latestAnalysis.count_reliability === 'high'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : latestAnalysis.count_reliability === 'medium'
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : latestAnalysis.count_reliability === 'low'
                      ? 'border-red-200 bg-red-50 text-red-800'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {latestAnalysis.count_reliability
                    ? countReliabilityLabel(latestAnalysis.count_reliability)
                    : 'Not rated'}
                </span>
              </div>
              {latestAnalysis.estimated_total_range &&
                (latestAnalysis.count_reliability === 'low' ||
                  rangeDiffersSignificantly(
                    latestAnalysis.estimated_total_range,
                    Math.round(
                      latestAnalysis.average_chicken_count ??
                        latestAnalysis.total_detected_chickens
                    )
                  )) ? (
                  <p className="text-[11px] font-medium text-amber-800 leading-snug tabular-nums">
                    Est. flock range: {latestAnalysis.estimated_total_range} (
                    {occlusionLevelLabel(latestAnalysis.occlusion_level).toLowerCase()})
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    {occlusionLevelLabel(latestAnalysis.occlusion_level)}
                  </p>
                )}
            </>
          ) : (
            <>
              <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">—</p>
              <p className="text-xs text-slate-500">Awaiting media</p>
            </>
          )}
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-gray-500">
            <span>Behavior Signal</span>
            <Activity className="w-4 h-4 text-gray-400" />
          </div>
          <p className="mt-2 text-lg font-semibold font-display text-slate-900 leading-tight min-h-[32px] flex items-center">
            {primarySignal ?? '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {latestAnalysis
              ? `Activity: ${activityLabel(latestAnalysis.activity_level)}`
              : 'Awaiting media'}
          </p>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-gray-500">
            <span>Live Temperature</span>
            <Thermometer
              className={`w-4 h-4 ${
                !latestReading
                  ? 'text-slate-400'
                  : tempStatus === 'fault'
                  ? 'text-orange-600'
                  : tempStatus === 'critical'
                  ? 'text-red-600'
                  : tempStatus === 'warning'
                  ? 'text-amber-600'
                  : 'text-green-600'
              }`}
            />
          </div>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              !latestReading
                ? 'text-slate-900'
                : tempStatus === 'fault'
                ? 'text-orange-700 text-lg'
                : tempStatus === 'critical'
                ? 'text-red-600'
                : tempStatus === 'warning'
                ? 'text-amber-600'
                : 'text-slate-900'
            }`}
          >
            {latestReading
              ? latestIsFault
                ? 'Sensor Fault'
                : `${latestReading.temperature!.toFixed(1)}°C`
              : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {latestReading
              ? latestIsFault
                ? `Offline / Invalid · ${sensorHealthLabel(latestReading.sensorHealth)}`
                : `${
                    latestReading.temperature! < minTemp
                      ? `Cold · <${minTemp}°C`
                      : latestReading.temperature! > effectiveThresholds.criticalTempC
                      ? `Critical · >${effectiveThresholds.criticalTempC}°C`
                      : latestReading.temperature! > effectiveThresholds.maxTempWarningC
                      ? `Warm · >${effectiveThresholds.maxTempWarningC}°C`
                      : `Comfort · ${minTemp}–${effectiveThresholds.maxTempWarningC}°C`
                  } · Day ${farm.flockAgeDays}`
              : 'No readings yet'}
          </p>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-gray-500">
            <span>Humidity &amp; THI</span>
            <Droplets
              className={`w-4 h-4 ${
                !latestReading
                  ? 'text-slate-400'
                  : humStatus === 'fault'
                  ? 'text-orange-600'
                  : humStatus === 'warning'
                  ? 'text-amber-600'
                  : 'text-blue-600'
              }`}
            />
          </div>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              !latestReading
                ? 'text-slate-900'
                : humStatus === 'fault'
                ? 'text-orange-700 text-lg'
                : humStatus === 'warning'
                ? 'text-amber-600'
                : 'text-slate-900'
            }`}
          >
            {latestReading
              ? latestIsFault
                ? 'Sensor Fault'
                : `${latestReading.humidity!.toFixed(0)}%`
              : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {latestReading
              ? latestIsFault
                ? 'Telemetry quarantined'
                : `${
                    latestReading.thi != null && Number.isFinite(latestReading.thi)
                      ? `THI ${latestReading.thi.toFixed(1)} (${latestReading.thiCategory ?? 'normal'}) · `
                      : ''
                  }Limit ${effectiveThresholds.maxHumidityWarningPct}%`
              : 'No readings yet'}
          </p>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-gray-500">
            <span>Active Alerts</span>
            {activeAlerts.length > 0 ? (
              <AlertTriangle className="w-4 h-4 text-red-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-green-600" />
            )}
          </div>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              activeAlerts.some((a) => a.severity === 'critical')
                ? 'text-red-600'
                : activeAlerts.some((a) => a.severity === 'warning')
                ? 'text-amber-600'
                : activeAlerts.length > 0
                ? 'text-sky-700'
                : 'text-green-600'
            }`}
          >
            {activeAlerts.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('alerts')}
            className="mt-1 text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
          >
            {activeAlerts.length > 0 ? 'Inspect correlated alerts' : 'View alert log'}
          </button>
        </div>
      </section>

      {/* Environmental Telemetry Trend */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="font-display text-base font-bold text-[#0B2B18]">
              Synchronized Environmental Stream
            </h2>
            <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
              Comfort band {minTemp}–{effectiveThresholds.maxTempWarningC}°C · Crit &gt;{effectiveThresholds.criticalTempC}°C · Humidity &gt;{effectiveThresholds.maxHumidityWarningPct}% RH · Day {farm.flockAgeDays}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('environment')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Sensor Replay & Live Sliders</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <TelemetryChart readings={readings} thresholds={effectiveThresholds} height={260} />
      </section>

      {/* Active Correlated Alerts & Timeline Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-bold text-[#0B2B18]">Active Alerts</h2>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-xs font-semibold text-[#15803D] hover:underline cursor-pointer"
            >
              Manage all
            </button>
          </div>

          {activeAlerts.length === 0 ? (
            <div className="rounded-2xl bg-[#F3F7F4] border border-emerald-100 px-4 py-9 text-center">
              <CheckCircle2 className="w-6 h-6 text-[#15803D] mx-auto" />
              <p className="text-sm font-semibold text-[#0B2B18] mt-2">
                No active alerts{' '}
                <em className="font-serif-editorial italic font-normal text-[#15803D]">right now.</em>
              </p>
              <p className="text-xs text-gray-500 mt-1 max-w-sm mx-auto">
                Correlated alerts trigger automatically whenever CAM-01 observations and sensor readings indicate stress or hygiene risk.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {activeAlerts.slice(0, 4).map((alert) => (
                <div key={alert.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`font-semibold ${
                            alert.severity === 'critical'
                              ? 'text-red-600'
                              : alert.severity === 'info'
                              ? 'text-sky-700'
                              : 'text-amber-600'
                          }`}
                        >
                          {alert.severity === 'critical'
                            ? 'Critical'
                            : alert.severity === 'info'
                            ? 'Info'
                            : 'Warning'}
                        </span>
                        {alert.confidenceLevel && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="capitalize text-slate-600">
                              {alert.confidenceLevel} confidence
                            </span>
                          </>
                        )}
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          {formatRelativeTime(alert.createdAt)}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 mt-0.5">{alert.title}</h3>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 font-mono tabular-nums break-all sm:break-normal">
                        {alert.sourceReadingId && <span>reading_id: {alert.sourceReadingId}</span>}
                        {alert.sourceAnalysisId && <span>analysis_id: {alert.sourceAnalysisId}</span>}
                        <span>{formatDateTime(alert.createdAt)}</span>
                      </div>
                    </div>
                    <span className="font-mono text-xs font-medium text-slate-700 sm:whitespace-nowrap tabular-nums shrink-0">
                      {alert.triggerValue}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{alert.message}</p>
                  <button
                    type="button"
                    onClick={() => onExplainAlertWithAI(alert)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline cursor-pointer"
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>Explain with AI</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-bold text-[#0B2B18]">Recent Monitoring Timeline</h2>
            <span className="font-mono text-xs text-gray-500 tabular-nums">{activityFeed.length} events</span>
          </div>

          {activityFeed.length === 0 ? (
            <div className="rounded-2xl bg-[#F3F7F4] border border-emerald-100 px-4 py-9 text-center">
              <Activity className="w-6 h-6 text-[#15803D] mx-auto" />
              <p className="text-sm font-semibold text-[#0B2B18] mt-2">No timeline events yet</p>
              <p className="text-xs text-gray-500 mt-1 max-w-sm mx-auto">
                Live camera snapshots, sensor updates, and correlated alerts will stream here chronologically.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {activityFeed.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className="w-full text-left py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3 hover:bg-slate-50/80 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">{item.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">{item.detail}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap tabular-nums shrink-0">
                    {formatRelativeTime(item.timestamp)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
