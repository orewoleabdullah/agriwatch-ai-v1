import type {
  ActivityLevel,
  AlertItem,
  AnalyzedFrame,
  BehaviorPattern,
  BehaviorSignal,
  BoundingDetection,
  CorrelationInsight,
  CountReliability,
  DroppingAnomalyCheck,
  DroppingCheck,
  DroppingVisibility,
  Farm,
  FarmThresholds,
  FlockDensity,
  OcclusionLevel,
  ParseResult,
  ParsedReadingRow,
  ReadingSource,
  ReadingSourceLabel,
  ReadingStatus,
  SensorReading,
  VisionAnalysis,
  ZoneCounts,
  ZoneDistribution,
} from '../types';

import {
  calculateTHI,
  classifyThiCategory,
  DEFAULT_ALERT_COOLDOWN_MINUTES,
  DEFAULT_RECOVERY_DEADBAND_C,
  getBroilerComfortCurve,
  resolveEffectiveThresholds,
  sensorHealthLabel,
} from './domainPhysics';

export {
  calculateTHI,
  classifyThiCategory,
  getBroilerComfortCurve,
  resolveEffectiveThresholds,
  sensorHealthLabel,
};

export const NON_DIAGNOSTIC_NOTE =
  'Visual & sensor-fusion check only — AgriWatch AI flags early warning signs for inspection and cannot diagnose poultry diseases.';

export function isSimulatedSource(source: ReadingSource): boolean {
  return (
    source === 'simulation' ||
    source === 'replay_stream' ||
    source === 'live_adjustment'
  );
}

export function readingSourceLabel(source: ReadingSource): ReadingSourceLabel {
  if (source === 'hardware_mqtt') {
    return 'Hardware MQTT';
  }
  if (source === 'simulation') {
    return 'Simulated';
  }
  if (source === 'csv_import' || source === 'json_import') {
    return 'CSV Import';
  }
  if (source === 'replay_stream' || source === 'live_adjustment') {
    return 'Simulated Stream';
  }
  return 'Manual Entry';
}

export function describeThresholdBreach(reading: SensorReading, farm: Farm): string {
  const health = reading.sensorHealth ?? 'ok';
  if (health !== 'ok' || reading.temperature === null || reading.humidity === null) {
    return `${sensorHealthLabel(health)}${reading.faultReason ? ` — ${reading.faultReason}` : ''}`;
  }
  const eff = resolveEffectiveThresholds(farm);
  const ageTag = `Day ${farm.flockAgeDays}`;
  if (reading.temperature > eff.criticalTempC) {
    return `Temp ${reading.temperature.toFixed(1)}°C > ${eff.criticalTempC.toFixed(1)}°C Critical (${ageTag})`;
  }
  if (reading.temperature > eff.maxTempWarningC) {
    return `Temp ${reading.temperature.toFixed(1)}°C > ${eff.maxTempWarningC.toFixed(1)}°C Heat Warning (${ageTag})`;
  }
  if (reading.temperature < eff.minTempWarningC) {
    return `Temp ${reading.temperature.toFixed(1)}°C < ${eff.minTempWarningC.toFixed(1)}°C Cold Warning (${ageTag})`;
  }
  const thi = reading.thi ?? calculateTHI(reading.temperature, reading.humidity);
  if (thi !== null && thi >= 84) {
    return `THI ${thi.toFixed(1)} >= 84.0 Severe Heat Stress (${ageTag})`;
  }
  if (thi !== null && thi >= 78) {
    return `THI ${thi.toFixed(1)} >= 78.0 Moderate Heat Stress (${ageTag})`;
  }
  if (reading.humidity > eff.maxHumidityWarningPct) {
    return `Humidity ${reading.humidity.toFixed(0)}% > ${eff.maxHumidityWarningPct}% Warning (${ageTag})`;
  }
  return `Within ${ageTag} comfort limits (${eff.minTempWarningC.toFixed(1)}–${eff.maxTempWarningC.toFixed(1)}°C, ≤${eff.maxHumidityWarningPct}% RH)`;
}

export function normalizeFlockDensity(raw: unknown): FlockDensity {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'low' || val === 'moderate' || val === 'high' || val === 'very_dense') {
    return val;
  }
  return 'moderate';
}

export function normalizeOcclusionLevel(raw: unknown): OcclusionLevel {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'minimal' || val === 'moderate' || val === 'heavy') {
    return val;
  }
  return 'moderate';
}

export function normalizeCountReliability(
  raw: unknown,
  density?: FlockDensity,
  occlusion?: OcclusionLevel
): CountReliability {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'high' || val === 'medium' || val === 'low') {
    // Guardrail: never claim high count reliability on heavy occlusion or very dense flocks
    if (val === 'high' && (occlusion === 'heavy' || density === 'very_dense')) {
      return 'medium';
    }
    return val;
  }
  if (occlusion === 'heavy' || density === 'very_dense') return 'low';
  if (occlusion === 'moderate' || density === 'high') return 'medium';
  return 'high';
}

export function normalizeEstimatedRange(raw: unknown, boxedCount: number): string {
  const text = String(raw ?? '').trim();
  if (text && /\d/.test(text)) return text;
  return String(Math.max(0, Math.round(boxedCount)));
}

export function countReliabilityLabel(reliability?: CountReliability): string {
  if (reliability === 'high') return 'High';
  if (reliability === 'medium') return 'Medium';
  return 'Low — Crowded Scene';
}

export function flockDensityLabel(density?: FlockDensity): string {
  switch (density) {
    case 'low':
      return 'Low density';
    case 'moderate':
      return 'Moderate density';
    case 'high':
      return 'High density';
    case 'very_dense':
      return 'Very dense';
    default:
      return 'Moderate density';
  }
}

export function occlusionLevelLabel(occlusion?: OcclusionLevel): string {
  switch (occlusion) {
    case 'minimal':
      return 'Minimal occlusion';
    case 'heavy':
      return 'Heavy occlusion';
    default:
      return 'Moderate occlusion';
  }
}

/**
 * Returns true when estimated_total_range conveys a wider or notably higher flock count
 * than the individually boxed detection count.
 */
export function rangeDiffersSignificantly(
  estimatedRange: string | undefined,
  boxedCount: number
): boolean {
  if (!estimatedRange) return false;
  const cleaned = estimatedRange.trim();
  if (!cleaned) return false;
  if (cleaned.includes('+')) return true;
  const nums = cleaned.match(/\d+/g)?.map(Number).filter(Number.isFinite) ?? [];
  if (nums.length === 0) return false;
  const maxVal = Math.max(...nums);
  if (nums.length >= 2 && Math.max(...nums) !== Math.min(...nums)) {
    return maxVal - boxedCount >= 2 || maxVal >= boxedCount * 1.2;
  }
  return Math.abs(maxVal - boxedCount) >= 2;
}

export function assignZone(box: [number, number, number, number]): 'left' | 'center' | 'right' {
  const [, xmin, , xmax] = box;
  const centerX = (xmin + xmax) / 2;
  if (centerX < 333) return 'left';
  if (centerX <= 666) return 'center';
  return 'right';
}

export function normalizeDetections(
  rawDetections: Array<{
    box_2d: number[];
    confidence: number;
    label?: string;
  }>
): BoundingDetection[] {
  return rawDetections
    .filter((d) => Array.isArray(d.box_2d) && d.box_2d.length === 4)
    .map((d) => {
      const r0 = Number(d.box_2d[0]);
      const r1 = Number(d.box_2d[1]);
      const r2 = Number(d.box_2d[2]);
      const r3 = Number(d.box_2d[3]);
      const safeY0 = Number.isFinite(r0) ? r0 : 0;
      const safeX0 = Number.isFinite(r1) ? r1 : 0;
      const safeY1 = Number.isFinite(r2) ? r2 : safeY0;
      const safeX1 = Number.isFinite(r3) ? r3 : safeX0;
      const ymin = clamp(Math.min(safeY0, safeY1), 0, 990);
      const xmin = clamp(Math.min(safeX0, safeX1), 0, 990);
      const ymax = clamp(Math.max(safeY0, safeY1), ymin + 10, 1000);
      const xmax = clamp(Math.max(safeX0, safeX1), xmin + 10, 1000);
      const box: [number, number, number, number] = [ymin, xmin, ymax, xmax];
      const conf = clamp(Number(d.confidence) || 0, 0.05, 1.0);
      return {
        box_2d: box,
        confidence: Number(conf.toFixed(2)),
        label: d.label || 'chicken',
        zone: assignZone(box),
      };
    });
}

export function filterChickenDetections(detections: BoundingDetection[]): BoundingDetection[] {
  return detections.filter((d) => d.label !== 'dropping_anomaly');
}

