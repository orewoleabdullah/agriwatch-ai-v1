import type { LightState, ReadingSource, SensorHealth } from '../types';
import { calculateTHI, detectSensorFault } from './domainPhysics.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_TELEMETRY_SOURCES = new Set<ReadingSource>([
  'csv_import',
  'json_import',
  'manual_entry',
  'replay_stream',
  'live_adjustment',
  'simulation',
  'hardware_mqtt',
]);

const ALLOWED_LIGHT_STATES = new Set<LightState>(['lights_on', 'lights_off', 'unknown']);

/**
 * Extracts a bearer JWT from an HTTP Authorization header.
 * Returns null if the header is missing, malformed, or empty.
 */
export function extractBearerToken(headerValue?: string | null): string | null {
  if (typeof headerValue !== 'string') return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(trimmed);
  if (!match) return null;
  const token = match[1].trim();
  return token.length >= 16 ? token : null;
}

export interface ValidatedTelemetryPayload {
  houseId: string;
  temperatureC: number | null;
  humidityPct: number | null;
  nh3Ppm: number | null;
  source: ReadingSource;
  note: string | null;
  recordedAt: string;
}

/**
 * Validates and normalizes incoming POST /api/telemetry payloads.
 */
export function validateTelemetryPayload(
  body: unknown
): { ok: true; data: ValidatedTelemetryPayload } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const raw = body as Record<string, unknown>;
  const houseId = typeof raw.houseId === 'string' ? raw.houseId.trim() : '';
  if (!UUID_RE.test(houseId)) {
    return { ok: false, error: 'A valid UUID houseId is required.' };
  }

  const parseNullableNumber = (
    val: unknown,
    field: string,
    min: number,
    max: number
  ): { ok: true; value: number | null } | { ok: false; error: string } => {
    if (val === undefined || val === null || val === '') return { ok: true, value: null };
    const n = Number(val);
    if (!Number.isFinite(n)) {
      return { ok: false, error: `${field} must be a finite number.` };
    }
    if (n < min || n > max) {
      return { ok: false, error: `${field} must be between ${min} and ${max}.` };
    }
    return { ok: true, value: Math.round(n * 100) / 100 };
  };

  const tempCheck = parseNullableNumber(raw.temperatureC, 'temperatureC', -20, 80);
  if (!tempCheck.ok) return tempCheck;

  const humCheck = parseNullableNumber(raw.humidityPct, 'humidityPct', 0, 100);
  if (!humCheck.ok) return humCheck;

  const nh3Check = parseNullableNumber(raw.nh3Ppm, 'nh3Ppm', 0, 1000);
  if (!nh3Check.ok) return nh3Check;

  const rawSource = typeof raw.source === 'string' ? raw.source.trim() : 'hardware_mqtt';
  if (!ALLOWED_TELEMETRY_SOURCES.has(rawSource as ReadingSource)) {
    return { ok: false, error: `Unsupported telemetry source "${rawSource}".` };
  }

  const note =
    typeof raw.note === 'string' && raw.note.trim().length > 0
      ? raw.note.trim().slice(0, 500)
      : null;

  let recordedAt = new Date().toISOString();
  if (typeof raw.recordedAt === 'string' && raw.recordedAt.trim().length > 0) {
    const parsed = new Date(raw.recordedAt);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, error: 'recordedAt must be a valid ISO-8601 timestamp.' };
    }
    recordedAt = parsed.toISOString();
  }

  return {
    ok: true,
    data: {
      houseId,
      temperatureC: tempCheck.value,
      humidityPct: humCheck.value,
      nh3Ppm: nh3Check.value,
      source: rawSource as ReadingSource,
      note,
      recordedAt,
    },
  };
}

export interface ValidatedIngestPayload {
  houseId: string;
  tempC: number | null;
  rhPct: number | null;
  nh3Ppm: number | null;
  lightState: LightState;
  source: ReadingSource;
  note: string | null;
  recordedAt: string;
  sensorHealth: SensorHealth;
  faultReason: string | null;
}

/**
 * Validates the canonical hardware/manual ingestion JSON schema for POST /api/telemetry/ingest:
 * { house_id, temp_c, rh_pct, nh3_ppm, light_state, source, recorded_at, note? }
 *
 * Out-of-range or NaN/null sensor values are NOT dropped silently — they pass through
 * `detectSensorFault` and are explicitly flagged with `sensor_health: "out_of_range" | "nan_invalid"`.
 */
