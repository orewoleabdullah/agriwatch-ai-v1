import { AlertTriangle, Camera, CheckCircle2, Info, ShieldAlert, Thermometer } from 'lucide-react';
import type { CorrelationInsight } from '../types';
import {
  countReliabilityLabel,
  occlusionLevelLabel,
  readingSourceLabel,
} from '../lib/rules';

interface CorrelationCardProps {
  insight: CorrelationInsight;
  compact?: boolean;
  onOpenEnvironment?: () => void;
  onOpenMonitoring?: () => void;
}

export function CorrelationCard({
  insight,
  compact = false,
  onOpenEnvironment,
  onOpenMonitoring,
}: CorrelationCardProps) {
  const isFault = Boolean(insight.sensorHealth && insight.sensorHealth !== 'ok');
  const isCritical = insight.severity === 'critical';
  const isWarning = insight.severity === 'warning';
  const isInfo = insight.severity === 'info';

  const borderClass = isFault
    ? 'border-orange-300'
    : isCritical
    ? 'border-red-200'
    : isWarning
    ? 'border-amber-200'
    : isInfo
    ? 'border-sky-200'
    : 'border-emerald-200';

  const headerTone = isFault
    ? 'text-orange-700'
    : isCritical
    ? 'text-red-600'
    : isWarning
    ? 'text-amber-600'
    : isInfo
    ? 'text-sky-700'
    : 'text-emerald-700';

  const confidenceText = isFault
    ? 'Sensor Fault / Offline'
    : insight.confidenceLevel === 'high'
    ? 'High Confidence'
    : insight.confidenceLevel === 'medium'
    ? 'Medium Confidence'
    : 'Low Confidence';

  return (
    <div className={`rounded-2xl border ${borderClass} bg-white ${compact ? 'p-4 sm:p-5' : 'p-5 sm:p-6'} space-y-3.5 shadow-[0_1px_8px_rgba(11,43,24,0.03)]`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`inline-flex items-center gap-1 font-semibold ${headerTone}`}>
              {isFault ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : isCritical ? (
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              ) : isWarning ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : isInfo ? (
                <Info className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{confidenceText}</span>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span
              className={
                isFault
                  ? 'text-orange-700 font-medium'
                  : insight.fusionActive
                  ? 'text-emerald-700 font-medium'
                  : 'text-slate-500'
              }
            >
              {isFault
                ? 'Telemetry Quarantined'
                : insight.fusionActive
                ? 'Sensor Fusion Active'
                : insight.missingInputs.length === 2
                ? 'Awaiting Both Inputs'
                : insight.missingInputs.includes('vision')
                ? 'Missing: Camera Analysis'
                : 'Missing: Sensor Reading'}
            </span>
            {insight.flockAgeDays !== undefined && (
              <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-700 whitespace-nowrap tabular-nums">
                Day {insight.flockAgeDays}
              </span>
            )}
            {insight.thi != null && !isFault && (
              <span
                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-mono font-medium whitespace-nowrap tabular-nums ${
                  insight.thiCategory === 'Severe Heat Stress' ||
                  insight.thiCategory === 'Moderate Heat Stress'
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : insight.thiCategory === 'Mild Heat Stress' ||
                      insight.thiCategory === 'Cold Stress Risk'
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
              >
                THI {insight.thi.toFixed(1)}
                {insight.thiCategory ? ` (${insight.thiCategory})` : ''}
              </span>
            )}
            {insight.readingSource === 'simulation' && (
              <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wide text-amber-800 whitespace-nowrap">
                SIMULATED
              </span>
            )}
            {insight.lightState === 'lights_off' && (
              <span className="inline-flex items-center rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800 whitespace-nowrap">
                Lights Off (Resting)
              </span>
            )}
          </div>
          <h3 className={`${compact ? 'text-sm' : 'text-base'} font-semibold text-slate-900`}>
            {insight.title}
          </h3>
        </div>
      </div>

      {/* Side-by-side: What Camera Saw + What Sensors Read */}
      <div className={`grid grid-cols-1 ${compact ? '' : 'md:grid-cols-2'} gap-2.5`}>
        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 mb-1">
            <span className="inline-flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5 text-slate-400" />
              <span>What Camera Saw</span>
            </span>
            {onOpenMonitoring && (
              <button
                type="button"
                onClick={onOpenMonitoring}
                className="text-[#14532D] hover:underline cursor-pointer"
              >
                CAM-01
              </button>
            )}
          </div>
          <p className="text-xs text-slate-800 leading-relaxed">{insight.cameraSaw}</p>
          {insight.countReliability && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span
                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                  insight.countReliability === 'high'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : insight.countReliability === 'medium'
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                Count Reliability: {countReliabilityLabel(insight.countReliability)}
              </span>
              {insight.occlusionLevel && insight.occlusionLevel !== 'minimal' && (
                <span className="text-slate-500">
                  {occlusionLevelLabel(insight.occlusionLevel)}
                </span>
              )}
            </div>
          )}
          {insight.countUncertaintyNote &&
            (insight.countReliability === 'low' || insight.countReliability === 'medium') && (
              <p className="mt-1 text-[11px] text-amber-800 leading-snug">
                {insight.countUncertaintyNote}
              </p>
            )}
        </div>

        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 mb-1">
            <span className="inline-flex items-center gap-1.5">
              <Thermometer className="w-3.5 h-3.5 text-slate-400" />
              <span>What Sensors Read</span>
            </span>
            {onOpenEnvironment && (
              <button
                type="button"
                onClick={onOpenEnvironment}
                className="text-[#14532D] hover:underline cursor-pointer"
              >
                Adjust
              </button>
            )}
          </div>
          <p className="text-xs text-slate-800 leading-relaxed tabular-nums">{insight.sensorsRead}</p>
          {insight.readingSource && (
            <p className="text-[11px] text-slate-500 mt-1">
              Source:{' '}
              <span className="font-medium text-slate-700">
                {readingSourceLabel(insight.readingSource)}
              </span>
            </p>
          )}
        </div>
      </div>

      {/* Combined Recommendation */}
      <div
        className={`rounded-lg px-3 py-2.5 text-xs leading-relaxed ${
          isFault
            ? 'bg-orange-50/80 text-orange-950 border border-orange-200'
            : isCritical
            ? 'bg-red-50/70 text-red-950 border border-red-100'
            : isWarning
            ? 'bg-amber-50/70 text-amber-950 border border-amber-100'
            : isInfo
            ? 'bg-sky-50/70 text-sky-950 border border-sky-100'
            : 'bg-emerald-50/70 text-emerald-950 border border-emerald-100'
        }`}
      >
        <span className="font-semibold">Combined Recommendation: </span>
        {insight.recommendation}
      </div>

      <p className="text-[11px] text-slate-500 leading-relaxed">{insight.nonDiagnosticNote}</p>
    </div>
  );
}
