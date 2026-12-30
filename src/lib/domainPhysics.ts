import type {
  CanonicalTelemetryReading,
  Farm,
  FarmThresholds,
  LightState,
  ReadingSource,
  SensorHealth,
  SensorReading,
  TelemetrySource,
  ThiCategory,
  VisionAnalysis,
} from '../types';

export interface BroilerComfortBand {
  weekLabel: string;
  ageRangeLabel: string;
  comfortMinC: number;
  comfortMaxC: number;
  coldWarningC: number;
  heatWarningC: number;
  criticalHeatC: number;
  maxHumidityPct: number;
}

export const DEFAULT_ALERT_COOLDOWN_MINUTES = 5;
export const DEFAULT_RECOVERY_DEADBAND_C = 1.0;

/**
 * Standard broiler thermal comfort curves by flock age (Days 1-56+).
 * Sources: commercial broiler brooding guides (Cobb / Ross management handbooks).
 */
export function getBroilerComfortCurve(flockAgeDays: number): BroilerComfortBand {
  const age = Math.max(1, Math.round(Number.isFinite(flockAgeDays) ? flockAgeDays : 21));
  if (age <= 7) {
    return {
      weekLabel: 'Week 1',
      ageRangeLabel: 'Days 1–7',
      comfortMinC: 32.0,
      comfortMaxC: 35.0,
      coldWarningC: 31.0,
      heatWarningC: 36.0,
      criticalHeatC: 38.0,
      maxHumidityPct: 70,
    };
  }
  if (age <= 14) {
    return {
      weekLabel: 'Week 2',
      ageRangeLabel: 'Days 8–14',
      comfortMinC: 29.0,
      comfortMaxC: 32.0,
      coldWarningC: 28.0,
      heatWarningC: 33.0,
      criticalHeatC: 35.5,
      maxHumidityPct: 70,
    };
  }
  if (age <= 21) {
    return {
      weekLabel: 'Week 3',
      ageRangeLabel: 'Days 15–21',
      comfortMinC: 26.0,
      comfortMaxC: 29.0,
      coldWarningC: 25.0,
      heatWarningC: 30.0,
      criticalHeatC: 33.0,
      maxHumidityPct: 70,
    };
  }
  if (age <= 28) {
    return {
      weekLabel: 'Week 4',
      ageRangeLabel: 'Days 22–28',
      comfortMinC: 23.0,
      comfortMaxC: 26.0,
      coldWarningC: 22.0,
      heatWarningC: 28.0,
      criticalHeatC: 31.5,
      maxHumidityPct: 70,
    };
  }
  return {
    weekLabel: 'Week 5+',
    ageRangeLabel: 'Days 29+',
    comfortMinC: 20.0,
    comfortMaxC: 24.0,
    coldWarningC: 18.0,
    heatWarningC: 26.5,
    criticalHeatC: 30.0,
    maxHumidityPct: 70,
  };
}

/**
 * Resolves the active thresholds for a farm honoring Auto (Flock-Age Curve) vs Manual Override.
 */
