import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  ScanLine,
  Trash2,
} from 'lucide-react';
import type {
  AnalysisStatus,
  CorrelationInsight,
  Farm,
  ImageQualityMetrics,
  StreamSourceKind,
  UploadedMediaMeta,
  VisionAnalysis,
} from '../types';
import {
  activityLabel,
  behaviorPatternLabel,
  behaviorSignalLabel,
  buildVisionJsonSummary,
  countReliabilityLabel,
  flockDensityLabel,
  formatDateTime,
  occlusionLevelLabel,
  rangeDiffersSignificantly,
} from '../lib/rules';
import { LiveCameraViewport } from './LiveCameraViewport';
import { CorrelationCard } from './CorrelationCard';

interface MonitoringViewProps {
  farm: Farm;
  analyses: VisionAnalysis[];
  correlationInsight: CorrelationInsight;
  geminiConfigured: boolean;
  focusAnalysisId?: string | null;
  onClearFocusAnalysis?: () => void;
  onDeleteAnalysis: (analysisId: string) => void;
  onVerifyAnalysisCount: (
    analysisId: string,
    payload: { manualVerifiedCount?: number; note: string; flagged: boolean }
  ) => void;
  onOpenEnvironment: () => void;
  // Shared live CCTV props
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
}

export function MonitoringView({
  farm,
  analyses,
  correlationInsight,
  geminiConfigured,
  focusAnalysisId,
  onClearFocusAnalysis,
  onDeleteAnalysis,
  onVerifyAnalysisCount,
  onOpenEnvironment,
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
}: MonitoringViewProps) {
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<string | null>(
    () => analyses[0]?.id ?? null
  );
  const [showVerifyForm, setShowVerifyForm] = useState(false);
  const [verifyCountInput, setVerifyCountInput] = useState('');
  const [verifyNoteInput, setVerifyNoteInput] = useState('');
  const [verifyFlagged, setVerifyFlagged] = useState(false);

  // Sync to newest snapshot automatically when continuous monitoring captures a new frame
  useEffect(() => {
    if (analyses.length > 0 && (!selectedAnalysisId || !analyses.some((a) => a.id === selectedAnalysisId))) {
      setSelectedAnalysisId(analyses[0].id);
    } else if (analyses.length === 0) {
      setSelectedAnalysisId(null);
    }
  }, [analyses, selectedAnalysisId]);

  useEffect(() => {
    if (!focusAnalysisId) return;
    if (analyses.some((a) => a.id === focusAnalysisId)) {
      setSelectedAnalysisId(focusAnalysisId);
    }
    onClearFocusAnalysis?.();
  }, [focusAnalysisId, analyses, onClearFocusAnalysis]);

  const activeResult =
    analyses.find((a) => a.id === selectedAnalysisId) ?? analyses[0] ?? undefined;

  const jsonPreview = activeResult ? buildVisionJsonSummary(activeResult) : null;
  const dropping = activeResult?.dropping_anomaly_check;

  return (
    <div className="space-y-6">
      {/* Main Live CCTV Station + Sensor-Fusion Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-4">
          <LiveCameraViewport
            cameraId="CAM-01"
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
            latestAnalysis={activeResult}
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

          <CorrelationCard
            insight={correlationInsight}
            onOpenEnvironment={onOpenEnvironment}
          />
        </div>

        {/* Structured Vision & Hygiene Inspection Panel */}
        <section className="xl:col-span-5 rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                CAM-01 Structured Detection Output
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {activeResult
                  ? `Last valid scan: ${formatDateTime(activeResult.timestamp)} · ${activeResult.cameraId ?? 'CAM-01'}`
                  : 'Upload a photo/video or start live monitoring'}
              </p>
            </div>
            {activeResult && (analysisStatus === 'rate_limited' || analysisStatus === 'error') && (
              <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 whitespace-nowrap">
                Previous Valid Result Preserved
              </span>
            )}
          </div>

          {activeResult && jsonPreview ? (
            <>
              {(() => {
                const boxedCount = activeResult.total_detected_chickens;
                const reliability = activeResult.count_reliability;
                const showRange =
                  Boolean(activeResult.estimated_total_range) &&
                  (reliability === 'low' ||
                    rangeDiffersSignificantly(activeResult.estimated_total_range, boxedCount));
                const badgeClass =
                  reliability === 'high'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : reliability === 'medium'
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : reliability === 'low'
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600';

                return (
                  <div className="space-y-3 pb-4 border-b border-slate-100">
                    {activeResult.no_poultry_in_frame && (
                      <div
                        role="status"
                        className="rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-xs font-medium text-slate-800"
                      >
                        No poultry detected in frame. Count recorded as 0.
                      </div>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div>
                        <p className="text-[11px] text-slate-500">Boxed Detections</p>
                        <div className="flex items-baseline gap-1.5 mt-0.5">
                          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                            {boxedCount}
                          </p>
                          <span className="text-xs text-slate-500">birds</span>
                        </div>
                        {boxedCount >= 15 &&
                          (activeResult.flock_density === 'high' ||
                            activeResult.flock_density === 'very_dense' ||
                            activeResult.count_reliability === 'low' ||
                            showRange) && (
                            <p className="text-[10px] font-medium text-slate-500 leading-snug mt-0.5">
                              15 boxes shown (capped for clarity)
                            </p>
                          )}
                        {typeof activeResult.manualVerifiedCount === 'number' && (
                          <p className="text-[11px] font-medium text-emerald-700 mt-0.5 tabular-nums">
                            Verified: {activeResult.manualVerifiedCount}
                          </p>
                        )}
                        {activeResult.manualFlagged && (
                          <p className="text-[11px] font-medium text-amber-700 mt-0.5">
                            Flagged for review
                          </p>
                        )}
                      </div>

                      <div>
                        <p className="text-[11px] text-slate-500">Detection Confidence</p>
                        <p
                          className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-0.5"
                          title="Accuracy of drawn boxes only — not total flock count completeness."
                        >
                          {Math.round(activeResult.average_confidence * 100)}%
                        </p>
                        <p className="text-[10px] text-slate-400 leading-snug mt-0.5">
                          Accuracy of drawn boxes only
                        </p>
                      </div>

                      <div className="col-span-2 sm:col-span-1">
                        <p className="text-[11px] text-slate-500">Activity</p>
                        <p
                          className={`text-xl font-semibold font-display mt-0.5 ${
                            activeResult.activity_level === 'low'
                              ? 'text-amber-600'
                              : activeResult.activity_level === 'high'
                              ? 'text-green-600'
                              : 'text-slate-900'
                          }`}
                        >
                          {activityLabel(activeResult.activity_level)}
                        </p>
                      </div>
                    </div>

                    {/* Separate Count Reliability + Density/Occlusion Row */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-[11px] font-medium text-slate-500">
                        Count Reliability:
                      </span>
                      <span
                        className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${badgeClass}`}
                      >
                        {reliability ? countReliabilityLabel(reliability) : 'Not rated'}
                      </span>
                      {activeResult.flock_density && (
                        <span className="text-[11px] text-slate-500">
                          · {flockDensityLabel(activeResult.flock_density)}
                        </span>
                      )}
                      {activeResult.occlusion_level && (
                        <span className="text-[11px] text-slate-500">
                          · {occlusionLevelLabel(activeResult.occlusion_level)}
                        </span>
                      )}
                    </div>

                    {showRange && activeResult.estimated_total_range && (
                      <p className="text-xs font-medium text-amber-900 tabular-nums">
                        {boxedCount} clearly boxed · Est. flock range:{' '}
                        <strong>{activeResult.estimated_total_range}</strong> (
                        {occlusionLevelLabel(activeResult.occlusion_level).toLowerCase()})
                      </p>
                    )}

                    {/* Calm Uncertainty Warning Strip */}
                    {activeResult.count_uncertainty_note &&
                      (reliability === 'low' ||
                        reliability === 'medium' ||
                        showRange) && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50/75 px-3 py-2 text-xs text-amber-950 flex items-start gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <p className="leading-relaxed">{activeResult.count_uncertainty_note}</p>
                        </div>
                      )}

                    {activeResult.non_poultry_detected && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-[11px] text-blue-900">
                        Non-poultry animal detected in frame and excluded from bird count &amp; bounding boxes.
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Manual Count Verification / Flagging */}
              <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                    <ClipboardCheck className="w-3.5 h-3.5 text-[#14532D]" />
                    <span>
                      {typeof activeResult.manualVerifiedCount === 'number'
                        ? `Manually verified: ${activeResult.manualVerifiedCount} birds`
                        : activeResult.manualFlagged
                        ? 'Count flagged for review'
                        : 'AI estimate — not manually verified yet'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowVerifyForm((v) => !v);
                      setVerifyCountInput(
                        typeof activeResult.manualVerifiedCount === 'number'
                          ? String(activeResult.manualVerifiedCount)
                          : String(activeResult.total_detected_chickens)
                      );
                      setVerifyNoteInput(activeResult.manualVerificationNote ?? '');
                      setVerifyFlagged(Boolean(activeResult.manualFlagged));
                    }}
                    className="text-[#14532D] font-medium hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {showVerifyForm ? 'Close' : 'Verify / Flag Count'}
                  </button>
                </div>
                {activeResult.manualVerificationNote && !showVerifyForm && (
                  <p className="text-[11px] text-slate-600">
                    Note: {activeResult.manualVerificationNote}
                  </p>
                )}
                {showVerifyForm && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const parsed = verifyCountInput.trim() === '' ? undefined : Math.max(0, Math.round(Number(verifyCountInput)));
                      onVerifyAnalysisCount(activeResult.id, {
                        manualVerifiedCount: Number.isFinite(parsed) ? parsed : undefined,
                        note: verifyNoteInput.trim(),
                        flagged: verifyFlagged,
                      });
                      setShowVerifyForm(false);
                    }}
                    className="space-y-2 pt-1 border-t border-slate-200/80"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label htmlFor={`verify-count-${activeResult.id}`} className="block text-[11px] text-slate-600 mb-0.5">
                          Manual Count
                        </label>
                        <input
                          id={`verify-count-${activeResult.id}`}
                          type="number"
                          min={0}
                          value={verifyCountInput}
                          onChange={(e) => setVerifyCountInput(e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-700 self-end pb-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={verifyFlagged}
                          onChange={(e) => setVerifyFlagged(e.target.checked)}
                          className="accent-amber-600"
                        />
                        <span>Flag estimate as inaccurate</span>
                      </label>
                    </div>
                    <input
                      type="text"
                      value={verifyNoteInput}
                      onChange={(e) => setVerifyNoteInput(e.target.value)}
                      placeholder="Optional accuracy note (e.g., 2 birds occluded behind feeder)"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        className="rounded-full bg-[#14532D] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer"
                      >
                        Save Verification
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowVerifyForm(false)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Zone Distribution */}
              <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 text-center">
                <div>
                  <p className="text-[10px] text-slate-500">Zone A · Left</p>
                  <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {activeResult.distribution.counts.left} ({activeResult.distribution.percentages.left}%)
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500">Zone B · Center</p>
                  <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {activeResult.distribution.counts.center} ({activeResult.distribution.percentages.center}%)
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500">Zone C · Right</p>
                  <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {activeResult.distribution.counts.right} ({activeResult.distribution.percentages.right}%)
                  </p>
                </div>
              </div>

              {/* Behavior Pattern & Huddling Flag */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">Behavior Pattern</span>
                  <span
                    className={`font-medium ${
                      activeResult.huddling_detected ? 'text-amber-700' : 'text-slate-500'
                    }`}
                  >
                    Huddling: {activeResult.huddling_detected ? 'Detected' : 'Not detected'}
                  </span>
                </div>
                <div className="text-xs text-slate-700 leading-relaxed">
                  {activeResult.behavior_pattern
                    ? behaviorPatternLabel(activeResult.behavior_pattern)
                    : (activeResult.behavior_signals ?? ['normal_active'])
                        .map(behaviorSignalLabel)
                        .join(' · ')}
                </div>
              </div>

              {/* Dropping Anomaly Visual Check */}
              {(() => {
                const vis = activeResult.dropping_check?.visibility ?? (dropping?.detected ? 'clear' : 'insufficient');
                const detected =
                  vis !== 'insufficient' &&
                  Boolean(activeResult.dropping_check?.anomaly_detected ?? dropping?.detected);
                const note =
                  activeResult.dropping_check?.visual_note ??
                  dropping?.note ??
                  'No unusual droppings visually spotted in frame.';
                return (
                  <div
                    className={`rounded-lg border px-3.5 py-2.5 space-y-1 text-xs ${
                      detected
                        ? 'border-red-200 bg-red-50/70 text-red-950'
                        : vis === 'insufficient'
                        ? 'border-slate-200 bg-slate-50 text-slate-700'
                        : 'border-emerald-200 bg-emerald-50/50 text-emerald-950'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        {detected ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                        ) : (
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              vis === 'insufficient' ? 'text-slate-400' : 'text-green-600'
                            }`}
                          />
                        )}
                        <span>
                          Dropping Check:{' '}
                          {detected
                            ? 'Anomaly Spotted'
                            : vis === 'insufficient'
                            ? 'Not Assessable'
                            : 'No Visible Anomaly'}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] font-medium uppercase tracking-wide opacity-75">
                        Floor: {vis}
                      </span>
                    </div>
                    <p className="leading-relaxed">{note}</p>
                    <p className="text-[11px] opacity-80">
                      {vis === 'insufficient'
                        ? 'Floor visibility insufficient — bird count and detection confidence are unaffected. Visual check only.'
                        : 'Visual check only — requires human/vet inspection.'}
                    </p>
                  </div>
                );
              })()}

              {/* Observable Indicators */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-800">Observable Indicators</p>
                <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4 leading-relaxed">
                  {activeResult.observable_indicators.map((obs, idx) => (
                    <li key={idx}>{obs}</li>
                  ))}
                </ul>
              </div>

              {/* Structured JSON Preview */}
              <div>
                <p className="text-xs font-semibold text-slate-800 mb-1.5">Gemini Vision JSON</p>
                <pre className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-words overflow-y-auto leading-relaxed max-h-[240px]">
                  {JSON.stringify(jsonPreview, null, 2)}
                </pre>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 pb-4 border-b border-slate-100">
                <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3">
                  <p className="text-[11px] text-slate-500">Boxed Detections</p>
                  <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-0.5">—</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Awaiting media</p>
                </div>
                <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3">
                  <p className="text-[11px] text-slate-500">Count Reliability</p>
                  <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-0.5">—</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Awaiting media</p>
                </div>
              </div>
              <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center">
                <ScanLine className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="text-sm font-medium text-slate-700 mt-2">No camera feed analyzed yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Upload a poultry photo/video or enable your webcam to run real AI bird detection and sensor fusion.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Continuous Snapshot Log */}
      <section className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="text-sm font-semibold text-slate-900">
            CAM-01 Snapshot History · {farm.name} ({analyses.length})
          </h3>
        </div>
        {analyses.length === 0 ? (
          <p className="text-xs text-slate-500">
            Snapshots captured by continuous monitoring will accumulate here chronologically.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4 font-medium">Snapshot</th>
                  <th className="py-2 px-3 font-medium text-right">Boxed</th>
                  <th className="py-2 px-3 font-medium">Reliability</th>
                  <th className="py-2 px-3 font-medium">Behavior Signals</th>
                  <th className="py-2 px-3 font-medium">Dropping Check</th>
                  <th className="py-2 px-3 font-medium">Zone Split (L/C/R)</th>
                  <th className="py-2 px-3 font-medium text-right">Captured</th>
                  <th className="py-2 pl-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {analyses.map((item) => (
                  <tr
                    key={item.id}
                    className={`hover:bg-slate-50 ${
                      activeResult?.id === item.id ? 'bg-emerald-50/50' : ''
                    }`}
                  >
                    <td className="py-2.5 pr-4">
                      <button
                        type="button"
                        onClick={() => setSelectedAnalysisId(item.id)}
                        className="font-medium text-slate-900 hover:text-[#14532D] hover:underline cursor-pointer text-left"
                      >
                        {item.label}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right tabular-nums text-slate-800 whitespace-nowrap">
                      <span>{item.total_detected_chickens}</span>
                      {item.estimated_total_range &&
                        (item.count_reliability === 'low' ||
                          rangeDiffersSignificantly(
                            item.estimated_total_range,
                            item.total_detected_chickens
                          )) && (
                          <span className="block text-[10px] text-amber-700">
                            est. {item.estimated_total_range}
                          </span>
                        )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          item.count_reliability === 'high'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : item.count_reliability === 'medium'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : item.count_reliability === 'low'
                            ? 'border-red-200 bg-red-50 text-red-800'
                            : 'border-slate-200 bg-slate-50 text-slate-600'
                        }`}
                      >
                        {item.count_reliability === 'low'
                          ? 'Low'
                          : item.count_reliability
                          ? countReliabilityLabel(item.count_reliability)
                          : '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">
                      {item.behavior_pattern
                        ? behaviorPatternLabel(item.behavior_pattern)
                        : (item.behavior_signals ?? ['normal_active'])
                            .map(behaviorSignalLabel)
                            .join(', ')}
                    </td>
                    <td className="py-2.5 px-3">
                      {(() => {
                        const vis = item.dropping_check?.visibility;
                        const detected =
                          vis !== 'insufficient' &&
                          Boolean(
                            item.dropping_check?.anomaly_detected ??
                              item.dropping_anomaly_check?.detected
                          );
                        if (detected) {
                          return <span className="text-red-600 font-semibold">Check Needed</span>;
                        }
                        if (vis === 'insufficient') {
                          return <span className="text-slate-400">Insufficient View</span>;
                        }
                        return <span className="text-slate-600">Clear</span>;
                      })()}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                      {item.distribution.percentages.left}% / {item.distribution.percentages.center}% /{' '}
                      {item.distribution.percentages.right}%
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTime(item.timestamp)}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteAnalysis(item.id)}
                        aria-label={`Delete snapshot ${item.label}`}
                        className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
