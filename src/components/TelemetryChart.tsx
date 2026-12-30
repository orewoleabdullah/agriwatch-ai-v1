import { useMemo } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { FarmThresholds, ReadingSource, SensorReading } from '../types';
import { formatShortTime, isSimulatedSource, readingSourceLabel } from '../lib/rules';

interface TelemetryChartProps {
  readings: SensorReading[];
  thresholds: FarmThresholds;
  height?: number;
  showHumidityThreshold?: boolean;
}

interface ChartPoint {
  time: string;
  fullTime: string;
  temperature: number;
  humidity: number;
  status: SensorReading['status'];
  source: ReadingSource;
}

function formatTooltipTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartPoint }>;
}

function TelemetryTooltip({ active, payload }: CustomTooltipProps) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;

  const simulated = isSimulatedSource(point.source);
  const label = readingSourceLabel(point.source);
  const badgeClass = simulated
    ? 'bg-amber-50 text-amber-800 border-amber-200'
    : label === 'CSV Import'
    ? 'bg-blue-50 text-blue-800 border-blue-200'
    : 'bg-emerald-50 text-emerald-800 border-emerald-200';

  const statusClass =
    point.status === 'critical'
      ? 'text-red-600'
      : point.status === 'warning'
      ? 'text-amber-600'
      : 'text-emerald-700';

  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-md text-xs space-y-1.5 min-w-[170px]">
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono text-[11px] text-slate-500 tabular-nums">{point.fullTime}</span>
        <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
          {simulated ? 'Simulated' : label}
        </span>
      </div>
      <div className="space-y-0.5 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600">Temperature</span>
          <span className="font-mono font-semibold text-[#14532D]">{point.temperature.toFixed(1)}°C</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600">Humidity</span>
          <span className="font-mono font-semibold text-blue-600">{point.humidity.toFixed(0)}% RH</span>
        </div>
        <div className="flex items-center justify-between gap-4 pt-0.5 border-t border-slate-100">
          <span className="text-slate-500">Status</span>
          <span className={`font-semibold capitalize ${statusClass}`}>{point.status}</span>
        </div>
      </div>
    </div>
  );
}

export function TelemetryChart({
  readings,
  thresholds,
  height = 280,
  showHumidityThreshold = true,
}: TelemetryChartProps) {
  const data = useMemo<ChartPoint[]>(
    () =>
      readings
        .filter(
          (r): r is SensorReading & { temperature: number; humidity: number } =>
            r.temperature !== null &&
            r.humidity !== null &&
            Number.isFinite(r.temperature) &&
            Number.isFinite(r.humidity) &&
            (r.sensorHealth ?? 'ok') === 'ok'
        )
        .slice(-60)
        .map((r) => ({
          time: formatShortTime(r.timestamp),
          fullTime: formatTooltipTime(r.timestamp),
          temperature: r.temperature,
          humidity: r.humidity,
          status: r.status,
          source: r.source,
        })),
    [readings]
  );

  if (data.length === 0) {
    const onlyFaulted = readings.length > 0;
    return (
      <div
        style={{ height }}
        className={`flex flex-col items-center justify-center rounded-lg border border-dashed text-center px-6 ${
          onlyFaulted
            ? 'border-orange-300 bg-orange-50/60'
            : 'border-slate-200 bg-slate-50'
        }`}
      >
        <p className={`text-sm font-medium ${onlyFaulted ? 'text-orange-900' : 'text-slate-700'}`}>
          {onlyFaulted
            ? 'No valid sensor readings to plot'
            : 'No environmental readings yet'}
        </p>
        <p className={`text-xs mt-1 max-w-sm ${onlyFaulted ? 'text-orange-800' : 'text-slate-500'}`}>
          {onlyFaulted
            ? 'Faulted, NaN, out-of-range, or flatlined readings are quarantined from charts so they cannot distort farm trends.'
            : 'Use Presenter Live Controls, start the Automatic Simulation, upload a CSV / JSON file, or log a manual reading to plot telemetry against your farm thresholds.'}
        </p>
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 12, right: 16, left: -12, bottom: 4 }}>
          <defs>
            <linearGradient id="tempAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#14532d" stopOpacity={0.14} />
              <stop offset="95%" stopColor="#14532d" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
          <XAxis
            dataKey="time"
            tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono, monospace' }}
            tickLine={false}
            axisLine={{ stroke: '#e2e8f0' }}
            minTickGap={26}
          />
          <YAxis
            yAxisId="temp"
            domain={['auto', 'auto']}
            tick={{ fontSize: 11, fill: '#14532d', fontFamily: 'IBM Plex Mono, monospace' }}
            tickLine={false}
            axisLine={false}
            unit="°C"
          />
          <YAxis
            yAxisId="hum"
            orientation="right"
            domain={[0, 100]}
            tick={{ fontSize: 11, fill: '#2563eb', fontFamily: 'IBM Plex Mono, monospace' }}
            tickLine={false}
            axisLine={false}
            unit="%"
          />
          <Tooltip content={<TelemetryTooltip />} />
          <ReferenceLine
            yAxisId="temp"
            y={thresholds.minTempWarningC ?? 22}
            stroke="#0284c7"
            strokeDasharray="4 4"
            strokeWidth={1.25}
            label={{
              value: `Cold ${thresholds.minTempWarningC ?? 22}°C`,
              position: 'insideBottomLeft',
              fill: '#0369a1',
              fontSize: 10,
              fontFamily: 'IBM Plex Mono, monospace',
            }}
          />
          <ReferenceLine
            yAxisId="temp"
            y={thresholds.maxTempWarningC}
            stroke="#d97706"
            strokeDasharray="4 4"
            strokeWidth={1.5}
            label={{
              value: `Warn ${thresholds.maxTempWarningC}°C`,
              position: 'insideBottomLeft',
              fill: '#b45309',
              fontSize: 10,
              fontFamily: 'IBM Plex Mono, monospace',
            }}
          />
          <ReferenceLine
            yAxisId="temp"
            y={thresholds.criticalTempC}
            stroke="#dc2626"
            strokeDasharray="4 4"
            strokeWidth={1.5}
            label={{
              value: `Crit ${thresholds.criticalTempC}°C`,
              position: 'insideTopLeft',
              fill: '#b91c1c',
              fontSize: 10,
              fontFamily: 'IBM Plex Mono, monospace',
            }}
          />
          {showHumidityThreshold && (
            <ReferenceLine
              yAxisId="hum"
              y={thresholds.maxHumidityWarningPct}
              stroke="#60a5fa"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          )}
          <Area
            yAxisId="temp"
            type="monotone"
            dataKey="temperature"
            name="Temperature (°C)"
            stroke="#14532d"
            strokeWidth={2}
            fill="url(#tempAreaGrad)"
            isAnimationActive={false}
            activeDot={{ r: 4, fill: '#14532d', stroke: '#fff', strokeWidth: 1.5 }}
          />
          <Line
            yAxisId="hum"
            type="monotone"
            dataKey="humidity"
            name="Humidity (%)"
            stroke="#2563eb"
            strokeWidth={1.75}
            dot={data.length <= 12 ? { r: 3, fill: '#2563eb' } : false}
            isAnimationActive={false}
            activeDot={{ r: 4, fill: '#2563eb', stroke: '#fff', strokeWidth: 1.5 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