export function normalizeBehaviorSignals(raw: unknown): BehaviorSignal[] {
  const allowed: BehaviorSignal[] = [
    'huddling',
    'dispersed',
    'panting_or_wing_spreading',
    'reduced_movement',
    'normal_active',
  ];
  if (!Array.isArray(raw)) return ['normal_active'];
  const cleaned = raw
    .map((item) => String(item || '').trim())
    .filter((item): item is BehaviorSignal => allowed.includes(item as BehaviorSignal));
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : ['normal_active'];
}

export function normalizeBehaviorPattern(raw: unknown): BehaviorPattern {
  const allowed: BehaviorPattern[] = [
    'normal_dispersed',
    'huddling_cluster',
    'corner_crowding',
    'heat_spread_panting',
    'reduced_activity',
    'mixed_unclear',
  ];
  const val = String(raw || '').trim();
  return allowed.includes(val as BehaviorPattern)
    ? (val as BehaviorPattern)
    : 'mixed_unclear';
}

export function behaviorPatternLabel(pattern: BehaviorPattern): string {
  switch (pattern) {
    case 'normal_dispersed':
      return 'Normal Dispersed';
    case 'huddling_cluster':
      return 'Huddling Cluster';
    case 'corner_crowding':
      return 'Corner Crowding';
    case 'heat_spread_panting':
      return 'Heat Spread / Panting';
    case 'reduced_activity':
      return 'Reduced Activity';
    default:
      return 'Mixed / Unclear';
  }
}

export function deriveBehaviorSignalsFromPattern(
  pattern: BehaviorPattern,
  huddlingDetected: boolean
): BehaviorSignal[] {
  const set = new Set<BehaviorSignal>();
  if (huddlingDetected || pattern === 'huddling_cluster' || pattern === 'corner_crowding') {
    set.add('huddling');
  }
  if (pattern === 'heat_spread_panting') {
    set.add('panting_or_wing_spreading');
    set.add('dispersed');
  }
  if (pattern === 'reduced_activity') {
    set.add('reduced_movement');
  }
  if (pattern === 'normal_dispersed' && !huddlingDetected) {
    set.add('normal_active');
  }
  return set.size > 0 ? Array.from(set) : ['normal_active'];
}

export function normalizeDroppingCheckV2(raw: unknown): DroppingCheck {
  if (!raw || typeof raw !== 'object') {
    return {
      visibility: 'insufficient',
      anomaly_detected: false,
      visual_note: 'Floor/litter visibility insufficient to assess droppings.',
    };
  }
  const obj = raw as {
    visibility?: unknown;
    anomaly_detected?: unknown;
    visual_note?: unknown;
    detected?: unknown;
    note?: unknown;
  };
  const rawVis = String(obj.visibility || '').trim();
  const visibility: DroppingVisibility =
    rawVis === 'clear' || rawVis === 'partial' || rawVis === 'insufficient'
      ? rawVis
      : 'insufficient';
  const rawDetected = Boolean(obj.anomaly_detected ?? obj.detected);
  // Strict guardrail: if floor visibility is insufficient, anomaly_detected must be false.
  const anomaly_detected = visibility === 'insufficient' ? false : rawDetected;
  const noteText = String(obj.visual_note ?? obj.note ?? '').trim();
  const fallbackNote =
    visibility === 'insufficient'
      ? 'Floor/litter visibility is insufficient to assess droppings.'
      : anomaly_detected
      ? 'Unusual discoloration, wetness, or atypical dropping patch visually observed — requires human/vet inspection.'
      : 'No obvious dropping anomaly spotted in the visible litter (visual check only).';
  return {
    visibility,
    anomaly_detected,
    visual_note: noteText || fallbackNote,
  };
}

export function droppingCheckToLegacy(check: DroppingCheck): DroppingAnomalyCheck {
  return {
    detected: check.visibility !== 'insufficient' && check.anomaly_detected,
    note: check.visual_note,
  };
}

export function normalizeDroppingCheck(raw: unknown): DroppingAnomalyCheck {
  if (!raw || typeof raw !== 'object') {
    return {
      detected: false,
      note: 'No unusual droppings visually spotted in frame (visual check only).',
    };
  }
  const obj = raw as { detected?: unknown; note?: unknown };
  const detected = Boolean(obj.detected);
  const note = String(obj.note || '').trim();
  return {
    detected,
    note:
      note ||
      (detected
        ? 'Possible unusual discoloration or wet dropping area visually spotted — requires human/vet inspection.'
        : 'No unusual droppings visually spotted in frame (visual check only).'),
  };
}

export function calculateDistribution(detections: BoundingDetection[]): ZoneDistribution {
  const birdDetections = filterChickenDetections(detections);
  const counts = { left: 0, center: 0, right: 0 };
  for (const det of birdDetections) {
    counts[det.zone] += 1;
  }
  const total = birdDetections.length;
  if (total === 0) {
    return {
      counts,
      percentages: { left: 0, center: 0, right: 0 },
      dominantZone: 'balanced',
      maxZonePct: 0,
    };
  }

  const leftPct = Math.round((counts.left / total) * 100);
  const centerPct = Math.round((counts.center / total) * 100);
  const rightPct = Math.max(0, 100 - leftPct - centerPct);

  const maxZonePct = Math.max(leftPct, centerPct, rightPct);
  let dominantZone: ZoneDistribution['dominantZone'] = 'balanced';
  if (maxZonePct > 50) {
    if (centerPct === maxZonePct) dominantZone = 'center';
    else if (leftPct === maxZonePct) dominantZone = 'left';
    else dominantZone = 'right';
  }

  return {
    counts,
    percentages: { left: leftPct, center: centerPct, right: rightPct },
    dominantZone,
    maxZonePct,
  };
}

export function normalizeZoneCounts(raw: unknown): ZoneCounts | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as { left?: unknown; center?: unknown; right?: unknown };
  const hasAny =
    Number.isFinite(Number(obj.left)) ||
    Number.isFinite(Number(obj.center)) ||
    Number.isFinite(Number(obj.right));
  if (!hasAny) return undefined;
  const toInt = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  };
  return {
    left: toInt(obj.left),
    center: toInt(obj.center),
    right: toInt(obj.right),
  };
}

export function calculateDistributionFromZoneCounts(counts: ZoneCounts): ZoneDistribution {
  const safeCounts: ZoneCounts = {
    left: Math.max(0, Math.round(counts.left || 0)),
    center: Math.max(0, Math.round(counts.center || 0)),
    right: Math.max(0, Math.round(counts.right || 0)),
  };
  const total = safeCounts.left + safeCounts.center + safeCounts.right;
  if (total === 0) {
    return {
      counts: safeCounts,
      percentages: { left: 0, center: 0, right: 0 },
      dominantZone: 'balanced',
      maxZonePct: 0,
    };
  }
  const leftPct = Math.round((safeCounts.left / total) * 100);
  const centerPct = Math.round((safeCounts.center / total) * 100);
  const rightPct = Math.max(0, 100 - leftPct - centerPct);
  const maxZonePct = Math.max(leftPct, centerPct, rightPct);
  let dominantZone: ZoneDistribution['dominantZone'] = 'balanced';
  if (maxZonePct > 50) {
    if (centerPct === maxZonePct) dominantZone = 'center';
    else if (leftPct === maxZonePct) dominantZone = 'left';
    else dominantZone = 'right';
  }
  return {
    counts: safeCounts,
    percentages: { left: leftPct, center: centerPct, right: rightPct },
    dominantZone,
    maxZonePct,
  };
}

export function calculateAverageConfidence(detections: BoundingDetection[]): number {
  const birdDetections = filterChickenDetections(detections);
  if (birdDetections.length === 0) return 0;
  const sum = birdDetections.reduce((acc, d) => acc + d.confidence, 0);
  return Number((sum / birdDetections.length).toFixed(2));
}

export function classifyReadingStatus(
  temperature: number | null,
  humidity: number | null,
  thresholds: FarmThresholds,
  sensorHealth: SensorReading['sensorHealth'] = 'ok'
): ReadingStatus {
  if (
    sensorHealth !== 'ok' ||
    temperature === null ||
    humidity === null ||
    !Number.isFinite(temperature) ||
    !Number.isFinite(humidity)
  ) {
    return 'fault';
  }
  const minTemp = thresholds.minTempWarningC ?? 22;
  const thi = calculateTHI(temperature, humidity);
  if (temperature > thresholds.criticalTempC || (thi !== null && thi >= 84)) return 'critical';
  if (
    temperature > thresholds.maxTempWarningC ||
    temperature < minTemp ||
    humidity > thresholds.maxHumidityWarningPct ||
    (thi !== null && thi >= 78)
  ) {
    return 'warning';
  }
  return 'normal';
}