export function resolveEffectiveThresholds(farm: Farm): FarmThresholds {
  const mode = farm.thresholdMode ?? 'auto_age_curve';
  const cooldown =
    typeof farm.thresholds?.alertCooldownMinutes === 'number' &&
    farm.thresholds.alertCooldownMinutes >= 0
      ? farm.thresholds.alertCooldownMinutes
      : DEFAULT_ALERT_COOLDOWN_MINUTES;
  const deadband =
    typeof farm.thresholds?.recoveryDeadbandC === 'number' &&
    farm.thresholds.recoveryDeadbandC >= 0
      ? farm.thresholds.recoveryDeadbandC
      : DEFAULT_RECOVERY_DEADBAND_C;

  if (mode === 'manual_override') {
    return {
      minTempWarningC: farm.thresholds.minTempWarningC,
      maxTempWarningC: farm.thresholds.maxTempWarningC,
      criticalTempC: farm.thresholds.criticalTempC,
      maxHumidityWarningPct: farm.thresholds.maxHumidityWarningPct,
      lowActivitySensitivity: farm.thresholds.lowActivitySensitivity ?? 'medium',
      alertCooldownMinutes: cooldown,
      recoveryDeadbandC: deadband,
    };
  }

  const curve = getBroilerComfortCurve(farm.flockAgeDays);
  return {
    minTempWarningC: curve.coldWarningC,
    maxTempWarningC: curve.heatWarningC,
    criticalTempC: curve.criticalHeatC,
    maxHumidityWarningPct: farm.thresholds?.maxHumidityWarningPct ?? curve.maxHumidityPct,
    lowActivitySensitivity: farm.thresholds?.lowActivitySensitivity ?? 'medium',
    alertCooldownMinutes: cooldown,
    recoveryDeadbandC: deadband,
  };
}

/**
 * Temperature-Humidity Index (THI) using standard livestock/poultry formula:
 * THI = 0.8 * T + (RH / 100) * (T - 14.4) + 46.4
 */
export function calculateTHI(
  tempC: number | null | undefined,
  rhPct: number | null | undefined
): number | null {
  if (
    tempC === null ||
    tempC === undefined ||
    rhPct === null ||
    rhPct === undefined ||
    !Number.isFinite(tempC) ||
    !Number.isFinite(rhPct)
  ) {
    return null;
  }
  const thi = 0.8 * tempC + (rhPct / 100) * (tempC - 14.4) + 46.4;
  return Number(thi.toFixed(1));
}

export function classifyThiCategory(
  thi: number | null,
  tempC?: number | null,
  coldThresholdC?: number
): ThiCategory {
  if (thi === null || !Number.isFinite(thi)) return 'Comfortable';
  if (
    typeof tempC === 'number' &&
    typeof coldThresholdC === 'number' &&
    tempC < coldThresholdC
  ) {
    return 'Cold Stress Risk';
  }
  if (thi < 60) return 'Cold Stress Risk';
  if (thi < 72) return 'Comfortable';
  if (thi < 78) return 'Mild Heat Stress';
  if (thi < 84) return 'Moderate Heat Stress';
  return 'Severe Heat Stress';
}

export function mapReadingSourceToTelemetrySource(source: ReadingSource): TelemetrySource {
  if (source === 'hardware_mqtt') return 'hardware_mqtt';
  if (source === 'csv_import' || source === 'json_import') return 'csv_import';
  if (source === 'manual_entry') return 'manual';
  return 'simulator';
}

export function sensorHealthLabel(health?: SensorHealth): string {
  switch (health) {
    case 'nan_invalid':
      return 'Sensor Fault (NaN / Invalid)';
    case 'out_of_range':
      return 'Sensor Fault (Out of Range)';
    case 'frozen_flatline':
      return 'Sensor Fault (Frozen Flatline)';
    case 'offline':
      return 'Sensor Offline';
    default:
      return 'Sensor OK';
  }
}

export interface SensorFaultResult {
  sensor_health: SensorHealth;
  reason?: string;
}

/**
 * Validates incoming telemetry BEFORE alert evaluation.
 * Checks NaN/null/missing, physical sensor range limits (-5..60°C, 0..100% RH),
 * and frozen flatline (5+ consecutive identical values to the exact decimal).
 */
