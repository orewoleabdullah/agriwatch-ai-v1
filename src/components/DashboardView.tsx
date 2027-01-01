import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Droplets,
  Sparkles,
  Thermometer,
  Users,
} from 'lucide-react';
import type {
  AlertItem,
  AnalysisStatus,
  AppPage,
  CorrelationInsight,
  Farm,
  ImageQualityMetrics,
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
  onExplainAlertWithAI,
  onInspectAnalysis,
  onLoadSampleDemoData,
}: DashboardViewProps) {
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

  return (
    <div className="space-y-6">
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
