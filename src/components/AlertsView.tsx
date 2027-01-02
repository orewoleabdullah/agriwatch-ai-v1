import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Camera,
  CheckCircle2,
  ExternalLink,
  Info,
  MessageSquare,
  ShieldAlert,
  Thermometer,
} from 'lucide-react';
import type { AlertItem, Farm, SensorReading } from '../types';
import {
  formatDateTime,
  isAlertPotentiallyStale,
  NON_DIAGNOSTIC_NOTE,
  readingSourceLabel,
} from '../lib/rules';
import { buildWhatsAppWebUrl, formatWhatsAppAlertMessage } from '../lib/whatsapp';
import type { WhatsAppDispatchResult } from '../lib/api';
import { simplifyAlertForFarmer, type ViewMode } from '../lib/farmerCopy';

interface AlertsViewProps {
  farm: Farm;
  alerts: AlertItem[];
  latestReading?: SensorReading;
  viewMode?: ViewMode;
  onAcknowledgeAlert: (alertId: string) => void;
  onResolveAlert: (alertId: string, note: string) => void;
  onExplainAlertWithAI: (alert: AlertItem) => void;
  onSendAlertWhatsApp?: (alert: AlertItem) => Promise<WhatsAppDispatchResult | null>;
  onInspectSourceReading: (readingId: string) => void;
  onInspectSourceAnalysis: (analysisId: string) => void;
}