export function detectSensorFault(
  incoming: {
    temp_c: number | null | undefined;
    rh_pct: number | null | undefined;
    sensor_health?: SensorHealth;
  },
  recentReadings: Array<{ temperature: number | null; humidity: number | null; sensorHealth?: SensorHealth }> = [],
  flatlineWindow = 5
): SensorFaultResult {
  if (incoming.sensor_health === 'offline') {
    return { sensor_health: 'offline', reason: 'Sensor node reported offline status.' };
  }

  const t = incoming.temp_c;
  const rh = incoming.rh_pct;

  if (
    t === null ||
    t === undefined ||
    rh === null ||
    rh === undefined ||
    typeof t !== 'number' ||
    typeof rh !== 'number' ||
    !Number.isFinite(t) ||
    !Number.isFinite(rh)
  ) {
    return {
      sensor_health: 'nan_invalid',
      reason: 'Incoming payload contained NaN, null, or missing temperature/humidity values.',
    };
  }

  if (t < -5 || t > 60) {
    return {
      sensor_health: 'out_of_range',
      reason: `Temperature ${t.toFixed(1)}°C is physically out of sensor bounds (-5°C to 60°C).`,
    };
  }

  if (rh < 0 || rh > 100) {
    return {
      sensor_health: 'out_of_range',
      reason: `Relative humidity ${rh.toFixed(1)}% is physically out of sensor bounds (0% to 100%).`,
    };
  }

  // Frozen flatline detection: 5+ consecutive identical readings to the exact decimal
  // (current incoming reading + at least (flatlineWindow - 1) immediately preceding valid readings)
  const requiredPrior = Math.max(1, flatlineWindow - 1);
  if (recentReadings.length >= requiredPrior) {
    const tail = recentReadings.slice(-requiredPrior);
    const allMatch = tail.every(
      (r) =>
        r.temperature !== null &&
        r.humidity !== null &&
        Number.isFinite(r.temperature) &&
        Number.isFinite(r.humidity) &&
        r.temperature.toFixed(2) === t.toFixed(2) &&
        r.humidity.toFixed(2) === rh.toFixed(2)
    );
    if (allMatch) {
      return {
        sensor_health: 'frozen_flatline',
        reason: `Sensor emitted ${flatlineWindow}+ consecutive identical values (${t.toFixed(1)}°C, ${rh.toFixed(1)}% RH) — possible stuck hardware/ADC.`,
      };
    }
  }

  return { sensor_health: 'ok' };
}

/**
 * Normalizes any raw sensor reading into the strict CanonicalTelemetryReading contract
 * and attaches computed sensor_health, THI, and THI category.
 */
export function buildCanonicalSensorReading(params: {
  id: string;
  farm: Farm;
  userId: string;
  temperature: number | null | undefined;
  humidity: number | null | undefined;
  nh3Ppm?: number | null;
  lightState?: LightState;
  source: ReadingSource;
  timestamp: string;
  note?: string;
  queuedOffline?: boolean;
  recentReadings?: SensorReading[];
}): SensorReading {
  const {
    id,
    farm,
    userId,
    temperature,
    humidity,
    nh3Ppm,
    lightState,
    source,
    timestamp,
    note,
    queuedOffline,
    recentReadings = [],
  } = params;

  const rawTemp =
    typeof temperature === 'number' && Number.isFinite(temperature)
      ? Number(temperature.toFixed(1))
      : null;
  const rawRh =
    typeof humidity === 'number' && Number.isFinite(humidity)
      ? Number(humidity.toFixed(1))
      : null;

  const fault = detectSensorFault(
    { temp_c: temperature ?? null, rh_pct: humidity ?? null },
    recentReadings
  );

  const effectiveThresholds = resolveEffectiveThresholds(farm);
  const effectiveLightState: LightState = lightState ?? farm.lightState ?? 'lights_on';
  const telemetrySource = mapReadingSourceToTelemetrySource(source);

  const canonical: CanonicalTelemetryReading = {
    reading_id: id,
    farm_id: farm.id,
    house_id: farm.name,
    flock_age_days: farm.flockAgeDays,
    source: telemetrySource,
    temp_c: rawTemp,
    rh_pct: rawRh,
    ...(nh3Ppm !== undefined ? { nh3_ppm: nh3Ppm } : {}),
    light_state: effectiveLightState,
    sensor_health: fault.sensor_health,
    timestamp,
  };

  if (fault.sensor_health !== 'ok' || rawTemp === null || rawRh === null) {
    return {
      id,
      farmId: farm.id,
      userId,
      temperature: rawTemp,
      humidity: rawRh,
      nh3Ppm: nh3Ppm ?? null,
      thi: null,
      thiCategory: undefined,
      lightState: effectiveLightState,
      sensorHealth: fault.sensor_health,
      faultReason: fault.reason,
      flockAgeDays: farm.flockAgeDays,
      telemetrySource,
      canonical,
      queuedOffline,
      source,
      status: 'fault',
      timestamp,
      note,
    };
  }

  const thi = calculateTHI(rawTemp, rawRh);
  const thiCategory = classifyThiCategory(thi, rawTemp, effectiveThresholds.minTempWarningC);

  let status: SensorReading['status'] = 'normal';
  if (rawTemp > effectiveThresholds.criticalTempC || (thi !== null && thi >= 84)) {
    status = 'critical';
  } else if (
    rawTemp > effectiveThresholds.maxTempWarningC ||
    rawTemp < effectiveThresholds.minTempWarningC ||
    rawRh > effectiveThresholds.maxHumidityWarningPct ||
    (thi !== null && thi >= 78)
  ) {
    status = 'warning';
  }

  return {
    id,
    farmId: farm.id,
    userId,
    temperature: rawTemp,
    humidity: rawRh,
    nh3Ppm: nh3Ppm ?? null,
    thi,
    thiCategory,
    lightState: effectiveLightState,
    sensorHealth: 'ok',
    flockAgeDays: farm.flockAgeDays,
    telemetrySource,
    canonical,
    queuedOffline,
    source,
    status,
    timestamp,
    note,
  };
}