export function behaviorSignalLabel(signal: BehaviorSignal): string {
  switch (signal) {
    case 'huddling':
      return 'Huddling';
    case 'dispersed':
      return 'Dispersed';
    case 'panting_or_wing_spreading':
      return 'Panting / Wing Spread';
    case 'reduced_movement':
      return 'Reduced Movement';
    default:
      return 'Normal Active';
  }
}

function summarizeCameraObservation(analysis: VisionAnalysis | undefined): string {
  if (!analysis) {
    return 'Vision data pending — upload media or enable camera to unlock correlated behavioral + environmental insights.';
  }
  if (analysis.no_poultry_in_frame) {
    return analysis.non_poultry_detected
      ? 'No poultry detected in frame (non-poultry object/animal excluded).'
      : 'No poultry detected in frame.';
  }
  const count = analysis.average_chicken_count ?? analysis.total_detected_chickens;
  const boxedCount = Math.round(count);
  const rangeText =
    analysis.estimated_total_range &&
    (analysis.count_reliability === 'low' ||
      rangeDiffersSignificantly(analysis.estimated_total_range, boxedCount))
      ? ` (est. flock range: ${analysis.estimated_total_range})`
      : '';
  const dist = analysis.distribution.percentages;
  const isSingleZoneCluster =
    (analysis.distribution.maxZonePct ?? 0) > 65 && (analysis.total_detected_chickens ?? 0) >= 3;
  const patternText = analysis.behavior_pattern
    ? (analysis.behavior_pattern === 'huddling_cluster' ||
        analysis.behavior_pattern === 'corner_crowding') &&
      !isSingleZoneCluster
      ? 'Uneven Distribution'
      : behaviorPatternLabel(analysis.behavior_pattern)
    : (analysis.behavior_signals ?? ['normal_active'])
        .map((sig) =>
          sig === 'huddling' && !isSingleZoneCluster
            ? 'Uneven Distribution'
            : behaviorSignalLabel(sig)
        )
        .join(', ');
  const dropCheck = analysis.dropping_check;
  const dropping =
    dropCheck?.visibility === 'insufficient'
      ? ' · Floor visibility insufficient'
      : dropCheck?.anomaly_detected || analysis.dropping_anomaly_check?.detected
      ? ' · Unusual droppings visually noted'
      : '';
  const excluded = analysis.non_poultry_detected ? ' · Non-poultry excluded' : '';
  return `${boxedCount} boxed${rangeText} (${dist.left}% L / ${dist.center}% C / ${dist.right}% R) · ${patternText} · Activity ${activityLabel(analysis.activity_level)}${dropping}${excluded}`;
}

function summarizeSensorReading(reading: SensorReading | undefined, farm: Farm): string {
  if (!reading) return 'No environmental sensor reading yet.';
  const health = reading.sensorHealth ?? 'ok';
  if (health !== 'ok' || reading.temperature === null || reading.humidity === null) {
    return `${sensorHealthLabel(health)} — ${reading.faultReason || 'Corrupted/invalid sensor payload rejected before alert evaluation.'}`;
  }
  const eff = resolveEffectiveThresholds(farm);
  const curve = getBroilerComfortCurve(farm.flockAgeDays);
  const thi = reading.thi ?? calculateTHI(reading.temperature, reading.humidity);
  const thiCat = reading.thiCategory ?? classifyThiCategory(thi, reading.temperature, eff.minTempWarningC);

  let thermalTag = 'Normal temp';
  if (reading.temperature > eff.criticalTempC) thermalTag = 'Critical high temp';
  else if (reading.temperature > eff.maxTempWarningC) thermalTag = 'Elevated temp';
  else if (reading.temperature < eff.minTempWarningC) thermalTag = 'Below cold limit';

  const humTag =
    reading.humidity > eff.maxHumidityWarningPct ? 'Elevated humidity' : 'Normal humidity';
  const thiText = thi !== null ? ` · THI ${thi.toFixed(1)} (${thiCat})` : '';

  return `${reading.temperature.toFixed(1)}°C (${thermalTag}, Day ${farm.flockAgeDays} target ${curve.comfortMinC}–${curve.comfortMaxC}°C) · ${reading.humidity.toFixed(0)}% RH (${humTag})${thiText}`;
}

/**
 * Pure Sensor-Fusion Correlation Engine:
 * Combines the latest camera observation + latest environmental reading (with flock-age curve,
 * THI, sensor-fault gating, and light-cycle awareness) to produce a correlated insight.
 */
