import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Download,
  Droplets,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  StepForward,
  Thermometer,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  CorrelationInsight,
  Farm,
  LightState,
  ParsedReadingRow,
  ReadingStatus,
  SensorReading,
} from '../types';
import {
  buildBlankCsvTemplate,
  formatDateTime,
  isSimulatedSource,
  parseEnvironmentalCsv,
  parseEnvironmentalJson,
  readingSourceLabel,
} from '../lib/rules';
import { resolveEffectiveThresholds, sensorHealthLabel } from '../lib/domainPhysics';
import { readingSourceBadgeText, validateManualReadingInput } from '../lib/authBearer';
import {
  clampSliderValue,
  computeColdPresetTemp,
  getNextSimulationStageIndex,
  getStageStatusLabel,
  PRESENTER_PRESETS,
  SIMULATION_INTERVAL_OPTIONS,
  SIMULATION_STAGES,
  type SimulationIntervalSec,
} from '../lib/simulation';
import { TelemetryChart } from './TelemetryChart';
import { CorrelationCard } from './CorrelationCard';
import { HardwareSetupCard } from './HardwareSetupCard';
import { isReadingInvalidOrFault, plainSourceLabel, type ViewMode } from '../lib/farmerCopy';

interface EnvironmentViewProps {
  farm: Farm;
  readings: SensorReading[];
  latestReading?: SensorReading;
  correlationInsight: CorrelationInsight;
  viewMode?: ViewMode;
  focusReadingId?: string | null;
  onClearFocusReading?: () => void;
  onAddManualReading: (input: {
    temperature: number | null;
    humidity: number | null;
    nh3Ppm?: number | null;
    lightState?: LightState;
    timestamp: string;
    note?: string;
    source?: SensorReading['source'];
  }) => void;
  onInjectFault: (kind: 'nan_invalid' | 'frozen') => void;
  onToggleLightState: () => void;
  onImportReadings: (rows: ParsedReadingRow[], source: 'csv_import' | 'json_import') => void;
  onDeleteReading: (readingId: string) => void;
  onClearReadings: () => void;
  // Shared CSV / JSON Sensor Replay state
  replayRows: ParsedReadingRow[];
  replayFileName: string;
  replayIndex: number;
  replayActive: boolean;
  replayIntervalSec: number;
  onLoadReplayRows: (rows: ParsedReadingRow[], fileName: string) => void;
  onToggleReplay: () => void;
  onStepReplay: () => void;
  onClearReplay: () => void;
  onChangeReplayInterval: (sec: number) => void;
}

function toLocalDatetimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function EnvironmentView({
  farm,
  readings,
  latestReading,
  correlationInsight,
  viewMode = 'simple',
  focusReadingId,
  onClearFocusReading,
  onAddManualReading,
  onInjectFault,
  onToggleLightState,
  onImportReadings,
  onDeleteReading,
  onClearReadings,
  replayRows,
  replayFileName,
  replayIndex,
  replayActive,
  replayIntervalSec,
  onLoadReplayRows,
  onToggleReplay,
  onStepReplay,
  onClearReplay,
  onChangeReplayInterval,
}: EnvironmentViewProps) {
  const [simpleTab, setSimpleTab] = useState<'manual' | 'demo'>('manual');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReadingStatus>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const effectiveThresholds = resolveEffectiveThresholds(farm);
  const minTemp = effectiveThresholds.minTempWarningC ?? 22;
  const coldPresetTemp = computeColdPresetTemp(minTemp);

  // Presenter Live Controls sliders (10–45°C, 20–95% RH)
  const [liveTemp, setLiveTemp] = useState<number>(() =>
    clampSliderValue(
      latestReading?.temperature !== null && latestReading?.temperature !== undefined
        ? latestReading.temperature
        : PRESENTER_PRESETS.normal.temperature,
      10,
      45
    )
  );
  const [liveHum, setLiveHum] = useState<number>(() =>
    clampSliderValue(
      latestReading?.humidity !== null && latestReading?.humidity !== undefined
        ? latestReading.humidity
        : PRESENTER_PRESETS.normal.humidity,
      20,
      95
    )
  );

  // 4-Stage Automatic Simulation state
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoStageIndex, setAutoStageIndex] = useState(0);
  const [autoIntervalSec, setAutoIntervalSec] = useState<SimulationIntervalSec>(8);
  const [autoSecondsLeft, setAutoSecondsLeft] = useState<number>(8);
  const [autoHasStarted, setAutoHasStarted] = useState(false);
  const [autoTicksEmitted, setAutoTicksEmitted] = useState(0);

  const stageIndexRef = useRef(0);
  const intervalSecRef = useRef<SimulationIntervalSec>(8);
  const onAddReadingRef = useRef(onAddManualReading);
  const autoTimerRef = useRef<number | null>(null);

  useEffect(() => {
    stageIndexRef.current = autoStageIndex;
  }, [autoStageIndex]);

  useEffect(() => {
    intervalSecRef.current = autoIntervalSec;
  }, [autoIntervalSec]);

  useEffect(() => {
    onAddReadingRef.current = onAddManualReading;
  }, [onAddManualReading]);

  const emitSimulationStage = useCallback((idx: number, notePrefix = 'Auto-simulation') => {
    const stage = SIMULATION_STAGES[idx] ?? SIMULATION_STAGES[0];
    setLiveTemp(stage.temperature);
    setLiveHum(stage.humidity);
    onAddReadingRef.current({
      temperature: Number(stage.temperature.toFixed(1)),
      humidity: Number(stage.humidity.toFixed(0)),
      timestamp: new Date().toISOString(),
      source: 'simulation',
      note: `${notePrefix} — Stage ${idx + 1}/4: ${stage.label} (Simulated)`,
    });
    setAutoTicksEmitted((c) => c + 1);
  }, []);

  const clearAutoTimer = useCallback(() => {
    if (autoTimerRef.current !== null) {
      window.clearInterval(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }, []);

  // Stop and reset cleanly when switching farms
  useEffect(() => {
    clearAutoTimer();
    setAutoRunning(false);
    setAutoStageIndex(0);
    setAutoHasStarted(false);
    setAutoSecondsLeft(intervalSecRef.current);
    setAutoTicksEmitted(0);
  }, [farm.id, clearAutoTimer]);

  // Manage 1-second countdown interval and clean up strictly on stop or unmount
  useEffect(() => {
    clearAutoTimer();
    if (!autoRunning) return;

    let remaining = autoSecondsLeft > 0 ? autoSecondsLeft : intervalSecRef.current;

    autoTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        const nextIdx = getNextSimulationStageIndex(stageIndexRef.current);
        stageIndexRef.current = nextIdx;
        setAutoStageIndex(nextIdx);
        emitSimulationStage(nextIdx);
        remaining = intervalSecRef.current;
        setAutoSecondsLeft(remaining);
      } else {
        setAutoSecondsLeft(remaining);
      }
    }, 1000);

    return clearAutoTimer;
    // Intentionally omit autoSecondsLeft so interval isn't recreated every tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRunning, autoIntervalSec, clearAutoTimer, emitSimulationStage]);

  const handleStartAutoSim = () => {
    if (!autoHasStarted) {
      setAutoHasStarted(true);
      stageIndexRef.current = autoStageIndex;
      emitSimulationStage(autoStageIndex);
      setAutoSecondsLeft(autoIntervalSec);
    } else if (autoSecondsLeft <= 0) {
      setAutoSecondsLeft(autoIntervalSec);
    }
    setAutoRunning(true);
  };

  const handlePauseAutoSim = () => {
    clearAutoTimer();
    setAutoRunning(false);
  };

  const handleResetAutoSim = () => {
    clearAutoTimer();
    setAutoRunning(false);
    setAutoHasStarted(false);
    stageIndexRef.current = 0;
    setAutoStageIndex(0);
    setAutoSecondsLeft(autoIntervalSec);
    emitSimulationStage(0, 'Auto-simulation reset');
  };

  // Timestamped manual entry form
  const [manualTemp, setManualTemp] = useState('');
  const [manualHum, setManualHum] = useState('');
  const [manualNh3, setManualNh3] = useState('');
  const [manualLightState, setManualLightState] = useState<LightState>(
    () => farm.lightState ?? 'lights_on'
  );
  const [manualTime, setManualTime] = useState(() => toLocalDatetimeInputValue(new Date()));
  const [manualNote, setManualNote] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualConfirmation, setManualConfirmation] = useState<string | null>(null);

  // CSV / JSON file upload preview (can Import All OR Load as Synced Replay)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    source: 'csv_import' | 'json_import';
    rows: ParsedReadingRow[];
    skipped: number;
    errors: string[];
  } | null>(null);

  const filteredReadings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...readings]
      .reverse()
      .filter((r) => (statusFilter === 'all' ? true : r.status === statusFilter))
      .filter((r) => {
        if (!q) return true;
        return (
          r.id.toLowerCase().includes(q) ||
          r.status.includes(q) ||
          r.source.includes(q) ||
          (r.temperature !== null && Number.isFinite(r.temperature) && r.temperature.toFixed(1).includes(q)) ||
          (r.humidity !== null && Number.isFinite(r.humidity) && r.humidity.toFixed(0).includes(q)) ||
          (r.sensorHealth ?? '').includes(q) ||
          (r.note ?? '').toLowerCase().includes(q) ||
          formatDateTime(r.timestamp).toLowerCase().includes(q)
        );
      });
  }, [readings, searchQuery, statusFilter]);

  const handleDownloadTemplate = () => {
    const csv = buildBlankCsvTemplate();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'agriwatch-environmental-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    const text = await file.text();
    const isJson = file.name.toLowerCase().endsWith('.json') || file.type === 'application/json';
    const parsed = isJson ? parseEnvironmentalJson(text) : parseEnvironmentalCsv(text);
    setPendingImport({
      fileName: file.name,
      source: isJson ? 'json_import' : 'csv_import',
      rows: parsed.valid,
      skipped: parsed.skipped,
      errors: parsed.errors,
    });
  };

  const handleApplyLiveAdjustment = (tempVal = liveTemp, humVal = liveHum, note?: string) => {
    onAddManualReading({
      temperature: Number(tempVal.toFixed(1)),
      humidity: Number(humVal.toFixed(0)),
      timestamp: new Date().toISOString(),
      source: 'simulation',
      note: note ?? 'Presenter live reading (Simulated)',
    });
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    setManualConfirmation(null);

    const validated = validateManualReadingInput({
      temperatureText: manualTemp,
      humidityText: manualHum,
      nh3Text: manualNh3,
      lightState: manualLightState,
      timestampText: manualTime,
      noteText: manualNote,
    });

    if (!validated.ok) {
      // Keep user input intact so they can fix values immediately
      setManualError(validated.error);
      return;
    }

    const { temperature, humidity, nh3Ppm, lightState, timestamp, note, thi } = validated.data;
    onAddManualReading({
      temperature,
      humidity,
      nh3Ppm,
      lightState,
      timestamp,
      source: 'manual_entry',
      note,
    });

    const thiPart = thi !== null ? ` · THI ${thi.toFixed(1)}` : '';
    const nh3Part = nh3Ppm !== null ? ` · NH₃ ${nh3Ppm.toFixed(1)} ppm` : '';
    setManualConfirmation(
      `Saved · ${temperature.toFixed(1)}°C / ${humidity.toFixed(0)}% RH${nh3Part}${thiPart} · Source: MANUAL`
    );

    setManualTemp('');
    setManualHum('');
    setManualNh3('');
    setManualNote('');
    setManualTime(toLocalDatetimeInputValue(new Date()));
  };

  const replayProgressPct =
    replayRows.length > 0 ? Math.min(100, Math.round((replayIndex / replayRows.length) * 100)) : 0;
  const activeStage = SIMULATION_STAGES[autoStageIndex] ?? SIMULATION_STAGES[0];
  const latestIsSimulated = Boolean(latestReading && isSimulatedSource(latestReading.source));
  const latestIsFault = Boolean(
    latestReading &&
      (latestReading.temperature === null ||
        latestReading.humidity === null ||
        !Number.isFinite(latestReading.temperature) ||
        !Number.isFinite(latestReading.humidity) ||
        (latestReading.sensorHealth && latestReading.sensorHealth !== 'ok'))
  );
  const isLightsOff = farm.lightState === 'lights_off';

  if (viewMode === 'simple' && simpleTab === 'manual') {
    const simpleHistory = [...readings].slice(-8).reverse();
    return (
      <div className="space-y-5 max-w-3xl mx-auto">
        <section className="rounded-3xl border border-gray-200 bg-white p-5 sm:p-6 shadow-[0_2px_12px_rgba(11,43,24,0.03)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#0B2B18]">Room Heat &amp; Air</h2>
            <p className="text-sm text-gray-500 mt-0.5">
              Save the temperature and humidity inside {farm.name}.
            </p>
          </div>
          <div
            className="flex items-center gap-1 p-1 bg-[#F3F7F4] rounded-full self-start sm:self-auto"
            role="tablist"
            aria-label="Room heat mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={true}
              onClick={() => setSimpleTab('manual')}
              className="px-3.5 py-2 text-xs font-semibold rounded-full bg-white text-[#0B2B18] shadow-sm cursor-pointer whitespace-nowrap"
            >
              Save Temperature
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={false}
              onClick={() => setSimpleTab('demo')}
              className="px-3.5 py-2 text-xs font-semibold rounded-full text-gray-600 hover:text-[#0B2B18] cursor-pointer whitespace-nowrap"
            >
              Demo Controls
            </button>
          </div>
        </section>

        <section className="rounded-3xl border border-gray-200 bg-white p-5 sm:p-7 shadow-[0_2px_12px_rgba(11,43,24,0.03)] space-y-5">
          <form onSubmit={handleManualSubmit} noValidate className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="simple-manual-temp"
                  className="block text-sm font-semibold text-[#0B2B18] mb-1.5"
                >
                  Heat / Temperature (°C)
                </label>
                <input
                  id="simple-manual-temp"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  required
                  value={manualTemp}
                  onChange={(e) => {
                    setManualTemp(e.target.value);
                    if (manualError) setManualError(null);
                  }}
                  placeholder="e.g. 28"
                  className="w-full rounded-2xl border border-gray-300 bg-[#F8FAF9] px-4 py-3.5 text-lg font-mono tabular-nums text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/30"
                />
              </div>
              <div>
                <label
                  htmlFor="simple-manual-hum"
                  className="block text-sm font-semibold text-[#0B2B18] mb-1.5"
                >
                  Humidity (%)
                </label>
                <input
                  id="simple-manual-hum"
                  type="number"
                  inputMode="decimal"
                  step="1"
                  required
                  value={manualHum}
                  onChange={(e) => {
                    setManualHum(e.target.value);
                    if (manualError) setManualError(null);
                  }}
                  placeholder="e.g. 62"
                  className="w-full rounded-2xl border border-gray-300 bg-[#F8FAF9] px-4 py-3.5 text-lg font-mono tabular-nums text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/30"
                />
              </div>
            </div>

            {manualError && (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
              >
                {manualError}
              </p>
            )}

            {manualConfirmation && (
              <p
                role="status"
                aria-live="polite"
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-[#14532D]"
              >
                Saved! You can check Home now.
              </p>
            )}

            <button
              type="submit"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full bg-[#14532D] hover:bg-[#0B2B18] text-white px-7 py-3.5 text-sm font-bold cursor-pointer min-h-[50px] transition-colors"
            >
              <Thermometer className="w-4 h-4" />
              <span>Save Temperature</span>
            </button>
          </form>
        </section>

        <section className="rounded-3xl border border-gray-200 bg-white p-5 sm:p-6 shadow-[0_2px_12px_rgba(11,43,24,0.03)] space-y-3">
          <h3 className="font-display text-base font-bold text-[#0B2B18]">Recent Checks</h3>
          {simpleHistory.length === 0 ? (
            <p className="text-sm text-gray-500 py-4 text-center">
              No readings saved yet. Type the heat and humidity above to save your first check.
            </p>
          ) : (
            <div className="divide-y divide-gray-100">
              {simpleHistory.map((r) => {
                const invalid = isReadingInvalidOrFault(r);
                return (
                  <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold text-[#0B2B18] tabular-nums">
                        {invalid
                          ? 'Check Thermometer'
                          : `${r.temperature!.toFixed(1)}°C · ${r.humidity!.toFixed(0)}%`}
                      </p>
                      <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
                        {formatDateTime(r.timestamp)}
                      </p>
                    </div>
                    <span className="inline-flex items-center rounded-full border border-gray-200 bg-[#F8FAF9] px-2.5 py-0.5 text-[10px] font-mono font-semibold text-gray-600 whitespace-nowrap">
                      {plainSourceLabel(r.source)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {viewMode === 'simple' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3">
          <p className="text-xs font-semibold text-[#0B2B18]">
            Demo Controls — sliders, test faults &amp; hardware tools
          </p>
          <button
            type="button"
            onClick={() => setSimpleTab('manual')}
            className="rounded-full bg-[#EDF7F0] border border-emerald-200 px-3.5 py-1.5 text-xs font-semibold text-[#14532D] hover:bg-emerald-100 cursor-pointer"
          >
            Back to Save Temperature
          </button>
        </div>
      )}
      {/* Transparency Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-1 border-b border-slate-200/80">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-semibold text-slate-900">
              Environmental Monitoring & Sensor Stream
            </h2>
            <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 whitespace-nowrap">
              Simulated Controls Active
            </span>
            <button
              type="button"
              onClick={onToggleLightState}
              className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                isLightsOff
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isLightsOff ? 'Lights Off (Resting)' : 'Lights On'}
            </button>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            No physical hardware or ESP32 sensors connected. Presenter controls and the automatic cycle emit clearly labeled <strong className="font-semibold text-slate-700">Simulated</strong> readings through {farm.name}&apos;s live alert and sensor-fusion engine (Day {farm.flockAgeDays} · {farm.thresholdMode === 'manual_override' ? 'Manual Override' : 'Auto Age Curve'}).
          </p>
        </div>
        {latestReading && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 shrink-0 tabular-nums">
            <span
              className={`font-mono font-semibold ${
                latestIsFault ? 'text-orange-700' : 'text-slate-900'
              }`}
            >
              {latestIsFault
                ? `Sensor Fault (${sensorHealthLabel(latestReading.sensorHealth)})`
                : `${latestReading.temperature!.toFixed(1)}°C · ${latestReading.humidity!.toFixed(0)}% RH${
                    latestReading.thi != null && Number.isFinite(latestReading.thi)
                      ? ` · THI ${latestReading.thi.toFixed(1)}`
                      : ''
                  }`}
            </span>
            <span
              className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                latestIsFault
                  ? 'border-orange-300 bg-orange-50 text-orange-800'
                  : latestIsSimulated
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : readingSourceLabel(latestReading.source) === 'CSV Import'
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {latestIsFault
                ? 'Fault Quarantined'
                : latestIsSimulated
                ? 'Simulated'
                : readingSourceLabel(latestReading.source)}
            </span>
          </div>
        )}
      </div>

      {/* Presenter Live Controls + Automatic Simulation Cycle */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Manual Presenter Controls */}
        <section
          aria-labelledby="presenter-controls-heading"
          className="xl:col-span-6 rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 flex flex-col justify-between gap-5"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="presenter-controls-heading"
                  className="text-base font-semibold text-slate-900 flex items-center gap-2"
                >
                  <SlidersHorizontal className="w-4 h-4 text-[#14532D]" />
                  <span>Presenter Live Controls</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Set exact temperature &amp; humidity values or jump straight to a predictable test preset.
                </p>
              </div>
              <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 shrink-0">
                Simulated
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="live-temp-slider" className="font-medium text-slate-700">
                    Temperature
                  </label>
                  <span
                    data-testid="presenter-temp-readout"
                    className="font-mono text-sm font-semibold text-slate-900 tabular-nums"
                  >
                    {liveTemp.toFixed(1)}°C
                  </span>
                </div>
                <input
                  id="live-temp-slider"
                  type="range"
                  min={10}
                  max={45}
                  step={0.5}
                  value={liveTemp}
                  onChange={(e) => setLiveTemp(clampSliderValue(Number(e.target.value), 10, 45))}
                  className="w-full accent-[#14532D]"
                />
                <div className="flex justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                  <span>10°C</span>
                  <span>Cold &lt;{minTemp}°C</span>
                  <span>Crit &gt;{effectiveThresholds.criticalTempC}°C</span>
                  <span>45°C</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="live-hum-slider" className="font-medium text-slate-700">
                    Humidity
                  </label>
                  <span
                    data-testid="presenter-hum-readout"
                    className="font-mono text-sm font-semibold text-slate-900 tabular-nums"
                  >
                    {liveHum.toFixed(0)}% RH
                  </span>
                </div>
                <input
                  id="live-hum-slider"
                  type="range"
                  min={20}
                  max={95}
                  step={1}
                  value={liveHum}
                  onChange={(e) => setLiveHum(clampSliderValue(Number(e.target.value), 20, 95))}
                  className="w-full accent-blue-600"
                />
                <div className="flex justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                  <span>20%</span>
                  <span>Warn &gt;{effectiveThresholds.maxHumidityWarningPct}%</span>
                  <span>95%</span>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-500">One-Click Test Presets</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLiveTemp(PRESENTER_PRESETS.normal.temperature);
                    setLiveHum(PRESENTER_PRESETS.normal.humidity);
                    handleApplyLiveAdjustment(
                      PRESENTER_PRESETS.normal.temperature,
                      PRESENTER_PRESETS.normal.humidity,
                      'Normal preset — presenter control (Simulated)'
                    );
                  }}
                  className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100/70 cursor-pointer tabular-nums"
                >
                  Normal ({PRESENTER_PRESETS.normal.temperature}°C, {PRESENTER_PRESETS.normal.humidity}%)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLiveTemp(coldPresetTemp);
                    setLiveHum(PRESENTER_PRESETS.coldHumidity);
                    handleApplyLiveAdjustment(
                      coldPresetTemp,
                      PRESENTER_PRESETS.coldHumidity,
                      `Cold preset (<${minTemp}°C threshold) — presenter control (Simulated)`
                    );
                  }}
                  className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100/70 cursor-pointer tabular-nums"
                >
                  Cold ({coldPresetTemp}°C, {PRESENTER_PRESETS.coldHumidity}%)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLiveTemp(PRESENTER_PRESETS.heat.temperature);
                    setLiveHum(PRESENTER_PRESETS.heat.humidity);
                    handleApplyLiveAdjustment(
                      PRESENTER_PRESETS.heat.temperature,
                      PRESENTER_PRESETS.heat.humidity,
                      'Heat preset — presenter control (Simulated)'
                    );
                  }}
                  className="rounded-lg border border-red-200 bg-red-50/70 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100/70 cursor-pointer tabular-nums"
                >
                  Heat ({PRESENTER_PRESETS.heat.temperature}°C, {PRESENTER_PRESETS.heat.humidity}%)
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onInjectFault('nan_invalid')}
                  className="rounded-lg border border-orange-300 bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-900 hover:bg-orange-100 cursor-pointer"
                >
                  Inject Bad Reading (NaN / -10% RH)
                </button>
                <button
                  type="button"
                  onClick={() => onInjectFault('frozen')}
                  className="rounded-lg border border-orange-300 bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-900 hover:bg-orange-100 cursor-pointer"
                >
                  Simulate Frozen Sensor
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => handleApplyLiveAdjustment()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#14532D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer"
            >
              <Thermometer className="w-3.5 h-3.5" />
              <span>Apply Live Reading</span>
            </button>
            <span className="text-[11px] text-slate-500">
              Logged as <code className="font-mono text-slate-700">Simulated</code> · respects {farm.name} thresholds
            </span>
          </div>
        </section>

        {/* Automatic Simulated Sensor Stream */}
        <section
          aria-labelledby="auto-simulation-heading"
          className="xl:col-span-6 rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2
                  id="auto-simulation-heading"
                  className="text-base font-semibold text-slate-900 flex items-center gap-2"
                >
                  <Activity className="w-4 h-4 text-[#14532D] shrink-0" />
                  <span>Automatic Simulation</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Cycles Normal → Elevated → Critical → Recovery to test alerts and auto-resolution live.
                </p>
              </div>
              <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 shrink-0">
                Simulated
              </span>
            </div>

            {/* Live Stage Status Bar */}
            <div
              data-testid="auto-sim-status"
              className={`rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                autoRunning
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  : autoHasStarted
                  ? 'border-amber-200 bg-amber-50/60 text-amber-900'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              <span className="inline-flex items-center gap-2 font-medium">
                <span
                  className={`w-2 h-2 rounded-full ${
                    autoRunning ? 'bg-emerald-600 animate-pulse' : autoHasStarted ? 'bg-amber-500' : 'bg-slate-400'
                  }`}
                />
                <span>
                  {autoRunning
                    ? `Running — Stage ${autoStageIndex + 1}/4: ${activeStage.label}`
                    : autoHasStarted
                    ? `Paused — Stage ${autoStageIndex + 1}/4: ${activeStage.label}`
                    : 'Ready — Stage 1/4: Normal'}
                </span>
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                {autoRunning
                  ? `Next reading in ${autoSecondsLeft}s`
                  : autoTicksEmitted > 0
                  ? `${autoTicksEmitted} emitted`
                  : `Every ${autoIntervalSec}s`}
              </span>
            </div>

            {/* 4-Stage Cycle Overview */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {SIMULATION_STAGES.map((stage, idx) => {
                const isActive = idx === autoStageIndex && (autoRunning || autoHasStarted);
                const stageStatus = getStageStatusLabel(stage, effectiveThresholds);
                const tone =
                  stageStatus === 'critical'
                    ? 'text-red-700'
                    : stageStatus === 'warning'
                    ? 'text-amber-700'
                    : 'text-emerald-700';

                return (
                  <div
                    key={stage.id}
                    className={`rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                      isActive
                        ? 'border-[#14532D] bg-[#14532D]/5 ring-1 ring-[#14532D]/20'
                        : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-slate-900">
                        {idx + 1}. {stage.label}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-slate-700 tabular-nums mt-0.5">
                      {stage.temperature}°C · {stage.humidity}%
                    </p>
                    <p className={`text-[10px] font-medium capitalize mt-0.5 ${tone}`}>
                      {stageStatus}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-2">
              {!autoRunning ? (
                <button
                  type="button"
                  onClick={handleStartAutoSim}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#14532D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Start</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePauseAutoSim}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-amber-700 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleResetAutoSim}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset to Normal</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="auto-sim-interval" className="text-[11px] font-medium text-slate-600">
                Interval
              </label>
              <select
                id="auto-sim-interval"
                value={autoIntervalSec}
                onChange={(e) => {
                  const nextSec = Number(e.target.value) as SimulationIntervalSec;
                  setAutoIntervalSec(nextSec);
                  intervalSecRef.current = nextSec;
                  setAutoSecondsLeft(nextSec);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 cursor-pointer"
              >
                {SIMULATION_INTERVAL_OPTIONS.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}s
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>
      </div>

      {/* Live Correlated Sensor-Fusion Output */}
      <CorrelationCard insight={correlationInsight} />

      {/* CSV/JSON Sensor Replay & Manual Timestamped Entry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CSV / JSON Upload & Synchronized Replay */}
        <section className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                CSV / JSON Sensor Replay & Import
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Import timestamped rows immediately or stream them step-by-step synced with CAM-01.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14532D] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV Template</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.json,text/csv,application/json"
            onChange={(e) => void handleFileUpload(e)}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full rounded-lg border-2 border-dashed border-slate-200 bg-slate-50/70 hover:border-slate-300 px-4 py-5 text-center transition-colors cursor-pointer"
          >
            <Upload className="w-5 h-5 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-800 mt-1.5">
              Choose CSV or JSON telemetry file
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Expected columns: timestamp, temperature, humidity
            </p>
          </button>

          {pendingImport && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 truncate">{pendingImport.fileName}</span>
                <span className="font-mono text-slate-600 whitespace-nowrap tabular-nums">
                  {pendingImport.rows.length} valid · {pendingImport.skipped} skipped
                </span>
              </div>
              {pendingImport.errors.length > 0 && (
                <ul className="list-disc pl-4 text-red-700 space-y-0.5">
                  {pendingImport.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onLoadReplayRows(pendingImport.rows, pendingImport.fileName);
                    setPendingImport(null);
                  }}
                  disabled={pendingImport.rows.length === 0}
                  className="rounded-full bg-[#14532D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Load as Synced Replay
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onImportReadings(pendingImport.rows, pendingImport.source);
                    setPendingImport(null);
                  }}
                  disabled={pendingImport.rows.length === 0}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  Import All Now
                </button>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="px-2 py-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Active Replay Stream Controller */}
          {replayRows.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 truncate">
                  Replay Queue: {replayFileName}
                </span>
                <span className="font-mono text-slate-700 tabular-nums whitespace-nowrap">
                  {replayIndex}/{replayRows.length} rows
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-white overflow-hidden border border-emerald-100">
                <div
                  className="h-full bg-[#16A34A] transition-all"
                  style={{ width: `${replayProgressPct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleReplay}
                    disabled={replayIndex >= replayRows.length && !replayActive}
                    className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 font-medium text-white cursor-pointer disabled:opacity-50 ${
                      replayActive ? 'bg-amber-600 hover:bg-amber-700' : 'bg-[#14532D] hover:bg-[#166534]'
                    }`}
                  >
                    {replayActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <span>{replayActive ? 'Pause Replay' : 'Start Replay'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onStepReplay}
                    disabled={replayIndex >= replayRows.length}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                  >
                    <StepForward className="w-3.5 h-3.5" />
                    <span>Step Next</span>
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Replay interval"
                    value={replayIntervalSec}
                    onChange={(e) => onChangeReplayInterval(Number(e.target.value))}
                    className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                  >
                    <option value={3}>3s/row</option>
                    <option value={5}>5s/row</option>
                    <option value={10}>10s/row</option>
                  </select>
                  <button
                    type="button"
                    onClick={onClearReplay}
                    className="text-slate-500 hover:text-red-600 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Manual Timestamped Entry */}
        <section className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Log Manual Reading</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Record a physical thermometer/hygrometer check for {farm.name}. Runs through canonical THI &amp; fault validation.
              </p>
            </div>
            <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-mono font-semibold text-emerald-800 tracking-wide">
              MANUAL
            </span>
          </div>

          <form onSubmit={handleManualSubmit} noValidate className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="manual-temp" className="block text-xs font-medium text-slate-700 mb-1">
                  Temperature (°C) <span className="text-red-600">*</span>
                </label>
                <input
                  id="manual-temp"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  required
                  value={manualTemp}
                  onChange={(e) => {
                    setManualTemp(e.target.value);
                    if (manualError) setManualError(null);
                  }}
                  placeholder="e.g. 28.5"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                />
              </div>
              <div>
                <label htmlFor="manual-hum" className="block text-xs font-medium text-slate-700 mb-1">
                  Relative Humidity (% RH) <span className="text-red-600">*</span>
                </label>
                <input
                  id="manual-hum"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  required
                  value={manualHum}
                  onChange={(e) => {
                    setManualHum(e.target.value);
                    if (manualError) setManualError(null);
                  }}
                  placeholder="e.g. 62"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="manual-nh3" className="block text-xs font-medium text-slate-700 mb-1">
                  NH₃ / Ammonia (ppm) <span className="text-slate-400 font-normal">optional</span>
                </label>
                <input
                  id="manual-nh3"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  value={manualNh3}
                  onChange={(e) => {
                    setManualNh3(e.target.value);
                    if (manualError) setManualError(null);
                  }}
                  placeholder="Leave blank if unmeasured"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                />
              </div>
              <div>
                <label htmlFor="manual-light" className="block text-xs font-medium text-slate-700 mb-1">
                  Light State <span className="text-slate-400 font-normal">optional</span>
                </label>
                <select
                  id="manual-light"
                  value={manualLightState}
                  onChange={(e) => setManualLightState(e.target.value as LightState)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 cursor-pointer"
                >
                  <option value="lights_on">Lights On</option>
                  <option value="lights_off">Lights Off</option>
                  <option value="unknown">Unknown</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="manual-time" className="block text-xs font-medium text-slate-700 mb-1">
                  Timestamp
                </label>
                <input
                  id="manual-time"
                  type="datetime-local"
                  required
                  value={manualTime}
                  onChange={(e) => setManualTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                />
              </div>
              <div>
                <label htmlFor="manual-note" className="block text-xs font-medium text-slate-700 mb-1">
                  Note <span className="text-slate-400 font-normal">optional</span>
                </label>
                <input
                  id="manual-note"
                  type="text"
                  value={manualNote}
                  onChange={(e) => setManualNote(e.target.value)}
                  placeholder="e.g. Afternoon thermometer check"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                />
              </div>
            </div>

            {manualError && (
              <p
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
              >
                {manualError}
              </p>
            )}

            {manualConfirmation && (
              <p
                role="status"
                aria-live="polite"
                className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-mono font-medium text-emerald-900"
              >
                {manualConfirmation}
              </p>
            )}

            <button
              type="submit"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-full bg-[#14532D] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Log Manual Reading</span>
            </button>
          </form>
        </section>
      </div>

      {/* Summary & Graph */}
      <section className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900">
                Temperature &amp; Humidity Timeline
              </h3>
              {latestIsSimulated && (
                <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                  Simulated
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Comfort band {minTemp}–{effectiveThresholds.maxTempWarningC}°C · Crit &gt;{effectiveThresholds.criticalTempC}°C · Humidity &gt;{effectiveThresholds.maxHumidityWarningPct}% RH
            </p>
          </div>
          <div className="flex items-center gap-5 text-xs tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <Thermometer className="w-3.5 h-3.5 text-slate-400" />
              <strong className={`font-mono text-sm ${latestIsFault ? 'text-orange-700' : ''}`}>
                {latestReading
                  ? latestIsFault
                    ? 'Fault'
                    : `${latestReading.temperature!.toFixed(1)}°C`
                  : '—'}
              </strong>
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <Droplets className="w-3.5 h-3.5 text-blue-500" />
              <strong className={`font-mono text-sm ${latestIsFault ? 'text-orange-700' : ''}`}>
                {latestReading
                  ? latestIsFault
                    ? 'Fault'
                    : `${latestReading.humidity!.toFixed(0)}%`
                  : '—'}
              </strong>
            </span>
          </div>
        </div>
        <TelemetryChart readings={readings} thresholds={effectiveThresholds} height={280} />
      </section>

      {/* Reading Log Table */}
      <section className="rounded-2xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-slate-900">
              Sensor Reading Log ({readings.length})
            </h3>
            {readings.length > 0 && !confirmClear && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
              >
                Clear Dataset
              </button>
            )}
            {confirmClear && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-red-700 font-medium">Delete all {readings.length} readings?</span>
                <button
                  type="button"
                  onClick={() => {
                    onClearReadings();
                    setConfirmClear(false);
                  }}
                  className="rounded bg-red-600 px-2 py-0.5 text-white font-medium cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search readings…"
                aria-label="Search sensor readings"
                className="rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 w-44"
              />
            </div>
            <div
              className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              role="group"
              aria-label="Filter readings by status"
            >
              {(['all', 'normal', 'warning', 'critical', 'fault'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize cursor-pointer ${
                    statusFilter === status
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[360px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-white border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 pr-4 font-medium">Timestamp</th>
                <th className="py-2.5 px-3 font-medium text-right">Temperature</th>
                <th className="py-2.5 px-3 font-medium text-right">Humidity</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Source</th>
                <th className="py-2.5 pl-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredReadings.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    {readings.length === 0
                      ? 'No environmental readings yet — use Presenter Live Controls, start the Automatic Simulation, upload a CSV/JSON file, or log a reading above.'
                      : 'No readings match your current filter.'}
                  </td>
                </tr>
              ) : (
                filteredReadings.map((reading) => {
                  const isFocused = focusReadingId === reading.id;
                  return (
                    <tr
                      key={reading.id}
                      onClick={() => {
                        if (isFocused) onClearFocusReading?.();
                      }}
                      className={`hover:bg-slate-50 transition-colors ${
                        isFocused ? 'bg-amber-50' : ''
                      }`}
                    >
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatDateTime(reading.timestamp)}
                        {reading.note && (
                          <span className="block font-sans text-[11px] text-slate-500">
                            {reading.note}
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-3 font-mono text-right tabular-nums font-medium ${
                          reading.temperature === null || !Number.isFinite(reading.temperature)
                            ? 'text-orange-700'
                            : reading.temperature > effectiveThresholds.criticalTempC
                            ? 'text-red-600'
                            : reading.temperature > effectiveThresholds.maxTempWarningC ||
                              reading.temperature < minTemp
                            ? 'text-amber-600'
                            : 'text-slate-900'
                        }`}
                      >
                        {reading.temperature !== null && Number.isFinite(reading.temperature)
                          ? `${reading.temperature.toFixed(1)}°C`
                          : 'NaN / Invalid'}
                      </td>
                      <td
                        className={`py-2.5 px-3 font-mono text-right tabular-nums ${
                          reading.humidity === null || !Number.isFinite(reading.humidity)
                            ? 'text-orange-700 font-medium'
                            : reading.humidity > effectiveThresholds.maxHumidityWarningPct
                            ? 'text-amber-600 font-medium'
                            : 'text-slate-700'
                        }`}
                      >
                        {reading.humidity !== null && Number.isFinite(reading.humidity)
                          ? `${reading.humidity.toFixed(0)}%`
                          : 'Invalid'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`font-medium capitalize ${
                            reading.status === 'fault'
                              ? 'text-orange-700'
                              : reading.status === 'critical'
                              ? 'text-red-600'
                              : reading.status === 'warning'
                              ? 'text-amber-600'
                              : 'text-green-600'
                          }`}
                        >
                          {reading.status === 'fault'
                            ? sensorHealthLabel(reading.sensorHealth)
                            : reading.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        {(() => {
                          const badge = readingSourceBadgeText(reading.source);
                          const badgeCls =
                            badge === 'MANUAL'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : badge === 'CSV'
                              ? 'bg-blue-50 text-blue-800 border-blue-200'
                              : badge === 'HARDWARE'
                              ? 'bg-purple-50 text-purple-800 border-purple-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200';
                          return (
                            <span
                              title={readingSourceLabel(reading.source)}
                              className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wide whitespace-nowrap ${badgeCls}`}
                            >
                              {badge}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <button
                          type="button"
                          onClick={() => onDeleteReading(reading.id)}
                          aria-label={`Delete reading from ${formatDateTime(reading.timestamp)}`}
                          className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Collapsible ESP32 / Hardware Ingestion Setup Guide */}
      <HardwareSetupCard farm={farm} />
    </div>
  );
}
