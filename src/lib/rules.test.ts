import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateMultiFrameAnalysis,
  assignZone,
  autoResolveClearedAlerts,
  buildVisionJsonSummary,
  calculateDistribution,
  calculateDistributionFromZoneCounts,
  classifyReadingStatus,
  correlateVisionAndSensors,
  evaluateCorrelatedAlerts,
  isAlertPotentiallyStale,
  normalizeCountReliability,
  normalizeDroppingCheckV2,
  normalizeZoneCounts,
  parseEnvironmentalCsv,
  parseEnvironmentalJson,
  rangeDiffersSignificantly,
  readingSourceLabel,
  reconcileAlertsWithLatestReadings,
} from './rules.ts';
import type { AnalyzedFrame, Farm, SensorReading, VisionAnalysis } from '../types.ts';

const TEST_FARM: Farm = {
  id: 'farm_test',
  userId: 'user_test',
  name: 'Test Broiler House',
  location: 'Site A',
  flockType: 'Broiler',
  flockSize: 3000,
  flockAgeDays: 14,
  thresholdMode: 'manual_override',
  thresholds: {
    minTempWarningC: 22.0,
    maxTempWarningC: 29.0,
    criticalTempC: 32.5,
    maxHumidityWarningPct: 70,
    lowActivitySensitivity: 'medium',
    alertCooldownMinutes: 0,
    recoveryDeadbandC: 1.0,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
};

function makeReading(temperature: number, humidity: number, id = 'sr_1'): SensorReading {
  return {
    id,
    farmId: TEST_FARM.id,
    userId: TEST_FARM.userId,
    temperature,
    humidity,
    source: 'live_adjustment',
    status: classifyReadingStatus(temperature, humidity, TEST_FARM.thresholds),
    timestamp: '2026-01-01T12:00:00.000Z',
  };
}

function makeAnalysis(overrides: Partial<VisionAnalysis> = {}): VisionAnalysis {
  return {
    id: 'va_1',
    farmId: TEST_FARM.id,
    userId: TEST_FARM.userId,
    cameraId: 'CAM-01',
    label: 'CAM-01 Snapshot',
    imageSrc: 'data:image/jpeg;base64,abc',
    mediaType: 'video_frame',
    total_detected_chickens: 10,
    activity_level: 'moderate',
    behavior_signals: ['normal_active'],
    dropping_anomaly_check: { detected: false, note: 'Clear litter.' },
    distribution: {
      counts: { left: 3, center: 4, right: 3 },
      percentages: { left: 30, center: 40, right: 30 },
      dominantZone: 'balanced',
      maxZonePct: 40,
    },
    average_confidence: 0.9,
    observable_indicators: ['Even spacing observed.'],
    detections: [],
    source: 'gemini_vision',
    timestamp: '2026-01-01T12:00:00.000Z',
    ...overrides,
  };
}

test('assignZone maps normalized horizontal centers to left/center/right', () => {
  assert.equal(assignZone([100, 50, 200, 250]), 'left');
  assert.equal(assignZone([100, 400, 200, 600]), 'center');
  assert.equal(assignZone([100, 750, 200, 950]), 'right');
});

test('calculateDistribution computes accurate counts, percentages, and dominantZone', () => {
  const dist = calculateDistribution([
    { box_2d: [0, 50, 100, 150], confidence: 0.9, zone: 'left' },
    { box_2d: [0, 60, 100, 160], confidence: 0.9, zone: 'left' },
    { box_2d: [0, 70, 100, 170], confidence: 0.9, zone: 'left' },
    { box_2d: [0, 750, 100, 850], confidence: 0.85, zone: 'right' },
  ]);
  assert.deepEqual(dist.counts, { left: 3, center: 0, right: 1 });
  assert.deepEqual(dist.percentages, { left: 75, center: 0, right: 25 });
  assert.equal(dist.dominantZone, 'left');
  assert.equal(dist.maxZonePct, 75);
});

test('classifyReadingStatus enforces strict cold, warm, critical, and humidity thresholds', () => {
  assert.equal(classifyReadingStatus(21.5, 55, TEST_FARM.thresholds), 'warning');
  assert.equal(classifyReadingStatus(22.0, 55, TEST_FARM.thresholds), 'normal');
  assert.equal(classifyReadingStatus(29.0, 50, TEST_FARM.thresholds), 'normal');
  assert.equal(classifyReadingStatus(29.0, 70, TEST_FARM.thresholds), 'warning'); // THI 79.8 >= 78
  assert.equal(classifyReadingStatus(29.1, 60, TEST_FARM.thresholds), 'warning');
  assert.equal(classifyReadingStatus(32.6, 60, TEST_FARM.thresholds), 'critical');
  assert.equal(classifyReadingStatus(25.0, 71, TEST_FARM.thresholds), 'warning');
});

test('correlateVisionAndSensors: huddling + low temperature yields High-Confidence Cold Stress', () => {
  const insight = correlateVisionAndSensors(
    makeAnalysis({ behavior_signals: ['huddling'] }),
    makeReading(18.5, 58),
    TEST_FARM
  );
  assert.equal(insight.confidenceLevel, 'high');
  assert.equal(insight.title, 'High-Confidence Cold Stress Risk');
  assert.match(insight.recommendation, /brooder heater|drafts/i);
});

test('correlateVisionAndSensors: clustering/huddling + normal temperature yields Low-Confidence Behavioural Observation', () => {
  const insight = correlateVisionAndSensors(
    makeAnalysis({ behavior_signals: ['huddling'] }),
    makeReading(25.0, 58),
    TEST_FARM
  );
  assert.equal(insight.confidenceLevel, 'low');
  assert.equal(insight.title, 'Low-Confidence Behavioural Observation');
  assert.match(insight.recommendation, /normal range/i);
});

test('correlateVisionAndSensors: dispersed/panting + high temperature yields High-Confidence Heat Stress', () => {
  const insight = correlateVisionAndSensors(
    makeAnalysis({ behavior_signals: ['panting_or_wing_spreading', 'dispersed'] }),
    makeReading(34.2, 68),
    TEST_FARM
  );
  assert.equal(insight.confidenceLevel, 'high');
  assert.equal(insight.severity, 'critical');
  assert.equal(insight.title, 'High-Confidence Heat Stress Warning');
});

test('evaluateCorrelatedAlerts emits standalone Hygiene Alert when unusual droppings are spotted alongside heat stress', () => {
  const analysis = makeAnalysis({
    behavior_signals: ['panting_or_wing_spreading'],
    dropping_anomaly_check: {
      detected: true,
      note: 'Patch of dark wet discolored droppings near right drinker.',
    },
  });
  const reading = makeReading(33.5, 72);
  const alerts = evaluateCorrelatedAlerts(analysis, reading, TEST_FARM, []);
  assert.equal(alerts.length, 2);
  assert.ok(alerts.some((a) => a.title === 'High-Confidence Heat Stress Warning'));
  const hygiene = alerts.find((a) => a.category === 'hygiene');
  assert.ok(hygiene);
  assert.match(hygiene.message, /cannot diagnose disease/i);
  assert.ok(hygiene.cameraSaw && hygiene.sensorsRead);
});

test('parseEnvironmentalCsv and parseEnvironmentalJson validate strictly', () => {
  const csv = [
    'timestamp,temperature,humidity',
    '2026-01-01T10:00:00Z,26.5,58',
    'bad-date,26.5,58',
    '2026-01-01T10:15:00Z,31.2,74',
  ].join('\n');
  const parsedCsv = parseEnvironmentalCsv(csv);
  assert.equal(parsedCsv.valid.length, 2);
  assert.equal(parsedCsv.skipped, 1);

  const parsedJson = parseEnvironmentalJson(
    JSON.stringify([{ timestamp: '2026-01-01T10:00:00Z', temperature: 24.1, humidity: 55 }])
  );
  assert.equal(parsedJson.valid.length, 1);
});

test('aggregateMultiFrameAnalysis preserves behavior signals and dropping anomaly flags', () => {
  const frameA: AnalyzedFrame = {
    frameIndex: 0,
    timestampSec: 1,
    label: 'Frame 1',
    imageSrc: 'data:image/jpeg;base64,a',
    total_detected_chickens: 6,
    average_confidence: 0.9,
    activity_level: 'low',
    behavior_signals: ['huddling'],
    dropping_anomaly_check: { detected: false, note: 'Clear.' },
    distribution: { counts: { left: 4, center: 2, right: 0 }, percentages: { left: 67, center: 33, right: 0 }, dominantZone: 'left', maxZonePct: 67 },
    detections: [],
    observable_indicators: ['Tight group on left.'],
  };
  const frameB: AnalyzedFrame = {
    ...frameA,
    frameIndex: 1,
    dropping_anomaly_check: { detected: true, note: 'Wet dark spot on litter.' },
  };
  const agg = aggregateMultiFrameAnalysis([frameA, frameB]);
  assert.deepEqual(agg.behavior_signals, ['huddling']);
  assert.equal(agg.dropping_anomaly_check.detected, true);
});

test('calculateDistribution excludes dropping_anomaly detections from chicken counts', () => {
  const dist = calculateDistribution([
    { label: 'chicken', box_2d: [100, 50, 200, 150], confidence: 0.92, zone: 'left' },
    { label: 'chicken', box_2d: [100, 450, 200, 550], confidence: 0.88, zone: 'center' },
    { label: 'dropping_anomaly', box_2d: [600, 800, 700, 900], confidence: 0.81, zone: 'right' },
  ]);
  assert.deepEqual(dist.counts, { left: 1, center: 1, right: 0 });
  assert.deepEqual(dist.percentages, { left: 50, center: 50, right: 0 });
});

test('normalizeDroppingCheckV2 enforces anomaly_detected=false when visibility is insufficient', () => {
  const checked = normalizeDroppingCheckV2({
    visibility: 'insufficient',
    anomaly_detected: true,
    visual_note: 'Floor obscured by birds.',
  });
  assert.equal(checked.visibility, 'insufficient');
  assert.equal(checked.anomaly_detected, false);
});

test('correlateVisionAndSensors honors behavior_pattern, huddling_detected, and dropping_check.visibility', () => {
  const coldCorner = correlateVisionAndSensors(
    makeAnalysis({
      behavior_pattern: 'corner_crowding',
      huddling_detected: true,
      behavior_signals: ['normal_active'],
      distribution: {
        counts: { left: 7, center: 2, right: 1 },
        percentages: { left: 70, center: 20, right: 10 },
        dominantZone: 'left',
        maxZonePct: 70,
      },
      dropping_check: {
        visibility: 'insufficient',
        anomaly_detected: true,
        visual_note: 'Too dark to inspect floor.',
      },
    }),
    makeReading(18.0, 60),
    TEST_FARM
  );
  assert.equal(coldCorner.title, 'High-Confidence Cold Stress Risk');
  assert.equal(coldCorner.confidenceLevel, 'high');
  assert.match(coldCorner.cameraSaw, /Corner Crowding/);
  assert.match(coldCorner.cameraSaw, /Floor visibility insufficient/);
});

test('buildVisionJsonSummary outputs exact schema fields', () => {
  const analysis = makeAnalysis({
    behavior_pattern: 'heat_spread_panting',
    huddling_detected: false,
    dropping_check: {
      visibility: 'clear',
      anomaly_detected: false,
      visual_note: 'Dry wood shavings visible.',
    },
    detections: [
      { label: 'chicken', box_2d: [100, 100, 200, 200], confidence: 0.9, zone: 'left' },
    ],
  });
  const json = buildVisionJsonSummary(analysis);
  assert.deepEqual(Object.keys(json), [
    'chicken_count',
    'average_confidence',
    'flock_density',
    'occlusion_level',
    'count_reliability',
    'estimated_total_range',
    'count_uncertainty_note',
    'non_poultry_detected',
    'no_poultry_in_frame',
    'activity_level',
    'behavior_pattern',
    'huddling_detected',
    'distribution',
    'detections',
    'dropping_check',
    'observable_indicators',
  ]);
  assert.equal(json.behavior_pattern, 'heat_spread_panting');
  assert.equal(json.huddling_detected, false);
  assert.equal(json.dropping_check.visibility, 'clear');
  assert.equal(json.flock_density, 'moderate');
  assert.equal(json.occlusion_level, 'moderate');
  assert.equal(json.count_reliability, 'medium');
  assert.equal(json.non_poultry_detected, false);
});

test('readingSourceLabel maps all sources to Manual Entry, CSV Import, Simulated Stream, or Simulated', () => {
  assert.equal(readingSourceLabel('manual_entry'), 'Manual Entry');
  assert.equal(readingSourceLabel('csv_import'), 'CSV Import');
  assert.equal(readingSourceLabel('json_import'), 'CSV Import');
  assert.equal(readingSourceLabel('replay_stream'), 'Simulated Stream');
  assert.equal(readingSourceLabel('live_adjustment'), 'Simulated Stream');
  assert.equal(readingSourceLabel('simulation'), 'Simulated');
});

test('4-stage simulated cycle triggers Elevated and Critical alerts and auto-resolves both on Recovery', () => {
  const sNormal = { ...makeReading(26, 58, 'sim_1'), source: 'simulation' as const, timestamp: '2026-06-01T12:00:00Z' };
  const sElevated = { ...makeReading(30, 68, 'sim_2'), source: 'simulation' as const, timestamp: '2026-06-01T12:00:05Z' };
  const sCritical = { ...makeReading(34.5, 74, 'sim_3'), source: 'simulation' as const, timestamp: '2026-06-01T12:00:10Z' };
  const sRecovery = { ...makeReading(26, 58, 'sim_4'), source: 'simulation' as const, timestamp: '2026-06-01T12:00:15Z' };

  let alerts = evaluateCorrelatedAlerts(undefined, sNormal, TEST_FARM, []);
  assert.equal(alerts.length, 0);

  alerts = [...evaluateCorrelatedAlerts(undefined, sElevated, TEST_FARM, alerts), ...alerts];
  assert.equal(alerts.filter((a) => a.status === 'active').length, 1);
  assert.equal(alerts[0].readingSource, 'simulation');

  alerts = [...evaluateCorrelatedAlerts(undefined, sCritical, TEST_FARM, alerts), ...alerts];
  assert.equal(alerts.filter((a) => a.status === 'active').length, 2);
  assert.equal(alerts[0].severity, 'critical');

  alerts = autoResolveClearedAlerts(sRecovery, TEST_FARM, alerts);
  assert.equal(alerts.filter((a) => a.status === 'active').length, 0);
  assert.equal(alerts.filter((a) => a.status === 'resolved').length, 2);
});

test('correlateVisionAndSensors sets fusionActive and explicit missingInputs when inputs are incomplete', () => {
  const none = correlateVisionAndSensors(undefined, undefined, TEST_FARM);
  assert.equal(none.fusionActive, false);
  assert.deepEqual(none.missingInputs, ['vision', 'sensor']);

  const sensorOnly = correlateVisionAndSensors(undefined, makeReading(25, 55), TEST_FARM);
  assert.equal(sensorOnly.fusionActive, false);
  assert.deepEqual(sensorOnly.missingInputs, ['vision']);

  const camOnly = correlateVisionAndSensors(makeAnalysis(), undefined, TEST_FARM);
  assert.equal(camOnly.fusionActive, false);
  assert.deepEqual(camOnly.missingInputs, ['sensor']);

  const both = correlateVisionAndSensors(makeAnalysis(), makeReading(25, 55), TEST_FARM);
  assert.equal(both.fusionActive, true);
  assert.deepEqual(both.missingInputs, []);
});

test('evaluateCorrelatedAlerts suppresses duplicates on consecutive identical readings and autoResolveClearedAlerts resolves thermal alerts', () => {
  const hot1 = { ...makeReading(34.5, 58), id: 'sr_hot_1', timestamp: '2026-06-01T12:00:00Z' };
  const hot2 = { ...makeReading(34.5, 58), id: 'sr_hot_2', timestamp: '2026-06-01T12:05:00Z' };
  const normal = { ...makeReading(25.0, 55), id: 'sr_norm', timestamp: '2026-06-01T12:10:00Z' };

  const first = evaluateCorrelatedAlerts(undefined, hot1, TEST_FARM, []);
  assert.equal(first.length, 1);
  assert.match(first[0].thresholdValue, /Temp 34\.5°C > 32\.5°C Critical \(Day 14\)/);

  // Consecutive identical reading must NOT emit duplicate active alert
  const dup = evaluateCorrelatedAlerts(undefined, hot2, TEST_FARM, first);
  assert.equal(dup.length, 0);

  // Returning within comfort thresholds auto-resolves the active thermal alert
  const reconciled = autoResolveClearedAlerts(normal, TEST_FARM, first);
  assert.equal(reconciled[0].status, 'resolved');
  assert.match(reconciled[0].resolutionNote ?? '', /Auto-resolved/);
  assert.equal(reconciled[0].resolvedAt, '2026-06-01T12:10:00Z');
});

test('normalizeCountReliability enforces guardrail against high reliability on heavy occlusion or very dense scenes', () => {
  assert.equal(normalizeCountReliability('high', 'very_dense', 'moderate'), 'medium');
  assert.equal(normalizeCountReliability('high', 'moderate', 'heavy'), 'medium');
  assert.equal(normalizeCountReliability('high', 'low', 'minimal'), 'high');
  assert.equal(normalizeCountReliability(undefined, 'very_dense', 'heavy'), 'low');
  assert.equal(normalizeCountReliability(undefined, 'high', 'moderate'), 'medium');
  assert.equal(normalizeCountReliability(undefined, 'low', 'minimal'), 'high');
});

test('rangeDiffersSignificantly detects crowded ranges exceeding boxed counts', () => {
  assert.equal(rangeDiffersSignificantly('25-38', 6), true);
  assert.equal(rangeDiffersSignificantly('30+', 10), true);
  assert.equal(rangeDiffersSignificantly('6', 6), false);
  assert.equal(rangeDiffersSignificantly('7', 6), false);
  assert.equal(rangeDiffersSignificantly(undefined, 6), false);
});

test('aggregateMultiFrameAnalysis picks worst-case reliability, highest density/occlusion, and preserves non_poultry_detected', () => {
  const frameClear: AnalyzedFrame = {
    frameIndex: 0,
    timestampSec: 1,
    label: 'Frame 1',
    imageSrc: 'data:image/jpeg;base64,a',
    total_detected_chickens: 5,
    average_confidence: 0.94,
    activity_level: 'moderate',
    behavior_signals: ['normal_active'],
    dropping_anomaly_check: { detected: false, note: 'Clear.' },
    distribution: { counts: { left: 2, center: 2, right: 1 }, percentages: { left: 40, center: 40, right: 20 }, dominantZone: 'balanced', maxZonePct: 40 },
    detections: [],
    observable_indicators: ['Evenly spaced.'],
    flock_density: 'low',
    occlusion_level: 'minimal',
    count_reliability: 'high',
    estimated_total_range: '5',
    count_uncertainty_note: '',
    non_poultry_detected: false,
  };
  const frameCrowded: AnalyzedFrame = {
    ...frameClear,
    frameIndex: 1,
    total_detected_chickens: 8,
    flock_density: 'very_dense',
    occlusion_level: 'heavy',
    count_reliability: 'low',
    estimated_total_range: '25-38',
    count_uncertainty_note: 'Heavy overlapping in midground.',
    non_poultry_detected: true,
  };
  const agg = aggregateMultiFrameAnalysis([frameClear, frameCrowded]);
  assert.equal(agg.flock_density, 'very_dense');
  assert.equal(agg.occlusion_level, 'heavy');
  assert.equal(agg.count_reliability, 'low');
  assert.equal(agg.estimated_total_range, '25-38');
  assert.equal(agg.count_uncertainty_note, 'Heavy overlapping in midground.');
  assert.equal(agg.non_poultry_detected, true);
});

test('isAlertPotentiallyStale and reconcileAlertsWithLatestReadings clear stale environmental alerts while preserving behavioural and hygiene alerts', () => {
  const oldHot = { ...makeReading(34.5, 74, 'sr_old_hot'), timestamp: '2026-06-01T10:00:00Z' };
  const latestNormal = { ...makeReading(26.0, 58, 'sr_latest_ok'), timestamp: '2026-06-01T12:00:00Z' };

  const staleEnvAlert = evaluateCorrelatedAlerts(undefined, oldHot, TEST_FARM, [])[0];
  assert.equal(staleEnvAlert.category, 'environmental');
  assert.equal(isAlertPotentiallyStale(staleEnvAlert, latestNormal, TEST_FARM), true);

  const behaviouralAlert = evaluateCorrelatedAlerts(
    makeAnalysis({ behavior_signals: ['huddling'] }),
    latestNormal,
    TEST_FARM,
    []
  )[0];
  assert.equal(isAlertPotentiallyStale(behaviouralAlert, latestNormal, TEST_FARM), false);

  const hygieneAlert = evaluateCorrelatedAlerts(
    makeAnalysis({ dropping_anomaly_check: { detected: true, note: 'Wet patch.' } }),
    latestNormal,
    TEST_FARM,
    []
  ).find((a) => a.category === 'hygiene')!;
  assert.equal(isAlertPotentiallyStale(hygieneAlert, latestNormal, TEST_FARM), false);

  const reconciled = reconcileAlertsWithLatestReadings(
    [staleEnvAlert, behaviouralAlert, hygieneAlert],
    [latestNormal, oldHot],
    [TEST_FARM]
  );
  assert.equal(reconciled.find((a) => a.id === staleEnvAlert.id)?.status, 'resolved');
  assert.equal(reconciled.find((a) => a.id === behaviouralAlert.id)?.status, 'active');
  assert.equal(reconciled.find((a) => a.id === hygieneAlert.id)?.status, 'active');
});

test('normalizeZoneCounts, calculateDistributionFromZoneCounts, and aggregateMultiFrameAnalysis reflect full flock zones over capped boxes', () => {
  assert.equal(normalizeZoneCounts(null), undefined);
  assert.deepEqual(normalizeZoneCounts({ left: 10.4, center: -3, right: 18 }), {
    left: 10,
    center: 0,
    right: 18,
  });

  const dist = calculateDistributionFromZoneCounts({ left: 10, center: 20, right: 10 });
  assert.deepEqual(dist.counts, { left: 10, center: 20, right: 10 });
  assert.deepEqual(dist.percentages, { left: 25, center: 50, right: 25 });
  assert.equal(dist.dominantZone, 'balanced');

  const dominantDist = calculateDistributionFromZoneCounts({ left: 24, center: 10, right: 6 });
  assert.deepEqual(dominantDist.percentages, { left: 60, center: 25, right: 15 });
  assert.equal(dominantDist.dominantZone, 'left');

  const frameWithCappedBoxes: AnalyzedFrame = {
    frameIndex: 0,
    timestampSec: 0,
    label: 'Dense Coop',
    imageSrc: '',
    total_detected_chickens: 15,
    average_confidence: 0.88,
    activity_level: 'moderate',
    behavior_signals: ['normal_active'],
    dropping_anomaly_check: { detected: false, note: 'Clear' },
    distribution: dominantDist,
    zone_counts: { left: 24, center: 10, right: 6 },
    detections: [
      { box_2d: [100, 700, 300, 900], confidence: 0.9, label: 'chicken', zone: 'right' },
    ],
    observable_indicators: ['Dense flock spread heavily toward left zone.'],
    flock_density: 'very_dense',
    occlusion_level: 'heavy',
    count_reliability: 'low',
    estimated_total_range: '36-44',
  };
  const agg = aggregateMultiFrameAnalysis([frameWithCappedBoxes]);
  assert.deepEqual(agg.zone_counts, { left: 24, center: 10, right: 6 });
  assert.deepEqual(agg.distribution.percentages, { left: 60, center: 25, right: 15 });
  assert.equal(agg.distribution.dominantZone, 'left');
});

test('alert title logic labels low activity with spread birds as Low Activity Observation and only uses Clustering Observation when >65% in one zone', () => {
  const spreadLowActivity = makeAnalysis({
    activity_level: 'low',
    behavior_pattern: 'reduced_activity',
    huddling_detected: false,
    behavior_signals: ['reduced_movement'],
    total_detected_chickens: 12,
    distribution: {
      counts: { left: 4, center: 4, right: 4 },
      percentages: { left: 33, center: 34, right: 33 },
      dominantZone: 'balanced',
      maxZonePct: 34,
    },
  });

  // Fused normal temp + low activity spread across zones
  const fusedSpread = correlateVisionAndSensors(spreadLowActivity, makeReading(25.0, 55), TEST_FARM);
  assert.equal(fusedSpread.title, 'Low Activity Observation');
  assert.doesNotMatch(fusedSpread.title, /Cluster|Huddl/i);

  // Camera-only + low activity spread across zones
  const camOnlySpread = correlateVisionAndSensors(spreadLowActivity, undefined, TEST_FARM);
  assert.equal(camOnlySpread.title, 'Low Activity Observation (Camera Only)');
  assert.doesNotMatch(camOnlySpread.title, /Cluster|Huddl/i);

  // Even if model emits a huddling signal with balanced zones + low activity, do NOT label as Clustering Observation
  const spreadWithHuddlingFlag = makeAnalysis({
    activity_level: 'low',
    huddling_detected: true,
    behavior_signals: ['huddling', 'reduced_movement'],
    total_detected_chickens: 12,
    distribution: {
      counts: { left: 4, center: 4, right: 4 },
      percentages: { left: 33, center: 34, right: 33 },
      dominantZone: 'balanced',
      maxZonePct: 34,
    },
  });
  const fusedSpreadFlag = correlateVisionAndSensors(spreadWithHuddlingFlag, makeReading(25.0, 55), TEST_FARM);
  assert.equal(fusedSpreadFlag.title, 'Low Activity Observation');
  const camOnlySpreadFlag = correlateVisionAndSensors(spreadWithHuddlingFlag, undefined, TEST_FARM);
  assert.doesNotMatch(camOnlySpreadFlag.title, /Cluster|Huddl/i);

  // Single-zone >65% clustering DOES yield Zone Clustering / Potential Huddling
  const clustered = makeAnalysis({
    activity_level: 'low',
    total_detected_chickens: 10,
    distribution: {
      counts: { left: 7, center: 2, right: 1 },
      percentages: { left: 70, center: 20, right: 10 },
      dominantZone: 'left',
      maxZonePct: 70,
    },
  });
  const fusedCluster = correlateVisionAndSensors(clustered, makeReading(25.0, 55), TEST_FARM);
  assert.equal(fusedCluster.title, 'Zone Clustering / Potential Huddling');
  assert.equal(fusedCluster.severity, 'warning');

  const camOnlyCluster = correlateVisionAndSensors(clustered, undefined, TEST_FARM);
  assert.equal(camOnlyCluster.title, 'Zone Clustering / Potential Huddling (Camera Only)');
  assert.equal(camOnlyCluster.severity, 'warning');

  // Split flock (50% L / 15% C / 35% R) even if AI emits huddling_cluster MUST yield Uneven Distribution (info), never Huddling Cluster
  const splitFlock = makeAnalysis({
    behavior_pattern: 'huddling_cluster',
    huddling_detected: true,
    behavior_signals: ['huddling'],
    total_detected_chickens: 20,
    distribution: {
      counts: { left: 10, center: 3, right: 7 },
      percentages: { left: 50, center: 15, right: 35 },
      dominantZone: 'balanced',
      maxZonePct: 50,
    },
  });
  const fusedSplit = correlateVisionAndSensors(splitFlock, makeReading(25.0, 55), TEST_FARM);
  assert.equal(fusedSplit.title, 'Uneven Distribution');
  assert.equal(fusedSplit.severity, 'info');
  assert.doesNotMatch(fusedSplit.title, /Huddl|Cluster/i);
  assert.doesNotMatch(fusedSplit.cameraSaw, /Huddling Cluster/i);
  assert.match(fusedSplit.cameraSaw, /Uneven Distribution/);

  const camOnlySplit = correlateVisionAndSensors(splitFlock, undefined, TEST_FARM);
  assert.equal(camOnlySplit.title, 'Uneven Distribution (Camera Only)');
  assert.equal(camOnlySplit.severity, 'info');
  assert.doesNotMatch(camOnlySplit.title, /Huddl|Cluster/i);

  // Split flock without huddling flag still emits Uneven Distribution (info)
  const splitNoFlag = makeAnalysis({
    behavior_pattern: 'normal_dispersed',
    huddling_detected: false,
    behavior_signals: ['normal_active'],
    total_detected_chickens: 20,
    distribution: {
      counts: { left: 10, center: 3, right: 7 },
      percentages: { left: 50, center: 15, right: 35 },
      dominantZone: 'balanced',
      maxZonePct: 50,
    },
  });
  const fusedSplitNoFlag = correlateVisionAndSensors(splitNoFlag, makeReading(25.0, 55), TEST_FARM);
  assert.equal(fusedSplitNoFlag.title, 'Uneven Distribution');
  assert.equal(fusedSplitNoFlag.severity, 'info');
});