export function correlateVisionAndSensors(
  analysis: VisionAnalysis | undefined,
  reading: SensorReading | undefined,
  farm: Farm
): CorrelationInsight {
  const validAnalysis =
    analysis && (!analysis.analysisStatus || analysis.analysisStatus === 'success')
      ? analysis
      : undefined;
  const eff = resolveEffectiveThresholds(farm);
  const curve = getBroilerComfortCurve(farm.flockAgeDays);
  const minTemp = eff.minTempWarningC;
  const { maxTempWarningC, criticalTempC, maxHumidityWarningPct } = eff;
  const effectiveLightState = reading?.lightState ?? farm.lightState ?? 'lights_on';
  const isLightsOff = effectiveLightState === 'lights_off';
  const nowIso = new Date().toISOString();
  const sensorHealth = reading?.sensorHealth ?? 'ok';
  const isSensorFault = Boolean(
    reading && (sensorHealth !== 'ok' || reading.temperature === null || reading.humidity === null)
  );
  const thi =
    reading && !isSensorFault
      ? reading.thi ?? calculateTHI(reading.temperature, reading.humidity)
      : null;
  const thiCategory =
    thi !== null ? reading?.thiCategory ?? classifyThiCategory(thi, reading?.temperature, minTemp) : undefined;

  const cameraSaw = summarizeCameraObservation(validAnalysis);
  const sensorsRead = summarizeSensorReading(reading, farm);
  const commonContext = {
    flockAgeDays: farm.flockAgeDays,
    lightState: effectiveLightState,
    sensorHealth: reading ? sensorHealth : undefined,
    thi,
    thiCategory,
  };
  const visionMeta = validAnalysis
    ? {
        countReliability: validAnalysis.count_reliability,
        estimatedTotalRange: validAnalysis.estimated_total_range,
        occlusionLevel: validAnalysis.occlusion_level,
        flockDensity: validAnalysis.flock_density,
        countUncertaintyNote: validAnalysis.count_uncertainty_note,
        nonPoultryDetected: validAnalysis.non_poultry_detected,
        noPoultryInFrame: validAnalysis.no_poultry_in_frame,
      }
    : {};
  const withMeta = (insight: CorrelationInsight): CorrelationInsight => ({
    ...insight,
    ...commonContext,
    ...visionMeta,
  });

  // Strict Hardware / Sensor Fault Guardrail:
  // NEVER report "Optimal" or trigger fake heat/cold stress alerts from corrupted readings!
  if (isSensorFault && reading) {
    return withMeta({
      farmId: farm.id,
      timestamp: reading.timestamp,
      title: `Hardware / Sensor Fault · ${sensorHealthLabel(sensorHealth)}`,
      severity: 'warning',
      confidenceLevel: 'high',
      fusionActive: false,
      missingInputs: validAnalysis ? ['sensor'] : ['vision', 'sensor'],
      readingSource: reading.source,
      cameraSaw,
      sensorsRead,
      recommendation: `${reading.faultReason ?? 'Sensor reading failed sanity validation.'} Environmental heat/cold alerts are suppressed until a valid sensor reading resumes. Inspect wiring, DHT22/ESP32 power, and MQTT node connectivity.`,
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceAnalysisId: validAnalysis?.id,
      sourceReadingId: reading.id,
    });
  }

  if (!validAnalysis && !reading) {
    return withMeta({
      farmId: farm.id,
      timestamp: nowIso,
      title: 'Awaiting Camera & Sensor Inputs',
      severity: 'normal',
      confidenceLevel: 'low',
      fusionActive: false,
      missingInputs: ['vision', 'sensor'],
      cameraSaw,
      sensorsRead,
      recommendation:
        'Missing both inputs: upload or inspect a poultry photo/video on CAM-01, and log or import a temperature & humidity reading to activate sensor fusion.',
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
    });
  }

  analysis = validAnalysis;
  const hasPoultry = Boolean(analysis && !analysis.no_poultry_in_frame);

  const signals = hasPoultry ? analysis?.behavior_signals ?? [] : [];
  const pattern = hasPoultry ? analysis?.behavior_pattern : undefined;
  const pct = analysis?.distribution.percentages ?? { left: 0, center: 0, right: 0 };
  const totalBirds = analysis?.total_detected_chickens ?? 0;
  const isZoneClustered =
    hasPoultry && (analysis?.distribution.maxZonePct ?? 0) > 65 && totalBirds >= 3;
  const isUnevenDistribution =
    hasPoultry &&
    !isZoneClustered &&
    totalBirds >= 3 &&
    ((analysis?.distribution.maxZonePct ?? 0) >= 50 ||
      (pct.center <= 15 && pct.left > 0 && pct.right > 0));
  const hasHuddling =
    hasPoultry &&
    (isZoneClustered ||
      Boolean(analysis?.huddling_detected) ||
      pattern === 'huddling_cluster' ||
      pattern === 'corner_crowding' ||
      signals.includes('huddling'));
  const hasPanting =
    hasPoultry &&
    (pattern === 'heat_spread_panting' || signals.includes('panting_or_wing_spreading'));
  const hasDispersed = hasPoultry && signals.includes('dispersed');
  // Light-Cycle Awareness: suppress false low-activity / lethargy signals when lights are off
  const hasReducedActivity =
    hasPoultry &&
    !isLightsOff &&
    (analysis?.activity_level === 'low' ||
      pattern === 'reduced_activity' ||
      signals.includes('reduced_movement'));
  const hasDroppingAnomaly = Boolean(
    analysis?.dropping_check
      ? analysis.dropping_check.visibility !== 'insufficient' &&
          analysis.dropping_check.anomaly_detected
      : analysis?.dropping_anomaly_check?.detected
  );

  const validTemp = reading && reading.temperature !== null ? reading.temperature : null;
  const validHum = reading && reading.humidity !== null ? reading.humidity : null;
  const isLowTemp = validTemp !== null && validTemp < minTemp;
  const isHighTemp =
    (validTemp !== null && validTemp > maxTempWarningC) || (thi !== null && thi >= 78);
  const isCritTemp =
    (validTemp !== null && validTemp > criticalTempC) || (thi !== null && thi >= 84);
  const isHighHumidity = validHum !== null && validHum > maxHumidityWarningPct;

  const attachVisionMeta = (ins: CorrelationInsight): CorrelationInsight => withMeta(ins);
  const thiBadge = thi !== null ? ` (THI ${thi.toFixed(1)})` : '';
  const ageContext = `at Day ${farm.flockAgeDays} (target ${curve.comfortMinC}–${curve.comfortMaxC}°C)`;

  // 1. Both camera & sensor present — true sensor fusion
  if (analysis && reading && validTemp !== null && validHum !== null) {
    if (hasHuddling && isLowTemp) {
      const domZone = analysis.distribution.dominantZone !== 'balanced'
        ? ` in ${analysis.distribution.dominantZone} zone`
        : '';
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: `High-Confidence Cold Stress Risk`,
        severity: validTemp < minTemp - 3 ? 'critical' : 'warning',
        confidenceLevel: 'high',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation: `${validTemp.toFixed(1)}°C / ${validHum.toFixed(0)}% RH${thiBadge} ${ageContext} + Huddling detected${domZone}. Check brooder heater, drafts, and side curtains immediately.`,
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if ((hasPanting || hasDispersed) && isHighTemp) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'High-Confidence Heat Stress Warning',
        severity: isCritTemp ? 'critical' : 'warning',
        confidenceLevel: 'high',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Birds show heat-avoidance posture/dispersion while house temperature exceeds threshold. Verify exhaust fans, cooling pads, curtain openings, and cool drinker water immediately.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (hasReducedActivity && (isHighTemp || isHighHumidity)) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'High-Confidence Thermal Lethargy Warning',
        severity: isCritTemp ? 'critical' : 'warning',
        confidenceLevel: 'high',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Low flock movement coincides with elevated heat or humidity. Walk the pen to check airflow, water pressure, litter moisture, and bird responsiveness.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (hasDroppingAnomaly) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'Hygiene / Health Check Alert',
        severity: isHighHumidity ? 'critical' : 'warning',
        confidenceLevel: isHighHumidity ? 'high' : 'medium',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Visual irregularity detected in droppings. This system cannot diagnose disease—please inspect the litter and consult a veterinarian if persistent.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (hasHuddling && !isLowTemp && !isHighTemp) {
      const title = isZoneClustered
        ? 'Zone Clustering / Potential Huddling'
        : isUnevenDistribution
        ? 'Uneven Distribution'
        : hasReducedActivity
        ? 'Low Activity Observation'
        : 'Low-Confidence Behavioural Observation';
      const severity = !isZoneClustered && isUnevenDistribution ? 'info' : 'warning';
      const recommendation = isZoneClustered
        ? 'More than 65% of visible birds are grouped in a single zone, though temperature is within normal range. Check for localized drafts, feeder crowding, or resting pattern.'
        : isUnevenDistribution
        ? `Flock distribution is uneven (${pct.left}% L / ${pct.center}% C / ${pct.right}% R) without exceeding the >65% single-zone clustering threshold, and temperature is normal. Check feeder placement, water access, or overhead lighting balance.`
        : hasReducedActivity
        ? 'Observed flock activity is low while birds remain spread across zones and temperature is within normal range. Verify resting cycle, feed access, and drinker flow.'
        : 'Birds show localized grouping signals without exceeding the >65% single-zone threshold, and temperature is within normal range. Check for localized drafts, feeder crowding, or resting pattern.';
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title,
        severity,
        confidenceLevel: 'low',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation,
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (isCritTemp || isHighTemp) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: isCritTemp ? 'Critical Heat Threshold Breach' : 'Elevated Temperature Warning',
        severity: isCritTemp ? 'critical' : 'warning',
        confidenceLevel: 'medium',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Temperature exceeds configured threshold though panting/dispersion was not strongly detected on camera yet. Inspect ventilation and watch the next frame.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (isLowTemp) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'Low Temperature Warning',
        severity: 'warning',
        confidenceLevel: 'medium',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'House temperature is below the minimum comfort limit while flock spacing appears balanced so far. Check brooder heater output and curtain seals before huddling starts.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (isHighHumidity) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'Elevated Humidity / Litter Risk',
        severity: validHum > maxHumidityWarningPct + 10 ? 'critical' : 'warning',
        confidenceLevel: 'medium',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Relative humidity is above target threshold. Inspect litter moisture near drinker lines and verify minimum ventilation exchange.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (hasReducedActivity) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'Low Activity Observation',
        severity: 'warning',
        confidenceLevel: 'low',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Observed flock activity is low while birds are spread across zones and temperature/humidity are normal. Verify if birds are in a normal resting cycle, or check feed and water lines.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (isUnevenDistribution && !isLowTemp && !isHighTemp) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'Uneven Distribution',
        severity: 'info',
        confidenceLevel: 'low',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation: `Flock distribution is uneven (${pct.left}% L / ${pct.center}% C / ${pct.right}% R) below the >65% single-zone clustering threshold while temperature and humidity are normal. Check feeder placement, water access, or lighting uniformity.`,
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (isLightsOff && analysis.activity_level === 'low') {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'Resting Period (Lights Off)',
        severity: 'normal',
        confidenceLevel: 'high',
        fusionActive: true,
        missingInputs: [],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Resting period (lights off) — low movement expected. Environmental readings remain within the active flock-age comfort range.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    if (analysis.no_poultry_in_frame) {
      return attachVisionMeta({
        farmId: farm.id,
        timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
        title: 'No Poultry Detected in Frame',
        severity: 'normal',
        confidenceLevel: 'high',
        fusionActive: false,
        missingInputs: ['vision'],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'CAM-01 reported no chickens in this frame (non-poultry subjects excluded). House environment is within comfort thresholds; upload or capture a coop frame showing birds for behavioral fusion.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading.id,
      });
    }

    return attachVisionMeta({
      farmId: farm.id,
      timestamp: reading.timestamp > analysis.timestamp ? reading.timestamp : analysis.timestamp,
      title: 'Correlated Status: Optimal',
      severity: 'normal',
      confidenceLevel: 'high',
      fusionActive: true,
      missingInputs: [],
      readingSource: reading.source,
      cameraSaw,
      sensorsRead,
      recommendation:
        'Both camera observations and environmental sensors align within target comfort thresholds. Continue live monitoring.',
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceAnalysisId: analysis.id,
      sourceReadingId: reading.id,
    });
  }

  // 2. Sensor-only fallback (fusion NOT active — missing vision analysis)
  if (reading && !analysis) {
    if (isCritTemp || isHighTemp) {
      return withMeta({
        farmId: farm.id,
        timestamp: reading.timestamp,
        title: isCritTemp ? 'Critical High Temperature (Sensor Only)' : 'Elevated Temperature (Sensor Only)',
        severity: isCritTemp ? 'critical' : 'warning',
        confidenceLevel: 'medium',
        fusionActive: false,
        missingInputs: ['vision'],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Sensor fusion paused (missing valid CAM-01 vision analysis). Temperature exceeded threshold — inspect the pen or run a camera inspection to correlate posture.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceReadingId: reading.id,
      });
    }
    if (isLowTemp) {
      return withMeta({
        farmId: farm.id,
        timestamp: reading.timestamp,
        title: 'Low Temperature (Sensor Only)',
        severity: 'warning',
        confidenceLevel: 'medium',
        fusionActive: false,
        missingInputs: ['vision'],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Sensor fusion paused (missing valid CAM-01 vision analysis). Temperature dropped below minimum threshold — connect CAM-01 to verify whether birds are huddling.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceReadingId: reading.id,
      });
    }
    if (isHighHumidity && validHum !== null) {
      return withMeta({
        farmId: farm.id,
        timestamp: reading.timestamp,
        title: 'Elevated Humidity (Sensor Only)',
        severity: validHum > maxHumidityWarningPct + 10 ? 'critical' : 'warning',
        confidenceLevel: 'medium',
        fusionActive: false,
        missingInputs: ['vision'],
        readingSource: reading.source,
        cameraSaw,
        sensorsRead,
        recommendation:
          'Sensor fusion paused (missing valid CAM-01 vision analysis). Relative humidity is elevated — check drinker leaks, litter dampness, and minimum airflow.',
        nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
        sourceReadingId: reading.id,
      });
    }
    return withMeta({
      farmId: farm.id,
      timestamp: reading.timestamp,
      title: 'Environmental Readings Normal (Awaiting Camera)',
      severity: 'normal',
      confidenceLevel: 'low',
      fusionActive: false,
      missingInputs: ['vision'],
      readingSource: reading.source,
      cameraSaw,
      sensorsRead,
      recommendation:
        'Missing input: CAM-01 vision analysis. Temperature and humidity are within limits — inspect a photo or video frame to activate sensor fusion.',
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceReadingId: reading.id,
    });
  }

  // 3. Camera-only fallback (fusion NOT active — missing sensor reading)
  if (hasDroppingAnomaly && analysis) {
    return attachVisionMeta({
      farmId: farm.id,
      timestamp: analysis.timestamp,
      title: 'Hygiene / Health Check Alert (Camera Only)',
      severity: 'warning',
      confidenceLevel: 'medium',
      fusionActive: false,
      missingInputs: ['sensor'],
      cameraSaw,
      sensorsRead,
      recommendation:
        'Sensor fusion paused (missing environmental reading). Visual irregularity detected in droppings — inspect the litter and consult a veterinarian if persistent.',
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceAnalysisId: analysis.id,
    });
  }

  if (isZoneClustered && analysis) {
    return attachVisionMeta({
      farmId: farm.id,
      timestamp: analysis.timestamp,
      title: 'Zone Clustering / Potential Huddling (Camera Only)',
      severity: 'warning',
      confidenceLevel: 'low',
      fusionActive: false,
      missingInputs: ['sensor'],
      cameraSaw,
      sensorsRead,
      recommendation:
        'Sensor fusion paused (missing environmental reading). Over 65% of visible birds appear in one zone — log a temperature & humidity reading to distinguish cold stress from normal resting or drafts.',
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceAnalysisId: analysis.id,
    });
  }

  if (isUnevenDistribution && analysis) {
    return attachVisionMeta({
      farmId: farm.id,
      timestamp: analysis.timestamp,
      title: 'Uneven Distribution (Camera Only)',
      severity: 'info',
      confidenceLevel: 'low',
      fusionActive: false,
      missingInputs: ['sensor'],
      cameraSaw,
      sensorsRead,
      recommendation: `Sensor fusion paused (missing environmental reading). Flock distribution is uneven (${pct.left}% L / ${pct.center}% C / ${pct.right}% R) below the >65% single-zone clustering threshold. Check feeder/lighting layout and log temperature & humidity for full context.`,
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceAnalysisId: analysis.id,
    });
  }

  if (hasPanting && analysis) {
    return attachVisionMeta({
      farmId: farm.id,
      timestamp: analysis.timestamp,
      title: 'Panting / Wing Spread Observed (Camera Only)',
      severity: 'warning',
      confidenceLevel: 'medium',
      fusionActive: false,
      missingInputs: ['sensor'],
      cameraSaw,
      sensorsRead,
      recommendation:
        'Sensor fusion paused (missing environmental reading). Possible heat-stress posture spotted — log current temperature & humidity to confirm thermal load.',
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceAnalysisId: analysis.id,
    });
  }

  if (hasReducedActivity && analysis) {
    return attachVisionMeta({
      farmId: farm.id,
      timestamp: analysis.timestamp,
      title: 'Low Activity Observation (Camera Only)',
      severity: 'warning',
      confidenceLevel: 'low',
      fusionActive: false,
      missingInputs: ['sensor'],
      cameraSaw,
      sensorsRead,
      recommendation:
        'Sensor fusion paused (missing environmental reading). Observed flock activity is low with birds spread across zones — log current temperature & humidity to check for thermal stress or normal rest.',
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceAnalysisId: analysis.id,
    });
  }

  if (hasHuddling && analysis) {
    return attachVisionMeta({
      farmId: farm.id,
      timestamp: analysis.timestamp,
      title: 'Low-Confidence Behavioural Observation (Camera Only)',
      severity: 'warning',
      confidenceLevel: 'low',
      fusionActive: false,
      missingInputs: ['sensor'],
      cameraSaw,
      sensorsRead,
      recommendation:
        'Sensor fusion paused (missing environmental reading). Localized grouping signal noted without >65% single-zone clustering — log a temperature & humidity reading to assess thermal comfort.',
      nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
      sourceAnalysisId: analysis.id,
    });
  }

  return attachVisionMeta({
    farmId: farm.id,
    timestamp: analysis?.timestamp ?? nowIso,
    title: 'Camera Observation Recorded (Awaiting Sensors)',
    severity: 'normal',
    confidenceLevel: 'low',
    fusionActive: false,
    missingInputs: ['sensor'],
    cameraSaw,
    sensorsRead,
    recommendation:
      'Missing input: environmental sensor reading. Log or import a temperature & humidity reading to activate sensor fusion.',
    nonDiagnosticNote: NON_DIAGNOSTIC_NOTE,
    sourceAnalysisId: analysis?.id,
  });
}

/**
 * Generates deduplicated, cooldown-aware correlated alerts (plus standalone Hygiene alert if unusual droppings are spotted).
 * Enforces hysteresis cooldown window per farm + alert category to prevent oscillating threshold spam.
 */
export function evaluateCorrelatedAlerts(
  analysis: VisionAnalysis | undefined,
  reading: SensorReading | undefined,
  farm: Farm,
  existingAlerts: AlertItem[]
): AlertItem[] {
  const newAlerts: AlertItem[] = [];
  const insight = correlateVisionAndSensors(analysis, reading, farm);
  const eff = resolveEffectiveThresholds(farm);
  const cooldownMs = (eff.alertCooldownMinutes ?? DEFAULT_ALERT_COOLDOWN_MINUTES) * 60 * 1000;
  const insightTimeMs = new Date(insight.timestamp).getTime();
  const isSensorFault = Boolean(reading && (reading.sensorHealth ?? 'ok') !== 'ok');

  const triggerValue = isSensorFault
    ? sensorHealthLabel(reading?.sensorHealth)
    : reading && reading.temperature !== null && reading.humidity !== null
    ? `${reading.temperature.toFixed(1)}°C · ${reading.humidity.toFixed(0)}%${
        insight.thi !== null && insight.thi !== undefined ? ` · THI ${insight.thi.toFixed(1)}` : ''
      }`
    : `${analysis?.total_detected_chickens ?? 0} birds`;

  const isDuplicateOrCoolingDown = (title: string, category: AlertItem['category']) =>
    existingAlerts.some((a) => {
      if (a.userId !== farm.userId || a.farmId !== farm.id) return false;
      const sameSource =
        a.title === title &&
        a.sourceAnalysisId === insight.sourceAnalysisId &&
        a.sourceReadingId === insight.sourceReadingId;
      if (sameSource) return true;

      // Suppress identical active/acknowledged alerts with same trigger value
      if ((a.status === 'active' || a.status === 'acknowledged') && a.title === title && a.triggerValue === triggerValue) {
        return true;
      }

      // Hysteresis cooldown: avoid spamming duplicate alerts for the same farm + category within cooldown window
      if (
        cooldownMs > 0 &&
        a.category === category &&
        a.title === title
      ) {
        const alertTimeMs = new Date(a.createdAt).getTime();
        if (Number.isFinite(alertTimeMs) && Number.isFinite(insightTimeMs)) {
          const delta = Math.abs(insightTimeMs - alertTimeMs);
          if (delta < cooldownMs) return true;
        }
      }
      return false;
    });

  if (insight.severity !== 'normal') {
    const isHygiene = insight.title.toLowerCase().includes('hygiene');
    const category: AlertItem['category'] = isSensorFault
      ? 'sensor_fault'
      : isHygiene
      ? 'hygiene'
      : insight.fusionActive
      ? 'correlated'
      : reading
      ? 'environmental'
      : 'behavioural';

    if (!isDuplicateOrCoolingDown(insight.title, category)) {
      newAlerts.push({
        id: `al_${Date.now()}_${isSensorFault ? 'flt' : 'cor'}_${Math.random().toString(36).slice(2, 6)}`,
        farmId: farm.id,
        userId: farm.userId,
        severity: insight.severity,
        category,
        status: 'active',
        confidenceLevel: insight.confidenceLevel,
        title: insight.title,
        message: insight.recommendation,
        triggerValue,
        thresholdValue: reading
          ? describeThresholdBreach(reading, farm)
          : insight.fusionActive
          ? 'Vision + Sensor Fusion'
          : 'Camera Observation Check',
        cameraSaw: insight.cameraSaw,
        sensorsRead: insight.sensorsRead,
        combinedRecommendation: insight.recommendation,
        sourceAnalysisId: insight.sourceAnalysisId,
        sourceReadingId: insight.sourceReadingId,
        flockAgeDays: farm.flockAgeDays,
        thi: insight.thi ?? null,
        thiCategory: insight.thiCategory,
        sensorHealth: reading?.sensorHealth,
        readingSource: reading?.source,
        createdAt: insight.timestamp,
      });
    }
  }

  const droppingAnomalyFlagged = Boolean(
    analysis?.dropping_check
      ? analysis.dropping_check.visibility !== 'insufficient' &&
          analysis.dropping_check.anomaly_detected
      : analysis?.dropping_anomaly_check?.detected
  );
  const droppingNote =
    analysis?.dropping_check?.visual_note ?? analysis?.dropping_anomaly_check?.note ?? '';

  // Always emit a Hygiene / Health Check Alert whenever unusual droppings are visually spotted
  if (
    analysis &&
    droppingAnomalyFlagged &&
    !insight.title.toLowerCase().includes('hygiene')
  ) {
    const hygieneTitle = 'Hygiene / Health Check Alert';
    const hygieneDup = existingAlerts.some(
      (a) =>
        a.userId === farm.userId &&
        a.farmId === farm.id &&
        a.title === hygieneTitle &&
        a.sourceAnalysisId === analysis.id
    );
    if (!hygieneDup) {
      newAlerts.push({
        id: `al_${Date.now()}_hyg_${Math.random().toString(36).slice(2, 6)}`,
        farmId: farm.id,
        userId: farm.userId,
        severity: 'warning',
        category: 'hygiene',
        status: 'active',
        confidenceLevel: 'medium',
        title: hygieneTitle,
        message:
          'Visual irregularity detected in droppings. This system cannot diagnose disease—please inspect the litter and consult a veterinarian if persistent.',
        triggerValue: 'Dropping check',
        thresholdValue: 'Visual litter anomaly (non-diagnostic)',
        cameraSaw: `Unusual droppings visually noted: ${droppingNote}`,
        sensorsRead: summarizeSensorReading(reading, farm),
        combinedRecommendation:
          'Inspect the affected litter area immediately, confirm drinker leaks, and consult a licensed veterinarian if unusual droppings persist.',
        sourceAnalysisId: analysis.id,
        sourceReadingId: reading?.id,
        flockAgeDays: farm.flockAgeDays,
        thi: insight.thi ?? null,
        thiCategory: insight.thiCategory,
        readingSource: reading?.source,
        createdAt: analysis.timestamp,
      });
    }
  }

  return newAlerts;
}

/**
 * Automatically resolves active/acknowledged thermal/humidity/sensor-fault alerts when a subsequent
 * VALID reading returns inside the comfort band with recovery deadband hysteresis.
 */
export function autoResolveClearedAlerts(
  reading: SensorReading,
  farm: Farm,
  existingAlerts: AlertItem[]
): AlertItem[] {
  // Never resolve environmental alerts on a corrupted/faulty reading!
  const health = reading.sensorHealth ?? 'ok';
  if (health !== 'ok' || reading.temperature === null || reading.humidity === null) {
    return existingAlerts;
  }

  const eff = resolveEffectiveThresholds(farm);
  const deadband = eff.recoveryDeadbandC ?? DEFAULT_RECOVERY_DEADBAND_C;
  const minTemp = eff.minTempWarningC;
  const thi = reading.thi ?? calculateTHI(reading.temperature, reading.humidity);

  // Apply recovery deadband so oscillating readings near the boundary don't churn alerts
  const isHeatClear =
    reading.temperature <= eff.maxTempWarningC - deadband &&
    (thi === null || thi < 78);
  const isColdClear = reading.temperature >= minTemp + deadband;
  const isHumidityClear = reading.humidity <= eff.maxHumidityWarningPct - 2;
  const isAllNormal =
    reading.temperature <= eff.maxTempWarningC - deadband &&
    reading.temperature >= minTemp + deadband &&
    reading.humidity <= eff.maxHumidityWarningPct &&
    (thi === null || thi < 78);

  return existingAlerts.map((al) => {
    if (
      (al.status !== 'active' && al.status !== 'acknowledged') ||
      al.userId !== farm.userId ||
      al.farmId !== farm.id
    ) {
      return al;
    }
    if (al.category === 'hygiene') {
      return al;
    }

    // Valid sensor reading automatically clears active hardware/sensor fault alerts
    if (al.category === 'sensor_fault') {
      return {
        ...al,
        status: 'resolved' as const,
        resolvedAt: reading.timestamp,
        resolutionNote: `Auto-resolved: valid telemetry resumed (${reading.temperature!.toFixed(1)}°C, ${reading.humidity!.toFixed(0)}% RH).`,
      };
    }

    const title = al.title.toLowerCase();
    const isHeatAlert =
      title.includes('heat') ||
      title.includes('high temperature') ||
      title.includes('elevated temperature');
    const isColdAlert =
      title.includes('cold') || title.includes('low temperature');
    const isHumidityAlert = title.includes('humidity');
    const isThermalLethargy = title.includes('thermal lethargy');

    const cleared =
      (isHeatAlert && isHeatClear) ||
      (isColdAlert && isColdClear) ||
      (isHumidityAlert && isHumidityClear) ||
      (isThermalLethargy && isAllNormal) ||
      (al.category === 'environmental' && isAllNormal);

    if (!cleared) return al;

    return {
      ...al,
      status: 'resolved' as const,
      resolvedAt: reading.timestamp,
      resolutionNote: `Auto-resolved: reading (${reading.temperature!.toFixed(1)}°C, ${reading.humidity!.toFixed(0)}% RH${
        thi !== null ? `, THI ${thi.toFixed(1)}` : ''
      }) returned inside Day ${farm.flockAgeDays} comfort band (deadband ${deadband.toFixed(1)}°C).`,
    };
  });
}

/**
 * Returns true if an active alert is environmental/thermal and the latest valid reading for the
 * same farm is already back within configured comfort limits (i.e., stale alert).
 */
export function isAlertPotentiallyStale(
  alert: AlertItem,
  latestReading: SensorReading | undefined,
  farm: Farm
): boolean {
  if (!latestReading || alert.status !== 'active') return false;
  if ((latestReading.sensorHealth ?? 'ok') !== 'ok') return false;
  if (latestReading.temperature === null || latestReading.humidity === null) return false;
  if (alert.category === 'hygiene' || alert.category === 'behavioural') return false;
  if (alert.category === 'sensor_fault') return true;
  const eff = resolveEffectiveThresholds(farm);
  const deadband = eff.recoveryDeadbandC ?? DEFAULT_RECOVERY_DEADBAND_C;
  const isHeatClear = latestReading.temperature <= eff.maxTempWarningC - deadband;
  const isColdClear = latestReading.temperature >= eff.minTempWarningC + deadband;
  const isHumidityClear = latestReading.humidity <= eff.maxHumidityWarningPct;
  const isAllNormal = isHeatClear && isColdClear && isHumidityClear;
  const title = alert.title.toLowerCase();
  const isHeat =
    title.includes('heat') || title.includes('high temperature') || title.includes('elevated temperature');
  const isCold = title.includes('cold') || title.includes('low temperature');
  const isHumidity = title.includes('humidity');
  const isLethargy = title.includes('thermal lethargy');
  return (
    (isHeat && isHeatClear) ||
    (isCold && isColdClear) ||
    (isHumidity && isHumidityClear) ||
    (isLethargy && isAllNormal) ||
    (alert.category === 'environmental' && isAllNormal)
  );
}

/**
 * Reconciles persisted alerts against each farm's latest reading on load so historical
 * environmental alerts cannot stay stuck Active after readings returned to normal.
 */
export function reconcileAlertsWithLatestReadings(
  alerts: AlertItem[],
  readings: SensorReading[],
  farms: Farm[]
): AlertItem[] {
  let updated = alerts;
  for (const farm of farms) {
    const farmReadings = readings
      .filter((r) => r.userId === farm.userId && r.farmId === farm.id)
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    const latest = farmReadings[farmReadings.length - 1];
    if (!latest) continue;
    updated = autoResolveClearedAlerts(latest, farm, updated);
  }
  return updated;
}

export function evaluateEnvironmentalAlerts(
  reading: SensorReading,
  farm: Farm,
  existingAlerts: AlertItem[],
  latestAnalysis?: VisionAnalysis
): AlertItem[] {
  return evaluateCorrelatedAlerts(latestAnalysis, reading, farm, existingAlerts);
}

export function evaluateVisionAlerts(
  analysis: VisionAnalysis,
  farm: Farm,
  existingAlerts: AlertItem[],
  latestReading?: SensorReading
): AlertItem[] {
  return evaluateCorrelatedAlerts(analysis, latestReading, farm, existingAlerts);
}

export function aggregateMultiFrameAnalysis(frames: AnalyzedFrame[]): {
  total_detected_chickens: number;
  average_chicken_count: number;
  average_confidence: number;
  activity_level: ActivityLevel;
  behavior_pattern: BehaviorPattern;
  huddling_detected: boolean;
  behavior_signals: BehaviorSignal[];
  dropping_check: DroppingCheck;
  dropping_anomaly_check: DroppingAnomalyCheck;
  distribution: ZoneDistribution;
  zone_counts?: ZoneCounts;
  observable_indicators: string[];
  primaryFrame: AnalyzedFrame;
  flock_density: FlockDensity;
  occlusion_level: OcclusionLevel;
  count_reliability: CountReliability;
  estimated_total_range: string;
  count_uncertainty_note: string;
  non_poultry_detected: boolean;
  no_poultry_in_frame: boolean;
} {
  if (frames.length === 0) {
    throw new Error('Cannot aggregate empty frames array.');
  }

  const avgCount = Number(
    (frames.reduce((sum, f) => sum + f.total_detected_chickens, 0) / frames.length).toFixed(1)
  );
  const roundedAvg = Math.round(avgCount);

  const avgConf = Number(
    (frames.reduce((sum, f) => sum + f.average_confidence, 0) / frames.length).toFixed(2)
  );

  const allBirdDetections: BoundingDetection[] = frames.flatMap((f) =>
    filterChickenDetections(f.detections)
  );
  const framesWithZoneCounts = frames.filter((f) => Boolean(f.zone_counts));
  const aggregatedZoneCounts: ZoneCounts | undefined =
    framesWithZoneCounts.length > 0
      ? {
          left: Math.round(
            framesWithZoneCounts.reduce((sum, f) => sum + (f.zone_counts?.left ?? 0), 0) /
              framesWithZoneCounts.length
          ),
          center: Math.round(
            framesWithZoneCounts.reduce((sum, f) => sum + (f.zone_counts?.center ?? 0), 0) /
              framesWithZoneCounts.length
          ),
          right: Math.round(
            framesWithZoneCounts.reduce((sum, f) => sum + (f.zone_counts?.right ?? 0), 0) /
              framesWithZoneCounts.length
          ),
        }
      : undefined;
  const distribution =
    aggregatedZoneCounts &&
    aggregatedZoneCounts.left + aggregatedZoneCounts.center + aggregatedZoneCounts.right > 0
      ? calculateDistributionFromZoneCounts(aggregatedZoneCounts)
      : calculateDistribution(allBirdDetections);

  const actScores = { low: 0, moderate: 0, high: 0 };
  for (const f of frames) {
    actScores[f.activity_level] += 1;
  }
  let activity_level: ActivityLevel = 'moderate';
  if (actScores.low >= actScores.moderate && actScores.low >= actScores.high) {
    activity_level = 'low';
  } else if (actScores.high > actScores.moderate && actScores.high > actScores.low) {
    activity_level = 'high';
  }

  const huddling_detected = frames.some(
    (f) =>
      Boolean(f.huddling_detected) ||
      f.behavior_pattern === 'huddling_cluster' ||
      f.behavior_pattern === 'corner_crowding' ||
      (f.behavior_signals ?? []).includes('huddling')
  );

  const patternPriority: BehaviorPattern[] = [
    'heat_spread_panting',
    'corner_crowding',
    'huddling_cluster',
    'reduced_activity',
    'normal_dispersed',
    'mixed_unclear',
  ];
  let behavior_pattern: BehaviorPattern = frames[0].behavior_pattern ?? 'mixed_unclear';
  for (const p of patternPriority) {
    if (frames.some((f) => f.behavior_pattern === p)) {
      behavior_pattern = p;
      break;
    }
  }

  const signalSet = new Set<BehaviorSignal>();
  for (const f of frames) {
    for (const s of f.behavior_signals ?? []) {
      if (s !== 'normal_active') signalSet.add(s);
    }
  }
  if (huddling_detected) signalSet.add('huddling');
  const behavior_signals: BehaviorSignal[] =
    signalSet.size > 0 ? Array.from(signalSet) : ['normal_active'];

  const flaggedDroppingV2 = frames.find(
    (f) =>
      f.dropping_check &&
      f.dropping_check.visibility !== 'insufficient' &&
      f.dropping_check.anomaly_detected
  );
  const flaggedLegacy = frames.find((f) => f.dropping_anomaly_check?.detected);
  const dropping_check: DroppingCheck = flaggedDroppingV2?.dropping_check
    ? flaggedDroppingV2.dropping_check
    : flaggedLegacy
    ? {
        visibility: 'clear',
        anomaly_detected: true,
        visual_note: flaggedLegacy.dropping_anomaly_check.note,
      }
    : frames[0].dropping_check ?? {
        visibility: 'insufficient',
        anomaly_detected: false,
        visual_note:
          frames[0].dropping_anomaly_check?.note ??
          'Floor/litter visibility insufficient to assess droppings.',
      };

  const dropping_anomaly_check: DroppingAnomalyCheck = droppingCheckToLegacy(dropping_check);

  const seen = new Set<string>();
  const observable_indicators: string[] = [];
  for (const f of frames) {
    for (const obs of f.observable_indicators) {
      const key = obs.trim().toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        observable_indicators.push(obs.trim());
      }
      if (observable_indicators.length >= 6) break;
    }
    if (observable_indicators.length >= 6) break;
  }

  const primaryFrame = [...frames].sort(
    (a, b) => b.total_detected_chickens - a.total_detected_chickens
  )[0];

  const densityRank: Record<FlockDensity, number> = {
    low: 0,
    moderate: 1,
    high: 2,
    very_dense: 3,
  };
  const occlusionRank: Record<OcclusionLevel, number> = {
    minimal: 0,
    moderate: 1,
    heavy: 2,
  };
  const reliabilityRank: Record<CountReliability, number> = {
    high: 0,
    medium: 1,
    low: 2,
  };

  let flock_density: FlockDensity = 'low';
  let occlusion_level: OcclusionLevel = 'minimal';
  let count_reliability: CountReliability = 'high';
  for (const f of frames) {
    const fd = normalizeFlockDensity(f.flock_density);
    const ol = normalizeOcclusionLevel(f.occlusion_level);
    const cr = normalizeCountReliability(f.count_reliability, fd, ol);
    if (densityRank[fd] > densityRank[flock_density]) flock_density = fd;
    if (occlusionRank[ol] > occlusionRank[occlusion_level]) occlusion_level = ol;
    if (reliabilityRank[cr] > reliabilityRank[count_reliability]) count_reliability = cr;
  }

  const estimated_total_range = normalizeEstimatedRange(
    primaryFrame.estimated_total_range,
    roundedAvg
  );
  const uncertaintyFrame =
    frames.find((f) => f.count_reliability === count_reliability && f.count_uncertainty_note) ??
    frames.find((f) => f.count_uncertainty_note);
  const count_uncertainty_note = uncertaintyFrame?.count_uncertainty_note ?? '';
  const non_poultry_detected = frames.some((f) => Boolean(f.non_poultry_detected));
  const no_poultry_in_frame = frames.every((f) => Boolean(f.no_poultry_in_frame));

  return {
    total_detected_chickens: roundedAvg,
    average_chicken_count: avgCount,
    average_confidence: avgConf,
    activity_level,
    behavior_pattern,
    huddling_detected,
    behavior_signals,
    dropping_check,
    dropping_anomaly_check,
    distribution,
    ...(aggregatedZoneCounts ? { zone_counts: aggregatedZoneCounts } : {}),
    observable_indicators,
    primaryFrame,
    flock_density,
    occlusion_level,
    count_reliability,
    estimated_total_range,
    count_uncertainty_note,
    non_poultry_detected,
    no_poultry_in_frame,
  };
}

export function buildVisionJsonSummary(analysis: VisionAnalysis, activeFrame?: AnalyzedFrame) {
  const src = activeFrame ?? analysis;
  const dropping_check: DroppingCheck = src.dropping_check ?? {
    visibility: src.dropping_anomaly_check?.detected ? 'clear' : 'insufficient',
    anomaly_detected: Boolean(src.dropping_anomaly_check?.detected),
    visual_note:
      src.dropping_anomaly_check?.note ??
      'Floor/litter visibility insufficient to assess droppings.',
  };
  return {
    chicken_count: src.total_detected_chickens,
    average_confidence: src.average_confidence,
    flock_density: src.flock_density ?? 'moderate',
    occlusion_level: src.occlusion_level ?? 'moderate',
    count_reliability: src.count_reliability ?? 'medium',
    ...(src.zone_counts ? { zone_counts: src.zone_counts } : {}),
    estimated_total_range: src.estimated_total_range ?? String(src.total_detected_chickens),
    count_uncertainty_note: src.count_uncertainty_note ?? '',
    non_poultry_detected: Boolean(src.non_poultry_detected),
    no_poultry_in_frame: Boolean(src.no_poultry_in_frame),
    activity_level: src.activity_level,
    behavior_pattern: src.behavior_pattern ?? 'mixed_unclear',
    huddling_detected: Boolean(
      src.huddling_detected ?? (src.behavior_signals ?? []).includes('huddling')
    ),
    distribution: src.distribution.counts,
    detections: src.detections.map((d) => ({
      label: d.label === 'dropping_anomaly' ? 'dropping_anomaly' : 'chicken',
      confidence: d.confidence,
      zone: d.zone,
      box_2d: d.box_2d,
    })),
    dropping_check,
    observable_indicators: src.observable_indicators,
  };
}

export function parseEnvironmentalCsv(csvText: string): ParseResult {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      valid: [],
      skipped: 0,
      errors: ['CSV must include a header row (timestamp,temperature,humidity) and at least one data row.'],
    };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const tsIdx = headers.findIndex((h) => h.includes('time') || h.includes('date'));
  const tempIdx = headers.findIndex((h) => h.includes('temp'));
  const humIdx = headers.findIndex((h) => h.includes('hum') || h === 'rh');

  if (tsIdx === -1 || tempIdx === -1 || humIdx === -1) {
    return {
      valid: [],
      skipped: lines.length - 1,
      errors: [
        'Missing required columns. Expected headers containing: timestamp, temperature, humidity.',
      ],
    };
  }

  const valid: ParsedReadingRow[] = [];
  const errors: string[] = [];
  let skipped = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    const rawTs = (cols[tsIdx] ?? '').trim();
    const rawTemp = (cols[tempIdx] ?? '').trim();
    const rawHum = (cols[humIdx] ?? '').trim();

    if (!rawTs && !rawTemp && !rawHum) {
      skipped += 1;
      continue;
    }

    const parsedRow = validateReadingRow(rawTs, rawTemp, rawHum, i + 1);
    if ('row' in parsedRow) {
      valid.push(parsedRow.row);
    } else {
      skipped += 1;
      if (errors.length < 5) errors.push(parsedRow.error);
    }
  }

  return { valid, skipped, errors };
}