export function AlertsView({
  farm,
  alerts,
  latestReading,
  viewMode = 'simple',
  onAcknowledgeAlert,
  onResolveAlert,
  onExplainAlertWithAI,
  onSendAlertWhatsApp,
  onInspectSourceReading,
  onInspectSourceAnalysis,
}: AlertsViewProps) {
  const [filter, setFilter] = useState<'active' | 'acknowledged' | 'resolved' | 'all'>('active');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [waSendingId, setWaSendingId] = useState<string | null>(null);
  const [waFeedbackById, setWaFeedbackById] = useState<Record<string, { text: string; dryRun?: boolean; error?: boolean }>>({});

  const activeCount = alerts.filter((a) => a.status === 'active').length;
  const acknowledgedCount = alerts.filter((a) => a.status === 'acknowledged').length;
  const resolvedCount = alerts.filter((a) => a.status === 'resolved').length;

  const visibleAlerts = alerts.filter((a) => (filter === 'all' ? true : a.status === filter));

  const submitResolve = (alertId: string) => {
    onResolveAlert(alertId, noteText.trim());
    setResolvingId(null);
    setNoteText('');
  };

  if (viewMode === 'simple') {
    const simpleVisible =
      filter === 'active'
        ? alerts.filter((a) => a.status === 'active' || a.status === 'acknowledged')
        : filter === 'resolved'
        ? alerts.filter((a) => a.status === 'resolved')
        : alerts;
    const openCount = activeCount + acknowledgedCount;

    return (
      <div className="space-y-5 max-w-3xl mx-auto">
        <section className="rounded-3xl border border-gray-200 bg-white p-5 sm:p-6 shadow-[0_2px_12px_rgba(11,43,24,0.03)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#0B2B18]">Alerts</h2>
            <p className="text-sm text-gray-500 mt-0.5">
              Simple steps to keep {farm.name} safe and comfortable.
            </p>
          </div>
          <div
            className="flex items-center gap-1 p-1 bg-[#F3F7F4] rounded-full self-start sm:self-auto"
            role="group"
            aria-label="Filter alerts"
          >
            <button
              type="button"
              onClick={() => setFilter('active')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-full transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                filter === 'active' ? 'bg-white text-[#0B2B18] shadow-sm' : 'text-gray-600'
              }`}
            >
              Active ({openCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter('resolved')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-full transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                filter === 'resolved' ? 'bg-white text-[#0B2B18] shadow-sm' : 'text-gray-600'
              }`}
            >
              Done ({resolvedCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-full transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                filter === 'all' ? 'bg-white text-[#0B2B18] shadow-sm' : 'text-gray-600'
              }`}
            >
              All ({alerts.length})
            </button>
          </div>
        </section>

        {simpleVisible.length === 0 ? (
          <section className="rounded-3xl border border-emerald-100 bg-white p-10 text-center shadow-[0_2px_12px_rgba(11,43,24,0.03)]">
            <div className="w-16 h-16 rounded-3xl bg-[#EDF7F0] text-[#15803D] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <h3 className="font-display text-2xl font-bold text-[#0B2B18] mt-4">All Good</h3>
            <p className="text-sm text-gray-600 mt-1 max-w-sm mx-auto">
              Nothing needs fixing in {farm.name} right now.
            </p>
          </section>
        ) : (
          <div className="space-y-4">
            {simpleVisible.map((alert) => {
              const simple = simplifyAlertForFarmer(alert);
              const isResolved = alert.status === 'resolved';
              const toneCard = isResolved
                ? 'border-gray-200 bg-white'
                : simple.tone === 'critical'
                ? 'border-red-200 bg-red-50/60'
                : simple.tone === 'cold'
                ? 'border-blue-200 bg-blue-50/60'
                : simple.tone === 'fault'
                ? 'border-slate-300 bg-slate-50'
                : 'border-amber-200 bg-amber-50/60';
              const toneBadge = isResolved
                ? 'bg-emerald-100 text-[#14532D]'
                : simple.tone === 'critical'
                ? 'bg-red-600 text-white'
                : simple.tone === 'cold'
                ? 'bg-blue-600 text-white'
                : simple.tone === 'fault'
                ? 'bg-slate-700 text-white'
                : 'bg-amber-600 text-white';

              return (
                <article
                  key={alert.id}
                  className={`rounded-3xl border p-5 sm:p-6 space-y-4 shadow-[0_2px_10px_rgba(11,43,24,0.03)] ${toneCard}`}
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${toneBadge}`}>
                        {isResolved ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Done</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>{simple.badgeLabel}</span>
                          </>
                        )}
                      </span>
                      <span className="text-xs text-gray-500 tabular-nums">
                        {formatDateTime(alert.createdAt)}
                      </span>
                    </div>
                    <h3 className="font-display text-xl font-bold text-[#0B2B18]">
                      {simple.headline}
                    </h3>
                    <p className="text-sm font-medium text-gray-800 leading-relaxed">
                      {simple.actionLine}
                    </p>
                    <p className="text-xs text-gray-600">{simple.shortReason}</p>
                  </div>

                  {!isResolved && (
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => onResolveAlert(alert.id, 'Checked by farmer')}
                        className="inline-flex items-center justify-center gap-2 rounded-full bg-[#14532D] hover:bg-[#0B2B18] text-white px-5 py-3 text-sm font-bold cursor-pointer min-h-[46px] transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Mark Done</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onExplainAlertWithAI(alert)}
                        className="inline-flex items-center justify-center gap-2 rounded-full border border-gray-300 bg-white hover:bg-gray-50 text-[#0B2B18] px-4 py-3 text-sm font-semibold cursor-pointer min-h-[46px] transition-colors"
                      >
                        <Bot className="w-4 h-4 text-[#15803D]" />
                        <span>Ask Helper</span>
                      </button>
                      {farm.whatsappNumber && (
                        <a
                          href={buildWhatsAppWebUrl(
                            farm.whatsappNumber,
                            formatWhatsAppAlertMessage({
                              houseName: farm.name,
                              severity:
                                alert.severity === 'critical'
                                  ? 'Critical'
                                  : alert.severity === 'warning'
                                  ? 'Warning'
                                  : 'Info',
                              alertType: simple.headline,
                              summary: simple.shortReason,
                              recommendation: simple.actionLine,
                            })
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-2 rounded-full border border-emerald-200 bg-white hover:bg-emerald-50 text-[#14532D] px-4 py-3 text-sm font-semibold min-h-[46px]"
                        >
                          <MessageSquare className="w-4 h-4" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Sensor-Fusion Alerts & Diagnostics Guardrail
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Every alert explains what CAM-01 saw, what sensors read, and the combined recommendation for {farm.name}.
          </p>
        </div>

        <div
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto"
          role="group"
          aria-label="Filter alerts"
        >
          <button
            type="button"
            onClick={() => setFilter('active')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
              filter === 'active'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Active ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('acknowledged')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
              filter === 'acknowledged'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Ack ({acknowledgedCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('resolved')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
              filter === 'resolved'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Resolved ({resolvedCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
              filter === 'all'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All ({alerts.length})
          </button>
        </div>
      </section>

      {visibleAlerts.length === 0 ? (
        <section className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-10 text-center">
          <CheckCircle2 className="w-8 h-8 text-green-600 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900 mt-3">
            {alerts.length === 0
              ? 'No correlated alerts triggered yet'
              : filter === 'active'
              ? 'No active alerts'
              : 'No alerts in this view'}
          </h3>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            {alerts.length === 0
              ? `Alerts fire automatically when CAM-01 observations and environmental readings indicate Cold Stress, Heat Stress, clustering, or unusual droppings in ${farm.name}.`
              : filter === 'active'
              ? `All evaluated alerts in ${farm.name} are resolved.`
              : 'Switch filters to view active alerts.'}
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {visibleAlerts.map((alert) => {
            const isResolving = resolvingId === alert.id;
            const isCritical = alert.severity === 'critical';
            const isInfo = alert.severity === 'info';
            const isSensorFault = alert.category === 'sensor_fault';
            const isAcknowledged = alert.status === 'acknowledged';
            const isResolved = alert.status === 'resolved';
            const hasReadingSource = Boolean(alert.sourceReadingId);
            const hasAnalysisSource = Boolean(alert.sourceAnalysisId);
            const isStaleEnv = isAlertPotentiallyStale(alert, latestReading, farm);

            return (
              <article
                key={alert.id}
                className={`rounded-xl border bg-white p-5 space-y-3.5 ${
                  isResolved
                    ? 'border-slate-200'
                    : isSensorFault
                    ? 'border-orange-300'
                    : isAcknowledged
                    ? 'border-blue-200'
                    : isCritical
                    ? 'border-red-200'
                    : isInfo
                    ? 'border-sky-200'
                    : 'border-amber-200'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 pb-2.5 border-b border-slate-100">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {isResolved ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-green-700">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Resolved
                        </span>
                      ) : isAcknowledged ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-blue-700">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Acknowledged
                        </span>
                      ) : isSensorFault ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-orange-700">
                          <AlertTriangle className="w-3.5 h-3.5" /> Sensor Fault
                        </span>
                      ) : isCritical ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-600">
                          <ShieldAlert className="w-3.5 h-3.5" /> Critical
                        </span>
                      ) : isInfo ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-sky-700">
                          <Info className="w-3.5 h-3.5" /> Info
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-600">
                          <AlertTriangle className="w-3.5 h-3.5" /> Warning
                        </span>
                      )}
                      {alert.confidenceLevel && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="capitalize font-medium text-slate-700">
                            {alert.confidenceLevel} confidence
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="capitalize text-slate-600">
                        {alert.category.replace(/_/g, ' ')}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {formatDateTime(alert.createdAt)}
                      </span>
                      {isStaleEnv && (
                        <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap">
                          Stale — latest reading within limits
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-semibold text-slate-900">{alert.title}</h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-600 tabular-nums">
                      <span>alert_id: {alert.id}</span>
                      {alert.sourceReadingId && (
                        <button
                          type="button"
                          onClick={() => onInspectSourceReading(alert.sourceReadingId!)}
                          className="text-[#14532D] hover:underline cursor-pointer"
                        >
                          reading_id: {alert.sourceReadingId}
                        </button>
                      )}
                      {alert.sourceAnalysisId && (
                        <button
                          type="button"
                          onClick={() => onInspectSourceAnalysis(alert.sourceAnalysisId!)}
                          className="text-[#14532D] hover:underline cursor-pointer"
                        >
                          analysis_id: {alert.sourceAnalysisId}
                        </button>
                      )}
                      {alert.flockAgeDays !== undefined && (
                        <span className="text-slate-700">Day {alert.flockAgeDays}</span>
                      )}
                      {alert.thi != null && Number.isFinite(alert.thi) && (
                        <span className="text-slate-700">THI {alert.thi.toFixed(1)}</span>
                      )}
                      {alert.readingSource && (
                        <span className="font-sans text-slate-500">
                          Source: {readingSourceLabel(alert.readingSource)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {alert.triggerValue}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {alert.thresholdValue}
                    </p>
                  </div>
                </div>

                {/* Why This Alert Fired: Side-by-Side Breakdown */}
                {(alert.cameraSaw || alert.sensorsRead) && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Why this alert fired
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-xs">
                        <p className="inline-flex items-center gap-1.5 font-medium text-slate-500 mb-0.5">
                          <Camera className="w-3.5 h-3.5" />
                          <span>What Camera Saw</span>
                        </p>
                        <p className="text-slate-800 leading-relaxed">
                          {alert.cameraSaw || 'No camera snapshot linked.'}
                        </p>
                      </div>
                      <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-xs">
                        <p className="inline-flex items-center gap-1.5 font-medium text-slate-500 mb-0.5">
                          <Thermometer className="w-3.5 h-3.5" />
                          <span>What Sensors Read</span>
                        </p>
                        <p className="text-slate-800 leading-relaxed tabular-nums">
                          {alert.sensorsRead || 'No sensor reading linked.'}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                <p className="text-sm text-slate-700 leading-relaxed">
                  <strong className="font-semibold text-slate-900">Combined Recommendation:</strong>{' '}
                  {alert.combinedRecommendation ?? alert.message}
                </p>

                <p className="text-[11px] text-slate-500">{NON_DIAGNOSTIC_NOTE}</p>

                {isResolved && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Resolution note:</span>{' '}
                    {alert.resolutionNote || 'Acknowledged by farm operator.'}{' '}
                    {alert.resolvedAt && (
                      <span className="text-slate-400 font-mono ml-1 tabular-nums">
                        ({formatDateTime(alert.resolvedAt)})
                      </span>
                    )}
                  </div>
                )}

                {isResolving ? (
                  <div className="pt-2 border-t border-slate-100 space-y-2.5">
                    <label
                      htmlFor={`note-${alert.id}`}
                      className="block text-xs font-medium text-slate-700"
                    >
                      Optional inspection note
                    </label>
                    <input
                      id={`note-${alert.id}`}
                      type="text"
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      placeholder="e.g., Checked brooder heater and closed east curtain"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => submitResolve(alert.id)}
                        className="rounded-full bg-[#14532D] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer"
                      >
                        Confirm Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResolvingId(null);
                          setNoteText('');
                        }}
                        className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2.5">
                    {hasReadingSource && alert.sourceReadingId && (
                      <button
                        type="button"
                        onClick={() => onInspectSourceReading(alert.sourceReadingId!)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Activity className="w-3.5 h-3.5" />
                        <span>Inspect Sensor</span>
                      </button>
                    )}

                    {hasAnalysisSource && alert.sourceAnalysisId && (
                      <button
                        type="button"
                        onClick={() => onInspectSourceAnalysis(alert.sourceAnalysisId!)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Inspect Frame</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onExplainAlertWithAI(alert)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/60 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100/70 cursor-pointer"
                    >
                      <Bot className="w-3.5 h-3.5" />
                      <span>Explain with AI</span>
                    </button>

                    {!isResolved && (() => {
                      const waText = formatWhatsAppAlertMessage({
                        houseName: farm.name,
                        severity: alert.severity === 'critical' ? 'Critical' : alert.severity === 'warning' ? 'Warning' : 'Info',
                        alertType: alert.title,
                        summary: `${alert.triggerValue}${alert.sensorsRead ? ` · ${alert.sensorsRead}` : ''}`,
                        recommendation: alert.combinedRecommendation ?? alert.message,
                      });
                      const waWebHref = buildWhatsAppWebUrl(farm.whatsappNumber, waText);
                      const fb = waFeedbackById[alert.id];
                      return (
                        <>
                          {onSendAlertWhatsApp && (
                            <button
                              type="button"
                              disabled={waSendingId === alert.id}
                              onClick={() => {
                                setWaSendingId(alert.id);
                                void onSendAlertWhatsApp(alert)
                                  .then((res) => {
                                    if (!res) return;
                                    setWaFeedbackById((prev) => ({
                                      ...prev,
                                      [alert.id]: {
                                        text: res.message,
                                        dryRun: res.dry_run,
                                      },
                                    }));
                                  })
                                  .catch((err) => {
                                    setWaFeedbackById((prev) => ({
                                      ...prev,
                                      [alert.id]: {
                                        text: err instanceof Error ? err.message : 'WhatsApp send failed.',
                                        error: true,
                                      },
                                    }));
                                  })
                                  .finally(() => setWaSendingId(null));
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100/70 disabled:opacity-60 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>{waSendingId === alert.id ? 'Sending…' : 'Send via WhatsApp'}</span>
                            </button>
                          )}

                          <a
                            href={waWebHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Share via WhatsApp Web</span>
                          </a>

                          {fb && (
                            <span
                              role="status"
                              className={`basis-full rounded-md border px-2.5 py-1.5 text-[11px] font-medium ${
                                fb.error
                                  ? 'border-red-200 bg-red-50 text-red-700'
                                  : fb.dryRun
                                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              {fb.dryRun ? '[SIMULATED / DRY RUN] ' : ''}
                              {fb.text}
                            </span>
                          )}
                        </>
                      );
                    })()}

                    {!isResolved && !isAcknowledged && (
                      <button
                        type="button"
                        onClick={() => onAcknowledgeAlert(alert.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 cursor-pointer"
                      >
                        <span>Acknowledge</span>
                      </button>
                    )}

                    {!isResolved && (
                      <button
                        type="button"
                        onClick={() => {
                          setResolvingId(alert.id);
                          setNoteText('');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#14532D] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Resolve</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