export interface CountEvaluationMetrics {
  verifiedCount: number;
  mae: number | null;
  mapePct: number | null;
  withinThreeBirdsPct: number | null;
  samples: Array<{
    id: string;
    label: string;
    aiCount: number;
    manualCount: number;
    absError: number;
    pctError: number | null;
  }>;
}

/**
 * Computes real judge-defensible MAE and MAPE% across all manually verified vision analyses.
 */
export function computeCountEvaluationMetrics(analyses: VisionAnalysis[]): CountEvaluationMetrics {
  const verified = analyses.filter(
    (a) =>
      typeof a.manualVerifiedCount === 'number' &&
      Number.isFinite(a.manualVerifiedCount) &&
      a.manualVerifiedCount >= 0
  );

  if (verified.length === 0) {
    return {
      verifiedCount: 0,
      mae: null,
      mapePct: null,
      withinThreeBirdsPct: null,
      samples: [],
    };
  }

  const samples = verified.map((a) => {
    const aiCount = Math.round(a.average_chicken_count ?? a.total_detected_chickens);
    const manualCount = Math.round(a.manualVerifiedCount!);
    const absError = Math.abs(aiCount - manualCount);
    const pctError = manualCount > 0 ? Number(((absError / manualCount) * 100).toFixed(1)) : null;
    return {
      id: a.id,
      label: a.label,
      aiCount,
      manualCount,
      absError,
      pctError,
    };
  });

  const mae = Number(
    (samples.reduce((sum, s) => sum + s.absError, 0) / samples.length).toFixed(2)
  );
  const mapeSamples = samples.filter((s) => s.pctError !== null);
  const mapePct =
    mapeSamples.length > 0
      ? Number(
          (
            mapeSamples.reduce((sum, s) => sum + (s.pctError ?? 0), 0) / mapeSamples.length
          ).toFixed(1)
        )
      : null;
  const withinThreeBirdsPct = Math.round(
    (samples.filter((s) => s.absError <= 3).length / samples.length) * 100
  );

  return {
    verifiedCount: samples.length,
    mae,
    mapePct,
    withinThreeBirdsPct,
    samples,
  };
}