export function parseEnvironmentalJson(jsonText: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return { valid: [], skipped: 0, errors: ['Invalid JSON syntax.'] };
  }

  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { readings?: unknown[] }).readings)
    ? (raw as { readings: unknown[] }).readings
    : null;

  if (!list) {
    return {
      valid: [],
      skipped: 0,
      errors: ['JSON must be an array of { timestamp, temperature, humidity } objects.'],
    };
  }

  const valid: ParsedReadingRow[] = [];
  const errors: string[] = [];
  let skipped = 0;

  list.forEach((item, idx) => {
    if (!item || typeof item !== 'object') {
      skipped += 1;
      return;
    }
    const obj = item as Record<string, unknown>;
    const res = validateReadingRow(obj.timestamp, obj.temperature, obj.humidity, idx + 1);
    if ('row' in res) {
      valid.push(res.row);
    } else {
      skipped += 1;
      if (errors.length < 5) errors.push(res.error);
    }
  });

  return { valid, skipped, errors };
}

function validateReadingRow(
  rawTs: unknown,
  rawTemp: unknown,
  rawHum: unknown,
  rowNum: number
): { row: ParsedReadingRow } | { error: string } {
  const tsStr = String(rawTs ?? '').trim();
  const parsedDate = new Date(tsStr);
  if (!tsStr || Number.isNaN(parsedDate.getTime())) {
    return { error: `Row ${rowNum}: invalid timestamp "${tsStr || 'empty'}".` };
  }

  const tempNum = Number(rawTemp);
  if (rawTemp === '' || rawTemp === null || rawTemp === undefined || !Number.isFinite(tempNum)) {
    return { error: `Row ${rowNum}: temperature must be a number.` };
  }
  if (tempNum < -20 || tempNum > 60) {
    return { error: `Row ${rowNum}: temperature ${tempNum}°C is outside valid range (-20 to 60°C).` };
  }

  const humNum = Number(rawHum);
  if (rawHum === '' || rawHum === null || rawHum === undefined || !Number.isFinite(humNum)) {
    return { error: `Row ${rowNum}: humidity must be a number.` };
  }
  if (humNum < 0 || humNum > 100) {
    return { error: `Row ${rowNum}: humidity ${humNum}% is outside valid range (0 to 100%).` };
  }

  return {
    row: {
      timestamp: parsedDate.toISOString(),
      temperature: Number(tempNum.toFixed(1)),
      humidity: Number(humNum.toFixed(1)),
    },
  };
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

export function buildBlankCsvTemplate(): string {
  return 'timestamp,temperature,humidity\nYYYY-MM-DDTHH:MM:SSZ,,\nYYYY-MM-DDTHH:MM:SSZ,,\n';
}

export function activityLabel(level: ActivityLevel): string {
  if (level === 'high') return 'High';
  if (level === 'moderate') return 'Moderate';
  return 'Low';
}

export function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms) || ms < 0) return 'just now';
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function exportHistoryToCsv(
  analyses: VisionAnalysis[],
  readings: SensorReading[],
  alerts: AlertItem[]
): string {
  const header = ['Timestamp', 'RecordType', 'TitleOrSource', 'PrimaryMetric', 'Details'].join(',');
  const rows: string[] = [header];

  for (const r of readings) {
    const metric =
      r.temperature !== null && r.humidity !== null
        ? `${r.temperature.toFixed(1)}C / ${r.humidity.toFixed(0)}% RH${
            r.thi !== null && r.thi !== undefined ? ` / THI ${r.thi.toFixed(1)}` : ''
          }`
        : `FAULT (${sensorHealthLabel(r.sensorHealth)})`;
    rows.push(
      [
        r.timestamp,
        'Sensor Reading',
        r.source,
        metric,
        `Health:${r.sensorHealth ?? 'ok'} | Status:${r.status}${r.faultReason ? ` | ${r.faultReason}` : ''}${r.note ? ` | ${r.note}` : ''}`,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    );
  }

  for (const a of analyses) {
    const signals = (a.behavior_signals ?? ['normal_active']).join('; ');
    const details = `Cam:${a.cameraId ?? 'CAM-01'} | Avg:${a.average_chicken_count ?? a.total_detected_chickens} | Signals:${signals} | DroppingAnomaly:${a.dropping_anomaly_check?.detected ? 'YES' : 'NO'} | L:${a.distribution.percentages.left}% C:${a.distribution.percentages.center}% R:${a.distribution.percentages.right}%`;
    rows.push(
      [a.timestamp, 'Vision Analysis', a.label, a.activity_level, details]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    );
  }

  for (const al of alerts) {
    const details = `${al.status} | Confidence:${al.confidenceLevel ?? 'n/a'} | Trigger:${al.triggerValue} | Camera:${al.cameraSaw ?? 'n/a'} | Sensors:${al.sensorsRead ?? 'n/a'} | ${al.resolutionNote ?? al.message}`;
    rows.push(
      [al.createdAt, `Alert (${al.category})`, al.title, al.severity, details]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    );
  }

  return rows.join('\n');
}

export function exportFarmDataJson(
  farm: Farm,
  readings: SensorReading[],
  analyses: VisionAnalysis[],
  alerts: AlertItem[]
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      farm,
      sensorReadings: readings,
      visionAnalyses: analyses,
      alerts,
    },
    null,
    2
  );
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}