export function validateIngestPayload(
  body: unknown
): { ok: true; data: ValidatedIngestPayload } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const raw = body as Record<string, unknown>;
  const houseId = typeof raw.house_id === 'string' ? raw.house_id.trim() : '';
  if (!UUID_RE.test(houseId)) {
    return { ok: false, error: 'A valid UUID house_id is required.' };
  }

  const rawSourceInput =
    typeof raw.source === 'string' && raw.source.trim().length > 0
      ? raw.source.trim().toLowerCase()
      : 'hardware_mqtt';
  const normalizedSource: ReadingSource =
    rawSourceInput === 'manual' ? 'manual_entry' : (rawSourceInput as ReadingSource);
  if (!ALLOWED_TELEMETRY_SOURCES.has(normalizedSource)) {
    return {
      ok: false,
      error: `Unsupported source "${rawSourceInput}". Allowed: hardware_mqtt, manual, manual_entry, csv_import, json_import, simulation.`,
    };
  }

  const rawLight =
    typeof raw.light_state === 'string' && raw.light_state.trim().length > 0
      ? raw.light_state.trim().toLowerCase()
      : 'unknown';
  if (!ALLOWED_LIGHT_STATES.has(rawLight as LightState)) {
    return {
      ok: false,
      error: `Unsupported light_state "${rawLight}". Allowed: lights_on, lights_off, unknown.`,
    };
  }

  let recordedAt = new Date().toISOString();
  if (typeof raw.recorded_at === 'string' && raw.recorded_at.trim().length > 0) {
    const parsedDate = new Date(raw.recorded_at);
    if (Number.isNaN(parsedDate.getTime())) {
      return { ok: false, error: 'recorded_at must be a valid ISO-8601 timestamp.' };
    }
    recordedAt = parsedDate.toISOString();
  }

  const toMaybeFinite = (v: unknown): number | null => {
    if (v === undefined || v === null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : Number.NaN;
  };

  const tempCandidate = toMaybeFinite(raw.temp_c);
  const rhCandidate = toMaybeFinite(raw.rh_pct);

  let nh3Ppm: number | null = null;
  if (raw.nh3_ppm !== undefined && raw.nh3_ppm !== null && raw.nh3_ppm !== '') {
    const parsedNh3 = Number(raw.nh3_ppm);
    if (!Number.isFinite(parsedNh3) || parsedNh3 < 0 || parsedNh3 > 1000) {
      return { ok: false, error: 'nh3_ppm must be a finite number between 0 and 1000 (or null).' };
    }
    nh3Ppm = Math.round(parsedNh3 * 100) / 100;
  }

  const fault = detectSensorFault({
    temp_c: tempCandidate,
    rh_pct: rhCandidate,
  });

  const safeTemp =
    tempCandidate !== null && Number.isFinite(tempCandidate)
      ? Math.round(tempCandidate * 100) / 100
      : null;
  const safeRh =
    rhCandidate !== null && Number.isFinite(rhCandidate)
      ? Math.round(rhCandidate * 100) / 100
      : null;

  const note =
    typeof raw.note === 'string' && raw.note.trim().length > 0
      ? raw.note.trim().slice(0, 500)
      : null;

  return {
    ok: true,
    data: {
      houseId,
      tempC: safeTemp,
      rhPct: safeRh,
      nh3Ppm,
      lightState: rawLight as LightState,
      source: normalizedSource,
      note,
      recordedAt,
      sensorHealth: fault.sensor_health,
      faultReason: fault.reason ?? null,
    },
  };
}

export interface ManualReadingValidationResult {
  ok: true;
  data: {
    temperature: number;
    humidity: number;
    nh3Ppm: number | null;
    lightState: LightState;
    timestamp: string;
    note?: string;
    source: 'manual_entry';
    thi: number | null;
    sensorHealth: SensorHealth;
  };
}

/**
 * Validates the manual environmental reading form in EnvironmentView.tsx
 * using the canonical `detectSensorFault` limits (-5..60°C, 0..100% RH)
 * and computes THI immediately for inline confirmation.
 */
export function validateManualReadingInput(input: {
  temperatureText: string;
  humidityText: string;
  nh3Text?: string;
  lightState: LightState;
  timestampText: string;
  noteText?: string;
}): ManualReadingValidationResult | { ok: false; error: string; sensorHealth?: SensorHealth } {
  const tempRaw = input.temperatureText.trim();
  const humRaw = input.humidityText.trim();
  const nh3Raw = (input.nh3Text ?? '').trim();

  if (!tempRaw) {
    return { ok: false, error: 'Temperature (°C) is required.', sensorHealth: 'nan_invalid' };
  }
  if (!humRaw) {
    return { ok: false, error: 'Relative Humidity (% RH) is required.', sensorHealth: 'nan_invalid' };
  }

  const temp = Number(tempRaw);
  const hum = Number(humRaw);

  const fault = detectSensorFault({
    temp_c: temp,
    rh_pct: hum,
  });

  if (fault.sensor_health !== 'ok') {
    return {
      ok: false,
      sensorHealth: fault.sensor_health,
      error:
        fault.reason ??
        'Enter a valid temperature (-5°C to 60°C) and relative humidity (0% to 100%).',
    };
  }

  let nh3Ppm: number | null = null;
  if (nh3Raw !== '') {
    const parsedNh3 = Number(nh3Raw);
    if (!Number.isFinite(parsedNh3) || parsedNh3 < 0 || parsedNh3 > 1000) {
      return {
        ok: false,
        error: 'NH₃ / Ammonia must be between 0 and 1000 ppm (or leave blank).',
      };
    }
    nh3Ppm = Number(parsedNh3.toFixed(1));
  }

  const parsedDate = new Date(input.timestampText);
  if (Number.isNaN(parsedDate.getTime())) {
    return { ok: false, error: 'Select a valid reading timestamp.' };
  }

  const roundedTemp = Number(temp.toFixed(1));
  const roundedHum = Number(hum.toFixed(1));

  return {
    ok: true,
    data: {
      temperature: roundedTemp,
      humidity: roundedHum,
      nh3Ppm,
      lightState: ALLOWED_LIGHT_STATES.has(input.lightState) ? input.lightState : 'unknown',
      timestamp: parsedDate.toISOString(),
      note: (input.noteText ?? '').trim() || undefined,
      source: 'manual_entry',
      thi: calculateTHI(roundedTemp, roundedHum),
      sensorHealth: 'ok',
    },
  };
}

/**
 * Returns a concise uppercase source badge label for reading history rows.
 */
export function readingSourceBadgeText(
  source: ReadingSource
): 'MANUAL' | 'SIMULATED' | 'CSV' | 'HARDWARE' {
  if (source === 'hardware_mqtt') return 'HARDWARE';
  if (source === 'csv_import' || source === 'json_import') return 'CSV';
  if (source === 'manual_entry') return 'MANUAL';
  return 'SIMULATED';
}
